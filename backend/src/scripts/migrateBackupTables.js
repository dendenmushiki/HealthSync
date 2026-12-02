const pool = require('../config/database');

async function migrateBackupTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_events (
      id CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
      created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME NULL,
      status ENUM('running', 'completed', 'failed') NOT NULL,
      size_bytes BIGINT UNSIGNED NULL,
      checksum CHAR(64) CHARACTER SET ascii NULL,
      includes_uploads TINYINT(1) NOT NULL DEFAULT 0,
      schema_version INT UNSIGNED NOT NULL,
      app_version VARCHAR(40) NOT NULL,
      key_id VARCHAR(64) CHARACTER SET ascii NULL,
      table_counts JSON NULL,
      error_code VARCHAR(64) CHARACTER SET ascii NULL,
      error_message VARCHAR(255) NULL,
      progress_table VARCHAR(128) CHARACTER SET ascii NULL,
      progress_rows BIGINT UNSIGNED NULL,
      INDEX idx_backup_events_created_at (created_at),
      INDEX idx_backup_events_created_by (created_by, created_at),
      INDEX idx_backup_events_status (status)
    ) ENGINE=InnoDB
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_settings (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      reminder_enabled TINYINT(1) NOT NULL DEFAULT 1,
      reminder_threshold_days TINYINT UNSIGNED NOT NULL DEFAULT 7,
      include_uploads_default TINYINT(1) NOT NULL DEFAULT 0,
      last_reminder_sent_at DATETIME NULL,
      lock_token CHAR(36) CHARACTER SET ascii NULL,
      lock_expires_at DATETIME NULL,
      updated_by INT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);

  await pool.query(`
    INSERT IGNORE INTO backup_settings
      (id, reminder_enabled, reminder_threshold_days, include_uploads_default)
    VALUES (1, 1, 7, 0)
  `);
}

migrateBackupTables()
  .then(() => {
    console.log('Backup metadata schema is ready.');
  })
  .catch((error) => {
    console.error('Unable to prepare backup metadata schema.', {
      code: error?.code || 'BACKUP_MIGRATION_FAILED',
    });
    process.exitCode = 1;
  })
  .finally(() => pool.end());
