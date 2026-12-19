const express = require('express');
const authenticateToken = require('../middleware/authenticate');
const {
  auditUnauthenticatedBackupRequest,
  requireBackupHttps,
  requireFreshBackupAdmin,
} = require('../middleware/requireFreshBackupAdmin');
const { backupStatus, downloadBackup } = require('../controllers/backupController');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}, auditUnauthenticatedBackupRequest, authenticateToken, requireFreshBackupAdmin, requireBackupHttps);

router.get('/status', backupStatus);
router.get('/download', downloadBackup);

module.exports = router;
