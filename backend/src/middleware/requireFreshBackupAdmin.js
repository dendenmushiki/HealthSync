const pool = require('../config/database');
const logger = require('../services/logger');
const { logAudit } = require('../services/auditService');
const { logUnauthenticatedBackupAttempt } = require('../services/backupService');

const normalizeRole = (role) => String(role || '').trim().toLowerCase().replace(/[-_\s]+/g, '_');

const auditUnauthenticatedBackupRequest = (req, res, next) => {
  res.once('finish', () => {
    if (res.statusCode === 401) {
      logUnauthenticatedBackupAttempt(req).catch((error) => {
        logger.error('Unauthenticated backup attempt audit failed', {
          code: error?.code || 'BACKUP_ACCESS_AUDIT_FAILED',
        });
      });
    }
  });
  next();
};

const requireFreshBackupAdmin = async (req, res, next) => {
  if (!req.user?.user_id) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT role, is_active FROM users WHERE user_id = ? LIMIT 1',
      [req.user.user_id]
    );
    if (!rows.length || Number(rows[0].is_active) !== 1) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }
    const currentRole = normalizeRole(rows[0].role);
    if (!['admin', 'administrator'].includes(currentRole)) {
      try {
        await pool.query(
          `INSERT INTO audit_logs
            (user_id, actor_id, action, module, description, status, result, severity,
             ip_address, user_agent, metadata)
           VALUES (?, ?, 'BACKUP_ACCESS_DENIED', 'Backup',
             'Non-administrator backup endpoint request', 'FAILED', 'failure', 'warning',
             ?, ?, ?)`,
          [
            req.user.user_id,
            req.user.user_id,
            req.ip || req.socket?.remoteAddress || null,
            String(req.get('user-agent') || '').slice(0, 255) || null,
            JSON.stringify({ reasonCode: 'ADMINISTRATOR_REQUIRED' }),
          ]
        );
      } catch (error) {
        logger.error('Unauthorized backup access audit failed', {
          code: error?.code || 'BACKUP_ACCESS_AUDIT_FAILED',
        });
      }
      return res.status(403).json({ success: false, message: 'Forbidden: administrator access required.' });
    }
    req.backupCurrentRole = currentRole;
    return next();
  } catch (error) {
    logger.error('Backup authorization check failed', {
      code: error?.code || 'BACKUP_AUTHORIZATION_FAILED',
    });
    return res.status(503).json({
      success: false,
      message: 'Backup authorization is temporarily unavailable.',
      errorCode: 'BACKUP_AUTHORIZATION_UNAVAILABLE',
    });
  }
};

const requireBackupHttps = async (req, res, next) => {
  const forwardedProtocol = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const trustProxy = ['1', 'true'].includes(String(process.env.TRUST_PROXY || '').toLowerCase());
  const isHttps = Boolean(req.secure) || (trustProxy && forwardedProtocol === 'https');
  if (isHttps) return next();

  await logAudit({
    actorId: req.user?.user_id,
    action: 'BACKUP_INSECURE_TRANSPORT',
    module: 'Backup',
    description: 'Backup endpoint request rejected without HTTPS',
    result: 'failure',
    status: 'FAILED',
    severity: 'warning',
    metadata: { reasonCode: 'HTTPS_REQUIRED' },
    req,
  });
  return res.status(426).json({
    success: false,
    message: 'HTTPS is required for backup operations.',
    errorCode: 'BACKUP_HTTPS_REQUIRED',
  });
};

module.exports = {
  auditUnauthenticatedBackupRequest,
  requireBackupHttps,
  requireFreshBackupAdmin,
};
