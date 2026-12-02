const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

const { BACKUP_SCHEMA_VERSION, BACKUP_TABLES } = require('../services/backupTables');
const { BackupKeyError, loadRestoreKeyring } = require('../services/backupKeys');
const { BackupArchiveError, verifyArchiveFile } = require('../services/backupArchive');

const BATCH_SIZE = 200;
const TABLE_BY_NAME = new Map(BACKUP_TABLES.map((table) => [table.name, table]));

function usage() {
  console.log([
    'Usage:',
    '  node src/scripts/restoreBackup.js --file <backup.hsbak> --target <connection-string> [--dry-run] [--uploads-dir <folder>]',
    '',
    'Environment alternatives:',
    '  RESTORE_TARGET_DATABASE_URL=<mysql://...>',
    '  BACKUP_ENCRYPTION_KEY=<base64-32-byte-key>',
    '  BACKUP_ENCRYPTION_KEYRING=<json-keyring>',
  ].join('\n'));
}

function parseArguments(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run') {
      values.dryRun = true;
    } else if (argument === '--help' || argument === '-h') {
      values.help = true;
    } else if (['--file', '--target', '--uploads-dir'].includes(argument)) {
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(`Missing value for ${argument}.`);
      values[argument.slice(2)] = argv[++index];
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  values.file = values.file || process.env.RESTORE_BACKUP_FILE;
  values.target = values.target || process.env.RESTORE_TARGET_DATABASE_URL;
  values.uploadsDir = values.uploadsDir || process.env.RESTORE_UPLOADS_DIR;
  return values;
}

function parseMysqlUrl(connectionString) {
  try {
    const url = new URL(connectionString);
    if (!['mysql:', 'mysql2:'].includes(url.protocol)) return null;
    return {
      host: url.hostname.toLowerCase(),
      port: url.port ? Number(url.port) : 3306,
      database: decodeURIComponent(url.pathname.replace(/^\/+/, '')).toLowerCase(),
    };
  } catch (error) {
    return null;
  }
}

function liveDatabaseIdentity() {
  const liveUrl = process.env.LIVE_DATABASE_URL || process.env.DATABASE_URL;
  if (liveUrl) {
    const parsed = parseMysqlUrl(liveUrl);
    if (parsed) return parsed;
  }
  if (process.env.DB_HOST && process.env.DB_NAME) {
    return {
      host: String(process.env.DB_HOST).toLowerCase(),
      port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
      database: String(process.env.DB_NAME).toLowerCase(),
    };
  }
  return null;
}

function ensureTargetIsNotLive(target) {
  const targetIdentity = parseMysqlUrl(target);
  const liveIdentity = liveDatabaseIdentity();
  if (!targetIdentity || !liveIdentity) return;
  if (targetIdentity.host === liveIdentity.host &&
      targetIdentity.port === liveIdentity.port &&
      targetIdentity.database === liveIdentity.database) {
    throw new Error('REFUSED: the target database is the live application database.');
  }
}

function inferColumnType(column) {
  if (/(^|_)(id|resident_id|recorded_by|created_by|updated_by|timbang_id|assessment_id|senior_id|bmi_id|record_id|audit_id|user_id)$/.test(column)) return 'BIGINT UNSIGNED NULL';
  if (column === 'password') return 'VARCHAR(255) NULL';
  if (/(_id_no|family_serial_number|nhts_number|philhealth|senior_citizen_id|request_hash|idempotency_key)$/.test(column)) return 'VARCHAR(255) NULL';
  if (/(_at|_date|date_recorded|record_date|created_at|updated_at|changed_at|expires_at|birthdate)$/.test(column)) return 'DATETIME NULL';
  if (/^edc$/.test(column) || /birthdate|visit_date|record_date|date_recorded/.test(column)) return 'DATE NULL';
  if (/(_data|preferences|category_flags|old_data|new_data|metadata|response)$/.test(column)) return 'JSON NULL';
  if (/(_kg|height_cm|measurement_cm|bmi|zscore|temperature|weight_kg)$/.test(column)) return 'DECIMAL(18,6) NULL';
  if (/(_rate|heart_rate|age|month|level|height|width|status)$/.test(column)) return 'VARCHAR(255) NULL';
  if (/(_no|number|address|name|relationship|occupation|civil_status|sex|role|username|email|contact|remarks|notes|findings|assessment|plan|history|medication|allergies|pregnancy|menstrual|complaint|illness|medications|surgical|immunization|family_planning|personal_social)$/.test(column)) return 'TEXT NULL';
  return 'TEXT NULL';
}

function createTableSql(table) {
  const columnDefinitions = table.columns.map((column) => {
    const type = inferColumnType(column);
    return `\`${column}\` ${type}`;
  });
  columnDefinitions.push(`PRIMARY KEY (\`${table.primaryKey}\`)`);
  columnDefinitions.push(`KEY idx_${table.name.replace(/[^a-zA-Z0-9]/g, '_')}_${table.primaryKey} (\`${table.primaryKey}\`)`);
  return `CREATE TABLE IF NOT EXISTS \`${table.name}\` (${columnDefinitions.join(', ')}) ENGINE=InnoDB`;
}

function normalizeValue(value) {
  if (value && typeof value === 'object' && value.$healthsyncBinary !== undefined) {
    if (typeof value.$healthsyncBinary !== 'string') throw new Error('REFUSED: invalid binary backup value.');
    return Buffer.from(value.$healthsyncBinary, 'base64');
  }
  return value;
}

function safeUploadPath(outputDirectory, relativePath) {
  const resolvedOutput = path.resolve(outputDirectory);
  const resolvedFile = path.resolve(resolvedOutput, ...relativePath.split('/'));
  if (!resolvedFile.startsWith(`${resolvedOutput}${path.sep}`)) throw new Error('REFUSED: invalid upload path in backup.');
  return resolvedFile;
}

async function connectTarget(target) {
  if (/^mysql/i.test(target)) {
    const url = new URL(target);
    const sslEnabled = ['1', 'true'].includes(String(url.searchParams.get('ssl') || '').toLowerCase());
    const caPath = process.env.RESTORE_DB_SSL_CA_PATH;
    const options = {
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\/+/, '')),
      dateStrings: true,
    };
    if (sslEnabled) {
      if (!caPath) throw new Error('REFUSED: RESTORE_DB_SSL_CA_PATH is required for SSL target connections.');
      options.ssl = {
        ca: fs.readFileSync(path.resolve(caPath), 'utf8'),
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      };
    }
    return mysql.createConnection(options);
  }
  return mysql.createConnection({
    host: process.env.RESTORE_DB_HOST || 'localhost',
    port: process.env.RESTORE_DB_PORT ? Number(process.env.RESTORE_DB_PORT) : 3306,
    user: process.env.RESTORE_DB_USER || '',
    password: process.env.RESTORE_DB_PASSWORD || '',
    database: process.env.RESTORE_DB_NAME || target,
  });
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  if (!options.file) throw new Error('Missing --file <backup.hsbak> or RESTORE_BACKUP_FILE.');
  if (!options.target) throw new Error('Missing --target <mysql://...> or RESTORE_TARGET_DATABASE_URL.');
  if (!fs.existsSync(options.file)) throw new Error('Backup file does not exist.');

  ensureTargetIsNotLive(options.target);
  const keyring = loadRestoreKeyring();
  const summary = await verifyArchiveFile(path.resolve(options.file), keyring);
  if (summary.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`REFUSED: backup schema version ${summary.schemaVersion} is incompatible with this application.`);
  }

  if (options.dryRun) {
    console.log(JSON.stringify({
      dryRun: true,
      valid: true,
      schemaVersion: summary.schemaVersion,
      appVersion: summary.appVersion,
      createdAt: summary.createdAt,
      tableCounts: summary.tableCounts,
      includesUploads: summary.includesUploads,
      uploadCount: summary.uploadCount,
      uploadBytes: summary.uploadBytes,
    }, null, 2));
    return;
  }

  const connection = await connectTarget(options.target);
  try {
    const targetDatabase = options.target.match(/\/([^/?]+)(?:\?|$)/)?.[1];
    const databaseName = targetDatabase
      ? decodeURIComponent(targetDatabase)
      : (process.env.RESTORE_DB_NAME || null);
    if (databaseName) {
      await connection.query('SELECT 1 FROM information_schema.tables WHERE table_schema = ? LIMIT 1', [databaseName]);
    }
    const [tables] = await connection.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = \'BASE TABLE\' LIMIT 2'
    );
    if (tables.length) throw new Error('REFUSED: target database is not empty.');

    await connection.beginTransaction();
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of BACKUP_TABLES) {
      await connection.query(createTableSql(table));
    }

    let currentTable = null;
    let batch = [];
    let insertedCounts = new Map(BACKUP_TABLES.map((table) => [table.name, 0]));

    async function flushBatch() {
      if (!currentTable || !batch.length) return;
      const table = TABLE_BY_NAME.get(currentTable);
      if (!table) throw new Error('REFUSED: record table is not allowed.');
      const columns = table.columns;
      const placeholders = `(${columns.map(() => '?').join(', ')})`;
      const sql = `INSERT INTO \`${table.name}\` (${columns.map((column) => `\`${column}\``).join(', ')}) VALUES ${batch.map(() => placeholders).join(', ')}`;
      const values = [];
      for (const row of batch) {
        for (const column of columns) values.push(normalizeValue(row[column]));
      }
      await connection.query(sql, values);
      insertedCounts.set(table.name, insertedCounts.get(table.name) + batch.length);
      batch = [];
    }

    let uploadDirectory = null;
    let currentUpload = null;
    if (summary.includesUploads && options.uploadsDir) {
      uploadDirectory = path.resolve(options.uploadsDir);
      await fs.promises.mkdir(uploadDirectory, { recursive: true, mode: 0o700 });
      await fs.promises.chmod(uploadDirectory, 0o700);
    }

    await verifyArchiveFile(path.resolve(options.file), keyring, async (record) => {
      if (record.type === 'table-row') {
        if (currentTable !== record.table) {
          await flushBatch();
          currentTable = record.table;
        }
        batch.push(record.row);
        if (batch.length >= BATCH_SIZE) await flushBatch();
      } else if (record.type === 'upload-start') {
        await flushBatch();
        if (!uploadDirectory) throw new Error('REFUSED: this backup contains uploads but --uploads-dir was not provided.');
        const filePath = safeUploadPath(uploadDirectory, record.path);
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
        await fs.promises.writeFile(filePath, Buffer.alloc(0), { mode: 0o600 });
        currentUpload = {
          path: filePath,
          expectedBytes: record.sizeBytes,
          hash: require('crypto').createHash('sha256'),
          bytes: 0,
        };
      } else if (record.type === 'upload-chunk') {
        if (!currentUpload) throw new Error('REFUSED: invalid upload chunk.');
        const chunk = Buffer.from(record.data, 'base64');
        await fs.promises.appendFile(currentUpload.path, chunk, { mode: 0o600 });
        currentUpload.hash.update(chunk);
        currentUpload.bytes += chunk.length;
      } else if (record.type === 'upload-end') {
        if (!currentUpload || currentUpload.bytes !== currentUpload.expectedBytes) {
          throw new Error('REFUSED: upload size mismatch.');
        }
        if (currentUpload.hash.digest('hex') !== record.sha256) throw new Error('REFUSED: upload checksum mismatch.');
        currentUpload = null;
      }
    });

    await flushBatch();
    const actualCounts = {};
    for (const table of BACKUP_TABLES) {
      const [[row]] = await connection.query(`SELECT COUNT(*) AS count FROM \`${table.name}\``);
      actualCounts[table.name] = Number(row.count);
      if (actualCounts[table.name] !== Number(summary.tableCounts[table.name] || 0)) {
        throw new Error(`REFUSED: restored row count mismatch for table ${table.name}.`);
      }
    }

    await connection.query('SET FOREIGN_KEY_CHECKS = 1');
    await connection.commit();
    console.log(JSON.stringify({
      restored: true,
      dryRun: false,
      tableCounts: actualCounts,
      uploadsRestored: summary.includesUploads && Boolean(options.uploadsDir),
    }, null, 2));
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      // No additional patient or credential data is emitted.
    }
    throw error;
  } finally {
    await connection.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    if (error instanceof BackupKeyError || error instanceof BackupArchiveError) {
      console.error(`Restore refused: ${error.code}`);
    } else {
      const message = error instanceof Error ? error.message : 'Restore failed.';
      const redacted = message.replace(/(password|token|secret|key)\s*[:=][^\s]+/gi, '$1=[REDACTED]');
      console.error(`Restore refused or failed: ${redacted.slice(0, 300)}`);
    }
    process.exitCode = 1;
  });
}

module.exports = {
  ensureTargetIsNotLive,
  inferColumnType,
  parseArguments,
  parseMysqlUrl,
};
