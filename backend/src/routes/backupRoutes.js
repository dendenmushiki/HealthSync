const express = require('express');
const authenticateToken = require('../middleware/authenticate');
const {
  auditUnauthenticatedBackupRequest,
  requireBackupHttps,
  requireFreshBackupAdmin,
} = require('../middleware/requireFreshBackupAdmin');
const { uploadBackupForVerification } = require('../middleware/backupVerifyUpload');
const {
  backupStatus,
  beginVerification,
  createBackup,
  listBackups,
  verifyBackup,
} = require('../controllers/backupController');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}, auditUnauthenticatedBackupRequest, authenticateToken, requireFreshBackupAdmin, requireBackupHttps);

router.post('/', createBackup);
router.get('/status', backupStatus);
router.get('/', listBackups);
router.post('/verify', beginVerification, uploadBackupForVerification, verifyBackup);

module.exports = router;
