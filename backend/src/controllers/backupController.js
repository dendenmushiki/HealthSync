const { pipeline } = require('node:stream/promises');
const backupService = require('../services/sqlBackupService');
const pool = require('../config/database');
const logger = require('../services/logger');
const auditService = require('../services/auditService');

const BACKUP_ERROR_MESSAGE = 'The database backup could not be completed. Please try again.';

async function auditBackup(req, action, details = {}) {
  return auditService.logAudit({
    actorId: req.user?.user_id,
    action,
    module: 'Backup',
    description: details.description,
    result: details.result || 'success',
    status: details.status || 'SUCCESS',
    severity: details.severity || 'info',
    metadata: details.metadata || null,
    req,
  });
}

async function backupStatus(_req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT created_at AS lastBackupAt
       FROM audit_logs
       WHERE action = 'DATABASE_BACKUP_DOWNLOADED' AND status = 'SUCCESS'
       ORDER BY created_at DESC
       LIMIT 1`
    );
    res.json({
      success: true,
      data: { lastBackupAt: rows[0]?.lastBackupAt || null },
    });
  } catch (error) {
    logger.error('Database backup status query failed', {
      code: error?.code || 'BACKUP_STATUS_FAILED',
    });
    res.status(503).json({
      success: false,
      message: 'Database backup status is temporarily unavailable.',
      errorCode: 'BACKUP_STATUS_UNAVAILABLE',
    });
  }
}

async function downloadBackup(req, res) {
  const backupStartedAt = new Date();
  const filename = backupService.getBackupFilename(backupStartedAt);
  const auditStarted = await auditBackup(req, 'DATABASE_BACKUP_STARTED', {
    description: 'SQL database backup generation started',
  });
  if (!auditStarted) {
    res.status(503).json({
      success: false,
      message: 'The database backup could not start because its audit event was unavailable.',
      errorCode: 'BACKUP_AUDIT_UNAVAILABLE',
    });
    return;
  }

  let backup;
  try {
    backup = await backupService.prepareSqlBackup();
  } catch (error) {
    await auditBackup(req, 'DATABASE_BACKUP_FAILED', {
      description: 'SQL database backup generation failed',
      result: 'failure',
      status: 'FAILED',
      severity: 'warning',
      metadata: { errorCode: error?.code || 'BACKUP_PREPARATION_FAILED' },
    });
    logger.error('SQL database backup preparation failed', {
      code: error?.code || 'BACKUP_PREPARATION_FAILED',
    });
    res.status(503).json({
      success: false,
      message: BACKUP_ERROR_MESSAGE,
      errorCode: 'BACKUP_GENERATION_FAILED',
    });
    return;
  }

  const auditedStream = (async function* streamWithAudit() {
    try {
      for await (const chunk of backup.stream) yield chunk;
      const logged = await auditBackup(req, 'DATABASE_BACKUP_DOWNLOADED', {
        description: 'SQL database backup download stream completed',
        metadata: {
          filename,
          tableCount: backup.stats.tableCount,
          rowCount: backup.stats.rowCount,
        },
      });
      if (!logged) throw new Error('BACKUP_AUDIT_UNAVAILABLE');
    } catch (error) {
      await auditBackup(req, 'DATABASE_BACKUP_FAILED', {
        description: 'SQL database backup stream failed',
        result: 'failure',
        status: 'FAILED',
        severity: 'warning',
        metadata: {
          errorCode: error?.code || 'BACKUP_STREAM_FAILED',
          tableCount: backup.stats.tableCount,
          rowCount: backup.stats.rowCount,
        },
      });
      throw error;
    }
  }());

  res.status(200);
  res.setHeader('Content-Type', 'application/sql');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Backup-Created-At', backupStartedAt.toISOString());
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Backup-Created-At');

  try {
    await pipeline(auditedStream, res);
  } catch (error) {
    logger.error('SQL database backup download failed', {
      code: error?.code || 'BACKUP_STREAM_FAILED',
    });
    if (!res.headersSent && !res.destroyed) {
      res.status(500).json({
        success: false,
        message: BACKUP_ERROR_MESSAGE,
        errorCode: 'BACKUP_STREAM_FAILED',
      });
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
}

module.exports = { backupStatus, downloadBackup };
