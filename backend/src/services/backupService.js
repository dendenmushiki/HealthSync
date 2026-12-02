const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const logger = require('./logger');
const { logAudit } = require('./auditService');
const { BACKUP_SCHEMA_VERSION, BACKUP_TABLES } = require('./backupTables');
const { BackupKeyError, deriveArchiveKey, loadBackupKeyring } = require('./backupKeys');
const {
  BackupArchiveError,
  MAX_FRAME_PLAINTEXT_BYTES,
  encryptFrame,
  makeArchiveHeader,
  safeArchivePath,
  verifyArchiveFile,
} = require('./backupArchive');
const appVersion = require('../../package.json').version || 'unknown';

const PAGE_SIZE = 200;
const MAX_BACKUPS_PER_USER_PER_HOUR = 3;
const LOCK_LEASE_SECONDS = 300;
const BACKUP_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');
const SAFE_ERROR_MESSAGES = {
  BACKUP_SCHEMA_NOT_INSTALLED: 'Backup metadata tables are not installed. Run the backup metadata migration.',
  BACKUP_KEY_MISSING: 'Backup encryption is not configured on the server.',
  BACKUP_KEY_INVALID: 'Backup encryption configuration is invalid.',
  BACKUP_RATE_LIMITED: 'Too many backup attempts. Please try again later.',
  BACKUP_BUSY: 'Another backup is already running. Try again when it finishes.',
  BACKUP_LOCK_LOST: 'The backup lock expired. Retry the backup.',
  BACKUP_REQUEST_TIMEOUT: 'Backup generation exceeded its 15-minute request limit. Retry or contact your system administrator.',
  BACKUP_AUDIT_FAILED: 'The backup could not start because its audit event could not be recorded.',
  BACKUP_VERIFY_RATE_LIMITED: 'Too many verification attempts. Please try again later.',
  BACKUP_UPLOADS_UNAVAILABLE: 'Uploaded files could not be safely included.',
  BACKUP_VERIFY_FILE_TOO_LARGE: 'The selected backup file exceeds the verification size limit.',
  BACKUP_VERIFY_FILE_TYPE: 'Choose a HealthSync .hsbak backup file.',
};

class BackupServiceError extends Error {
  constructor(code, statusCode = 500) {
    super(SAFE_ERROR_MESSAGES[code] || 'The backup request could not be completed.');
    this.name = 'BackupServiceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function safeCode(error) {
  if (error instanceof BackupServiceError || error instanceof BackupKeyError || error instanceof BackupArchiveError) {
    return error.code;
  }
  return 'BACKUP_OPERATION_FAILED';
}

function safeMessage(error) {
  const code = safeCode(error);
  return SAFE_ERROR_MESSAGES[code] || 'The backup could not be completed. Retry or contact your system administrator.';
}

async function writeAudit(req, action, {
  result = 'success',
  status = 'SUCCESS',
  severity = 'info',
  description = 'Backup operation',
  metadata = null,
  connection = null,
} = {}) {
  return logAudit({
    actorId: req.user?.user_id,
    action,
    module: 'Backup',
    description,
    result,
    status,
    severity,
    metadata,
    req,
    connection,
  });
}

async function logUnauthenticatedBackupAttempt(req) {
  await logAudit({
    action: 'BACKUP_ACCESS_DENIED',
    module: 'Backup',
    description: 'Unauthenticated backup endpoint request',
    result: 'failure',
    status: 'FAILED',
    severity: 'warning',
    metadata: { reasonCode: 'UNAUTHENTICATED' },
    req,
  });
}

function toMysqlJson(value) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }
  return value;
}

function safeEvent(event) {
  return {
    id: event.id,
    createdAt: event.created_at,
    completedAt: event.completed_at,
    status: event.status,
    sizeBytes: event.size_bytes === null ? null : Number(event.size_bytes),
    checksum: event.checksum || null,
    includesUploads: Boolean(event.includes_uploads),
    schemaVersion: Number(event.schema_version),
    appVersion: event.app_version,
    keyId: event.key_id || null,
    tableCounts: toMysqlJson(event.table_counts) || {},
    createdByUserId: Number(event.created_by),
    errorCode: event.error_code || null,
    errorMessage: event.error_message || null,
    progressTable: event.progress_table || null,
    progressRows: event.progress_rows === null ? null : Number(event.progress_rows),
  };
}

function getKeyHealth() {
  try {
    const keyring = loadBackupKeyring();
    return { configured: true, activeKeyId: keyring.activeKeyId };
  } catch (error) {
    return {
      configured: false,
      activeKeyId: null,
      errorCode: safeCode(error),
    };
  }
}

function countAreas(tableCounts) {
  const areas = {};
  for (const table of BACKUP_TABLES) {
    areas[table.area] = (areas[table.area] || 0) + Number(tableCounts[table.name] || 0);
  }
  return areas;
}

async function getBackupStatus() {
  const [[settingsRows], [lastRows], [tableRows], [runningRows]] = await Promise.all([
    pool.query('SELECT reminder_enabled, reminder_threshold_days, include_uploads_default, last_reminder_sent_at FROM backup_settings WHERE id = 1'),
    pool.query(
      `SELECT completed_at, size_bytes, table_counts, includes_uploads, key_id
       FROM backup_events WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 1`
    ),
    pool.query(
      `SELECT TABLE_NAME, TABLE_ROWS
       FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`
    ),
    pool.query(
      `SELECT events.id, events.created_at, events.progress_table, events.progress_rows
       FROM backup_events AS events
       JOIN backup_settings AS settings ON settings.id = 1
       WHERE events.status = 'running' AND settings.lock_token IS NOT NULL
         AND settings.lock_expires_at > UTC_TIMESTAMP()
       ORDER BY events.created_at DESC LIMIT 1`
    ),
  ]);
  if (!settingsRows.length) throw new BackupServiceError('BACKUP_SCHEMA_NOT_INSTALLED');
  const settings = settingsRows[0];
  const estimatedCounts = {};
  const tableEstimates = new Map(tableRows.map((row) => [row.TABLE_NAME, Number(row.TABLE_ROWS || 0)]));
  for (const table of BACKUP_TABLES) estimatedCounts[table.name] = tableEstimates.get(table.name) || 0;
  const last = lastRows[0] || null;
  const lastCounts = last ? (toMysqlJson(last.table_counts) || {}) : estimatedCounts;
  const lastBackupAt = last?.completed_at || null;
  const daysSinceLastBackup = lastBackupAt
    ? Math.max(0, Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / 86400000))
    : null;
  const thresholdDays = Number(settings.reminder_threshold_days);
  const reminderDue = Boolean(settings.reminder_enabled) &&
    (daysSinceLastBackup === null || daysSinceLastBackup >= thresholdDays);

  return {
    lastBackupAt,
    daysSinceLastBackup,
    lastBackupSizeBytes: last?.size_bytes === null || last?.size_bytes === undefined ? null : Number(last.size_bytes),
    lastBackupIncludesUploads: last ? Boolean(last.includes_uploads) : null,
    rowCountsByArea: countAreas(estimatedCounts),
    rowCountsApproximate: true,
    lastBackupRowCountsByArea: last ? countAreas(lastCounts) : null,
    keyHealth: getKeyHealth(),
    storageHealth: { mode: 'direct-stream', healthy: true, serverCopy: false },
    reminder: {
      enabled: Boolean(settings.reminder_enabled),
      thresholdDays,
      due: reminderDue,
      lastReminderSentAt: settings.last_reminder_sent_at || null,
    },
    activeBackup: runningRows[0] ? {
      id: runningRows[0].id,
      createdAt: runningRows[0].created_at,
      currentTable: runningRows[0].progress_table || null,
      rowsExported: Number(runningRows[0].progress_rows || 0),
    } : null,
  };
}

async function listBackupEvents({ page = 1, limit = 20, status = null } = {}) {
  const offset = (page - 1) * limit;
  const where = status ? 'WHERE status = ?' : '';
  const values = status ? [status, limit, offset] : [limit, offset];
  const [rows] = await pool.query(
    `SELECT id, created_by, created_at, completed_at, status, size_bytes, checksum,
      includes_uploads, schema_version, app_version, key_id, table_counts,
      error_code, error_message, progress_table, progress_rows
     FROM backup_events ${where}
     ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    values
  );
  const [[countRows]] = await pool.query(
    `SELECT COUNT(*) AS total FROM backup_events ${where}`,
    status ? [status] : []
  );
  return {
    items: rows.map(safeEvent),
    page,
    pageSize: limit,
    total: Number(countRows.total || 0),
  };
}

async function getBackupSettings() {
  const [rows] = await pool.query(
    `SELECT reminder_enabled, reminder_threshold_days, include_uploads_default,
      last_reminder_sent_at FROM backup_settings WHERE id = 1`
  );
  if (!rows.length) throw new BackupServiceError('BACKUP_SCHEMA_NOT_INSTALLED');
  const settings = rows[0];
  return {
    reminderEnabled: Boolean(settings.reminder_enabled),
    reminderThresholdDays: Number(settings.reminder_threshold_days),
    includeUploadsDefault: Boolean(settings.include_uploads_default),
    lastReminderSentAt: settings.last_reminder_sent_at || null,
  };
}

async function updateBackupSettings(req, nextSettings) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [oldRows] = await connection.query(
      `SELECT reminder_enabled, reminder_threshold_days, include_uploads_default
       FROM backup_settings WHERE id = 1 FOR UPDATE`
    );
    if (!oldRows.length) throw new BackupServiceError('BACKUP_SCHEMA_NOT_INSTALLED');
    const oldSettings = oldRows[0];
    await connection.query(
      `UPDATE backup_settings
       SET reminder_enabled = ?, reminder_threshold_days = ?,
         include_uploads_default = ?, updated_by = ?
       WHERE id = 1`,
      [
        Number(nextSettings.reminderEnabled),
        nextSettings.reminderThresholdDays,
        Number(nextSettings.includeUploadsDefault),
        req.user.user_id,
      ]
    );
    const auditOk = await writeAudit(req, 'BACKUP_SETTINGS_CHANGED', {
      description: 'Backup reminder settings changed',
      metadata: {
        old: {
          reminderEnabled: Boolean(oldSettings.reminder_enabled),
          reminderThresholdDays: Number(oldSettings.reminder_threshold_days),
          includeUploadsDefault: Boolean(oldSettings.include_uploads_default),
        },
        new: nextSettings,
      },
      connection,
    });
    if (!auditOk) throw new BackupServiceError('BACKUP_AUDIT_FAILED');
    await connection.commit();
  } catch (error) {
    try { await connection.rollback(); } catch (rollbackError) {
      logger.error('Backup settings rollback failed', { code: rollbackError?.code || 'BACKUP_SETTINGS_ROLLBACK_FAILED' });
    }
    throw error;
  } finally {
    connection.release();
  }
  return getBackupSettings();
}

async function beginBackupVerification(req) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS count FROM audit_logs
     WHERE actor_id = ? AND action = 'BACKUP_VERIFY_STARTED'
       AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)`,
    [req.user.user_id]
  );
  if (Number(rows[0]?.count || 0) >= 5) {
    throw new BackupServiceError('BACKUP_VERIFY_RATE_LIMITED', 429);
  }
  const auditOk = await writeAudit(req, 'BACKUP_VERIFY_STARTED', {
    description: 'Backup file verification started',
  });
  if (!auditOk) throw new BackupServiceError('BACKUP_AUDIT_FAILED');
}

async function acquireBackupLock(actorId) {
  const [recentRows] = await pool.query(
    `SELECT COUNT(*) AS count FROM backup_events
     WHERE created_by = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)`,
    [actorId]
  );
  if (Number(recentRows[0]?.count || 0) >= MAX_BACKUPS_PER_USER_PER_HOUR) {
    throw new BackupServiceError('BACKUP_RATE_LIMITED', 429);
  }
  const lockToken = crypto.randomUUID();
  const [result] = await pool.query(
    `UPDATE backup_settings
     SET lock_token = ?, lock_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${LOCK_LEASE_SECONDS} SECOND)
     WHERE id = 1 AND (lock_expires_at IS NULL OR lock_expires_at < UTC_TIMESTAMP())`,
    [lockToken]
  );
  if (Number(result.affectedRows) !== 1) throw new BackupServiceError('BACKUP_BUSY', 409);
  await pool.query(
    `UPDATE backup_events SET status = 'failed', completed_at = UTC_TIMESTAMP(),
       error_code = 'BACKUP_LEASE_EXPIRED',
       error_message = 'Backup process ended before completion.',
       progress_table = NULL, progress_rows = NULL
     WHERE status = 'running'
       AND created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${LOCK_LEASE_SECONDS} SECOND)`
  );
  return lockToken;
}

async function renewBackupLock(lockToken) {
  const [result] = await pool.query(
    `UPDATE backup_settings
     SET lock_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${LOCK_LEASE_SECONDS} SECOND)
     WHERE id = 1 AND lock_token = ?`,
    [lockToken]
  );
  if (Number(result.affectedRows) !== 1) throw new BackupServiceError('BACKUP_LOCK_LOST', 409);
}

async function releaseBackupLock(lockToken) {
  await pool.query(
    `UPDATE backup_settings SET lock_token = NULL, lock_expires_at = NULL
     WHERE id = 1 AND lock_token = ?`,
    [lockToken]
  );
}

async function createBackupEvent({ id, actorId, includeUploads, keyId }) {
  await pool.query(
    `INSERT INTO backup_events
      (id, created_by, status, includes_uploads, schema_version, app_version, key_id, table_counts)
     VALUES (?, ?, 'running', ?, ?, ?, ?, ?)`,
    [id, actorId, Number(includeUploads), BACKUP_SCHEMA_VERSION, appVersion, keyId, JSON.stringify({})]
  );
}

async function markBackupFailure(id, req, error) {
  const code = safeCode(error);
  const message = safeMessage(error);
  try {
    await pool.query(
      `UPDATE backup_events SET status = 'failed', completed_at = UTC_TIMESTAMP(),
        error_code = ?, error_message = ?, progress_table = NULL
       WHERE id = ? AND status = 'running'`,
      [code, message, id]
    );
  } catch (updateError) {
    logger.error('Backup failure metadata update failed', { code: updateError?.code || 'BACKUP_EVENT_UPDATE_FAILED' });
  }
  if (req) {
    await writeAudit(req, 'BACKUP_FAILED', {
      result: 'failure',
      status: 'FAILED',
      severity: 'warning',
      description: 'Backup generation failed',
      metadata: { backupId: id, errorCode: code },
    });
  }
}

function waitForDrain(res) {
  return new Promise((resolve, reject) => {
    const onDrain = () => cleanup(resolve);
    const onClose = () => cleanup(() => reject(new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499)));
    const onError = () => cleanup(() => reject(new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499)));
    const cleanup = (finish) => {
      res.removeListener('drain', onDrain);
      res.removeListener('close', onClose);
      res.removeListener('error', onError);
      finish();
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onError);
  });
}

async function writeWithBackpressure(res, bytes, fileHash, state) {
  if (res.destroyed || res.writableEnded) throw new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499);
  fileHash.update(bytes);
  state.sizeBytes += bytes.length;
  if (!res.write(bytes)) await waitForDrain(res);
}

async function writeRecord(record, key, aadPrefix, sequence, res, fileHash, state) {
  const line = Buffer.from(`${JSON.stringify(record)}\n`, 'utf8');
  if (line.length > 8 * 1024 * 1024) throw new BackupServiceError('BACKUP_RECORD_TOO_LARGE');
  let nextSequence = sequence;
  for (let offset = 0; offset < line.length; offset += MAX_FRAME_PLAINTEXT_BYTES) {
    const chunk = line.subarray(offset, Math.min(offset + MAX_FRAME_PLAINTEXT_BYTES, line.length));
    const frame = encryptFrame(chunk, nextSequence, key, aadPrefix);
    nextSequence += 1;
    await writeWithBackpressure(res, frame, fileHash, state);
  }
  return nextSequence;
}

function normalizeRow(row, columns) {
  const normalized = {};
  for (const column of columns) {
    const value = row[column];
    if (Buffer.isBuffer(value)) {
      normalized[column] = { $healthsyncBinary: value.toString('base64') };
    } else if (typeof value === 'bigint') {
      normalized[column] = value.toString();
    } else if (value instanceof Date) {
      normalized[column] = value.toISOString();
    } else {
      normalized[column] = value;
    }
  }
  return normalized;
}

async function listUploadFiles() {
  const found = [];
  async function visit(directory) {
    let entries;
    try {
      entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT' && directory === UPLOADS_ROOT) return;
      throw new BackupServiceError('BACKUP_UPLOADS_UNAVAILABLE');
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new BackupServiceError('BACKUP_UPLOADS_UNAVAILABLE');
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        const stats = await fs.promises.stat(fullPath);
        const relativePath = path.relative(UPLOADS_ROOT, fullPath).split(path.sep).join('/');
        if (!safeArchivePath(relativePath) || found.length >= 5000) {
          throw new BackupServiceError('BACKUP_UPLOADS_UNAVAILABLE');
        }
        found.push({ fullPath, relativePath, sizeBytes: stats.size, mtimeMs: stats.mtimeMs });
      }
    }
  }
  await visit(UPLOADS_ROOT);
  return found;
}

async function streamUploadFiles(files, key, aadPrefix, sequence, res, fileHash, state) {
  let nextSequence = sequence;
  let totalBytes = 0;
  for (const file of files) {
    await writeRecord({
      type: 'upload-start',
      path: file.relativePath,
      sizeBytes: file.sizeBytes,
    }, key, aadPrefix, nextSequence, res, fileHash, state).then((value) => { nextSequence = value; });
    const digest = crypto.createHash('sha256');
    let bytesRead = 0;
    const input = fs.createReadStream(file.fullPath, { highWaterMark: 48 * 1024 });
    for await (const chunk of input) {
      bytesRead += chunk.length;
      totalBytes += chunk.length;
      digest.update(chunk);
      await writeRecord({
        type: 'upload-chunk',
        path: file.relativePath,
        data: chunk.toString('base64'),
      }, key, aadPrefix, nextSequence, res, fileHash, state).then((value) => { nextSequence = value; });
    }
    const after = await fs.promises.stat(file.fullPath);
    if (bytesRead !== file.sizeBytes || after.size !== file.sizeBytes || after.mtimeMs !== file.mtimeMs) {
      throw new BackupServiceError('BACKUP_UPLOADS_UNAVAILABLE');
    }
    await writeRecord({
      type: 'upload-end',
      path: file.relativePath,
      sha256: digest.digest('hex'),
    }, key, aadPrefix, nextSequence, res, fileHash, state).then((value) => { nextSequence = value; });
  }
  return { sequence: nextSequence, uploadCount: files.length, uploadBytes: totalBytes };
}

async function exportTable(connection, table, writeRow, onProgress) {
  const columns = table.columns.map((column) => `\`${column}\``).join(', ');
  const primaryKey = `\`${table.primaryKey}\``;
  let lastKey = null;
  let rowCount = 0;
  const hash = crypto.createHash('sha256');
  while (true) {
    const hasCursor = lastKey !== null;
    const sql = `SELECT ${columns} FROM \`${table.name}\`${hasCursor ? ` WHERE ${primaryKey} > ?` : ''} ORDER BY ${primaryKey} ASC LIMIT ${PAGE_SIZE}`;
    const [rows] = await connection.query(
      { sql, dateStrings: true },
      hasCursor ? [lastKey] : []
    );
    if (!rows.length) break;
    for (const sourceRow of rows) {
      const row = normalizeRow(sourceRow, table.columns);
      hash.update(Buffer.from(`${JSON.stringify(row)}\n`, 'utf8'));
      await writeRow({ type: 'table-row', table: table.name, row });
      rowCount += 1;
    }
    lastKey = rows[rows.length - 1][table.primaryKey];
    await onProgress(table.name, rowCount);
    if (rows.length < PAGE_SIZE) break;
  }
  return { name: table.name, rowCount, sha256: hash.digest('hex') };
}

function safeDownloadName(date = new Date()) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `healthsync-backup-${stamp}.hsbak`;
}

async function handleBackupRequest(req, res, requestedIncludeUploads) {
  const backupId = crypto.randomUUID();
  let eventCreated = false;
  let lockToken = null;
  try {
    let keyring;
    try {
      keyring = loadBackupKeyring();
    } catch (error) {
      if (!(error instanceof BackupKeyError)) throw error;
      if (error.code === 'BACKUP_KEY_MISSING' || error.code === 'BACKUP_KEY_INVALID') {
        await createBackupEvent({
          id: backupId,
          actorId: Number(req.user.user_id),
          includeUploads: Boolean(requestedIncludeUploads),
          keyId: /^[A-Za-z0-9._-]{1,64}$/.test(String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1'))
            ? String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1')
            : null,
        });
        eventCreated = true;
        await markBackupFailure(backupId, req, error);
        await writeAudit(req, 'BACKUP_KEY_MISSING', {
          result: 'failure',
          status: 'FAILED',
          severity: 'critical',
          description: 'Backup encryption key is unavailable',
          metadata: { errorCode: error.code },
        });
      }
      throw error;
    }
    const [settingsRows] = await pool.query(
      'SELECT include_uploads_default FROM backup_settings WHERE id = 1'
    );
    if (!settingsRows.length) throw new BackupServiceError('BACKUP_SCHEMA_NOT_INSTALLED');
    const includeUploads = typeof requestedIncludeUploads === 'boolean'
      ? requestedIncludeUploads
      : Boolean(settingsRows[0].include_uploads_default);
    const uploadFiles = includeUploads ? await listUploadFiles() : [];
    lockToken = await acquireBackupLock(Number(req.user.user_id));
    await createBackupEvent({
      id: backupId,
      actorId: Number(req.user.user_id),
      includeUploads,
      keyId: keyring.activeKeyId,
    });
    eventCreated = true;
    const auditOk = await writeAudit(req, 'BACKUP_STARTED', {
      description: 'Backup generation started',
      metadata: { backupId, includesUploads: includeUploads },
    });
    if (!auditOk) throw new BackupServiceError('BACKUP_AUDIT_FAILED');
    await streamBackup(req, res, {
      backupId,
      lockToken,
      keyring,
      includeUploads,
      uploadFiles,
    });
  } catch (error) {
    const safeError = error instanceof BackupServiceError || error instanceof BackupKeyError
      ? error
      : new BackupServiceError('BACKUP_OPERATION_FAILED');
    if (eventCreated && safeError.code !== 'BACKUP_KEY_MISSING' && safeError.code !== 'BACKUP_KEY_INVALID') {
      await markBackupFailure(backupId, req, safeError);
    } else if (!eventCreated && safeError.code !== 'BACKUP_KEY_MISSING' && safeError.code !== 'BACKUP_KEY_INVALID') {
      await writeAudit(req, 'BACKUP_FAILED', {
        result: 'failure',
        status: 'FAILED',
        severity: 'warning',
        description: 'Backup request could not be started',
        metadata: { errorCode: safeError.code },
      });
    }
    if (res.headersSent) {
      res.destroy();
    } else if (!res.destroyed) {
      res.status(safeError.statusCode || (safeError instanceof BackupKeyError ? 503 : 500)).json({
        success: false,
        message: safeMessage(safeError),
        errorCode: safeError.code,
      });
    }
  } finally {
    if (lockToken) {
      try { await releaseBackupLock(lockToken); } catch (error) {
        logger.error('Backup lock release failed', { code: error?.code || 'BACKUP_LOCK_RELEASE_FAILED' });
      }
    }
  }
}

async function streamBackup(req, res, {
  backupId,
  lockToken,
  keyring,
  includeUploads,
  uploadFiles,
}) {
  let connection = null;
  let heartbeatError = null;
  let sequence = 0;
  let heartbeatBusy = false;
  const heartbeat = setInterval(async () => {
    if (heartbeatBusy) return;
    heartbeatBusy = true;
    try {
      await renewBackupLock(lockToken);
    } catch (error) {
      heartbeatError = error instanceof BackupServiceError ? error : new BackupServiceError('BACKUP_LOCK_LOST', 409);
    } finally {
      heartbeatBusy = false;
    }
  }, 60000);
  heartbeat.unref();
  let requestTimeoutError = null;
  const requestTimeout = setTimeout(() => {
    requestTimeoutError = new BackupServiceError('BACKUP_REQUEST_TIMEOUT', 504);
    if (connection) {
      const timedOutConnection = connection;
      connection = null;
      timedOutConnection.destroy();
    }
    if (!res.destroyed) res.destroy();
  }, BACKUP_REQUEST_TIMEOUT_MS);
  requestTimeout.unref();
  const header = {
    formatVersion: 1,
    keyId: keyring.activeKeyId,
    backupId,
    createdAt: new Date().toISOString(),
    algorithm: 'AES-256-GCM',
    compression: 'deflate-raw-per-frame',
  };
  const serializedHeader = makeArchiveHeader(header);
  const key = deriveArchiveKey(keyring.keys.get(keyring.activeKeyId), backupId);
  const fileHash = crypto.createHash('sha256');
  const streamState = { sizeBytes: 0 };

  res.status(200);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName()}"`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Backup-Id');
  res.setHeader('X-Backup-Id', backupId);

  try {
    await writeWithBackpressure(res, serializedHeader.bytes, fileHash, streamState);
    connection = await pool.getConnection();
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    const tableResults = [];
    const runningCounts = {};
    for (const table of BACKUP_TABLES) {
      if (heartbeatError) throw heartbeatError;
      await renewBackupLock(lockToken);
      await pool.query(
        `UPDATE backup_events SET progress_table = ?, progress_rows = 0
         WHERE id = ? AND status = 'running'`,
        [table.name, backupId]
      );
      const tableResult = await exportTable(
        connection,
        table,
        async (record) => {
          sequence = await writeRecord(record, key, serializedHeader.aadPrefix, sequence, res, fileHash, streamState);
        },
        async (tableName, rowsExported) => {
          if (heartbeatError) throw heartbeatError;
          runningCounts[tableName] = rowsExported;
          await pool.query(
            `UPDATE backup_events
             SET progress_table = ?, progress_rows = ?, table_counts = ?
             WHERE id = ? AND status = 'running'`,
            [tableName, rowsExported, JSON.stringify(runningCounts), backupId]
          );
          await renewBackupLock(lockToken);
        }
      );
      tableResults.push(tableResult);
      runningCounts[table.name] = tableResult.rowCount;
      await pool.query(
        `UPDATE backup_events SET table_counts = ?, progress_rows = ?
         WHERE id = ? AND status = 'running'`,
        [JSON.stringify(runningCounts), tableResult.rowCount, backupId]
      );
    }
    await connection.commit();
    connection.release();
    connection = null;

    let uploadResult = { uploadCount: 0, uploadBytes: 0 };
    if (includeUploads) {
      const result = await streamUploadFiles(uploadFiles, key, serializedHeader.aadPrefix, sequence, res, fileHash, streamState);
      sequence = result.sequence;
      uploadResult = { uploadCount: result.uploadCount, uploadBytes: result.uploadBytes };
    }
    if (heartbeatError) throw heartbeatError;
    const manifest = {
      formatVersion: 1,
      appVersion,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      createdAt: header.createdAt,
      createdByUserId: Number(req.user.user_id),
      backupType: 'manual',
      keyId: keyring.activeKeyId,
      backupId,
      includesUploads: Boolean(includeUploads),
      uploadCount: uploadResult.uploadCount,
      uploadBytes: uploadResult.uploadBytes,
      tables: tableResults,
    };
    const manifestLine = Buffer.from(`${JSON.stringify({ type: 'manifest', manifest })}\n`, 'utf8');
    if (manifestLine.length > MAX_FRAME_PLAINTEXT_BYTES) throw new BackupServiceError('BACKUP_MANIFEST_TOO_LARGE');
    const manifestFrame = encryptFrame(manifestLine, sequence, key, serializedHeader.aadPrefix);
    fileHash.update(manifestFrame);
    streamState.sizeBytes += manifestFrame.length;
    if (res.destroyed || res.writableEnded) throw new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499);

    await new Promise((resolve, reject) => {
      const onFinish = () => {
        clearTimeout(requestTimeout);
        cleanup(resolve);
      };
      const onClose = () => cleanup(() => reject(new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499)));
      const onError = () => cleanup(() => reject(new BackupServiceError('BACKUP_CLIENT_DISCONNECTED', 499)));
      const cleanup = (finish) => {
        res.removeListener('finish', onFinish);
        res.removeListener('close', onClose);
        res.removeListener('error', onError);
        finish();
      };
      res.once('finish', onFinish);
      res.once('close', onClose);
      res.once('error', onError);
      res.end(manifestFrame);
    });

    const checksum = fileHash.digest('hex');
    await pool.query(
      `UPDATE backup_events SET status = 'completed', completed_at = UTC_TIMESTAMP(),
        size_bytes = ?, checksum = ?, table_counts = ?, progress_table = NULL,
        progress_rows = NULL, error_code = NULL, error_message = NULL
       WHERE id = ? AND status = 'running'`,
      [
        streamState.sizeBytes,
        checksum,
        JSON.stringify(Object.fromEntries(tableResults.map((item) => [item.name, item.rowCount]))),
        backupId,
      ]
    );
    await writeAudit(req, 'BACKUP_COMPLETED', {
      description: 'Backup generation completed',
      metadata: {
        backupId,
        sizeBytes: streamState.sizeBytes,
        tableCounts: Object.fromEntries(tableResults.map((item) => [item.name, item.rowCount])),
      },
    });
    await writeAudit(req, 'BACKUP_DOWNLOADED', {
      description: 'Backup download stream completed',
      metadata: { backupId, sizeBytes: streamState.sizeBytes },
    });
  } catch (error) {
    const safeError = requestTimeoutError || (error instanceof BackupServiceError
      ? error
      : new BackupServiceError('BACKUP_OPERATION_FAILED'));
    if (connection) {
      try { await connection.rollback(); } catch (rollbackError) {
        logger.error('Backup snapshot rollback failed', { code: rollbackError?.code || 'BACKUP_ROLLBACK_FAILED' });
      }
      connection.release();
      connection = null;
    }
    await markBackupFailure(backupId, req, safeError);
    if (res.headersSent) res.destroy();
    else if (!res.destroyed) {
      res.status(safeError.statusCode || (safeError instanceof BackupKeyError ? 503 : 500)).json({
        success: false,
        message: safeMessage(safeError),
        errorCode: safeError.code,
      });
    }
  } finally {
    clearInterval(heartbeat);
    clearTimeout(requestTimeout);
    if (connection) connection.release();
  }
}

async function verifyBackupFile(req, filePath) {
  let keyring;
  try {
    keyring = loadBackupKeyring();
  } catch (error) {
    if (error instanceof BackupKeyError) {
      if (error.code === 'BACKUP_KEY_MISSING' || error.code === 'BACKUP_KEY_INVALID') {
        await writeAudit(req, 'BACKUP_KEY_MISSING', {
          result: 'failure',
          status: 'FAILED',
          severity: 'critical',
          description: 'Backup encryption key is unavailable',
          metadata: { errorCode: error.code, operation: 'verify' },
        });
      }
    }
    throw error;
  }
  try {
    const summary = await verifyArchiveFile(filePath, keyring);
    await writeAudit(req, 'BACKUP_VERIFIED', {
      description: 'Backup file verification completed',
      metadata: {
        valid: true,
        schemaVersion: summary.schemaVersion,
        includesUploads: summary.includesUploads,
        tableCounts: summary.tableCounts,
      },
    });
    return summary;
  } catch (error) {
    const code = safeCode(error);
    await writeAudit(req, 'BACKUP_VERIFIED', {
      result: 'failure',
      status: 'FAILED',
      severity: 'warning',
      description: 'Backup file verification failed',
      metadata: { valid: false, reasonCode: code },
    });
    throw error;
  }
}

module.exports = {
  BackupServiceError,
  beginBackupVerification,
  getBackupSettings,
  getBackupStatus,
  handleBackupRequest,
  listBackupEvents,
  logUnauthenticatedBackupAttempt,
  safeCode,
  safeMessage,
  updateBackupSettings,
  verifyBackupFile,
};
