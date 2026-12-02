const {
  BackupServiceError,
  beginBackupVerification,
  getBackupSettings,
  getBackupStatus,
  handleBackupRequest,
  listBackupEvents,
  safeCode,
  updateBackupSettings,
  verifyBackupFile,
} = require('../services/backupService');
const { BackupKeyError } = require('../services/backupKeys');
const { BackupArchiveError } = require('../services/backupArchive');
const { removeTemporaryBackup } = require('../middleware/backupVerifyUpload');

const VALID_STATUSES = new Set(['running', 'completed', 'failed']);
const VERIFY_MESSAGES = {
  BACKUP_KEY_MISSING: 'Backup verification is unavailable because the server encryption key is not configured.',
  BACKUP_KEY_INVALID: 'Backup verification is unavailable because the server encryption configuration is invalid.',
  BACKUP_KEY_UNAVAILABLE: 'The key required to verify this file is not configured on the server.',
  BACKUP_MAGIC_INVALID: 'This is not a HealthSync backup file.',
  BACKUP_AUTH_FAILED: 'The backup could not be authenticated. Check the file and encryption key.',
  BACKUP_SCHEMA_NEWER: 'This backup was created by a newer HealthSync schema.',
  BACKUP_SCHEMA_UNSUPPORTED: 'This backup uses an unsupported schema version.',
  BACKUP_TABLE_CHECKSUM_MISMATCH: 'A table failed its checksum or row-count verification.',
  BACKUP_UPLOAD_CHECKSUM_MISMATCH: 'An uploaded file failed checksum verification.',
  BACKUP_UPLOAD_INVALID: 'An uploaded file entry in the backup is invalid.',
  BACKUP_TABLE_NOT_ALLOWED: 'The backup contains a table or column that is not allowed.',
  BACKUP_FORMAT_INVALID: 'The file is truncated or is not a valid HealthSync backup.',
  BACKUP_MANIFEST_INVALID: 'The authenticated backup manifest is invalid.',
};

const sendError = (res, error) => {
  const code = safeCode(error);
  const status = error instanceof BackupServiceError
    ? error.statusCode
    : (error instanceof BackupKeyError ? 503 : (error instanceof BackupArchiveError ? 422 : 500));
  res.status(status || 500).json({
    success: false,
    message: VERIFY_MESSAGES[code] || 'The backup request could not be completed.',
    errorCode: code,
  });
};

async function createBackup(req, res) {
  const body = req.body || {};
  const unknownKeys = Object.keys(body).filter((key) => key !== 'includeUploads');
  if (unknownKeys.length || (body.includeUploads !== undefined && typeof body.includeUploads !== 'boolean')) {
    res.status(400).json({
      success: false,
      message: 'Only the includeUploads boolean option is accepted.',
      errorCode: 'BACKUP_OPTIONS_INVALID',
    });
    return;
  }
  await handleBackupRequest(req, res, body.includeUploads);
}

async function listBackups(req, res) {
  const page = req.query.page === undefined ? 1 : Number(req.query.page);
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const status = req.query.status === undefined ? null : String(req.query.status).toLowerCase();
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 ||
      limit > 100 || (status && !VALID_STATUSES.has(status))) {
    res.status(400).json({
      success: false,
      message: 'Invalid backup history filters.',
      errorCode: 'BACKUP_HISTORY_FILTER_INVALID',
    });
    return;
  }
  try {
    res.json({ success: true, data: await listBackupEvents({ page, limit, status }) });
  } catch (error) {
    sendError(res, error);
  }
}

async function backupStatus(req, res) {
  try {
    res.json({ success: true, data: await getBackupStatus() });
  } catch (error) {
    sendError(res, error);
  }
}

async function readBackupSettings(req, res) {
  try {
    res.json({ success: true, data: await getBackupSettings() });
  } catch (error) {
    sendError(res, error);
  }
}

async function saveBackupSettings(req, res) {
  const body = req.body || {};
  const expected = ['reminderEnabled', 'reminderThresholdDays', 'includeUploadsDefault'];
  const keys = Object.keys(body);
  if (keys.length !== expected.length || expected.some((key) => !keys.includes(key)) ||
      typeof body.reminderEnabled !== 'boolean' ||
      typeof body.includeUploadsDefault !== 'boolean' ||
      !Number.isInteger(body.reminderThresholdDays) ||
      body.reminderThresholdDays < 1 || body.reminderThresholdDays > 60) {
    res.status(400).json({
      success: false,
      message: 'Provide reminderEnabled, reminderThresholdDays (1–60), and includeUploadsDefault.',
      errorCode: 'BACKUP_SETTINGS_INVALID',
    });
    return;
  }
  try {
    const data = await updateBackupSettings(req, body);
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
}

async function verifyBackup(req, res) {
  if (!req.file) {
    res.status(400).json({
      success: false,
      message: 'Choose a .hsbak file to verify.',
      errorCode: 'BACKUP_FILE_REQUIRED',
    });
    return;
  }
  try {
    const data = await verifyBackupFile(req, req.file.path);
    res.json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  } finally {
    try {
      await removeTemporaryBackup(req);
    } catch (error) {
      const logger = require('../services/logger');
      logger.error('Backup verification temporary file cleanup failed', {
        code: error?.code || 'BACKUP_VERIFY_CLEANUP_FAILED',
      });
    }
  }
}

async function beginVerification(req, res, next) {
  try {
    await beginBackupVerification(req);
    next();
  } catch (error) {
    sendError(res, error);
  }
}

module.exports = {
  backupStatus,
  beginVerification,
  createBackup,
  listBackups,
  readBackupSettings,
  saveBackupSettings,
  verifyBackup,
};
