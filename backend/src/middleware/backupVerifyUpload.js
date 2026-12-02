const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform, pipeline } = require('stream');
const multer = require('multer');
const logger = require('../services/logger');

const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;
const configuredMaxBytes = Number(process.env.BACKUP_VERIFY_MAX_BYTES || DEFAULT_MAX_BYTES);
if (!Number.isSafeInteger(configuredMaxBytes) || configuredMaxBytes < 1024 * 1024 ||
    configuredMaxBytes > 1024 * 1024 * 1024) {
  throw new Error('BACKUP_VERIFY_MAX_BYTES must be between 1 MiB and 1 GiB.');
}

class SizeLimitTransform extends Transform {
  constructor(limit) {
    super();
    this.limit = limit;
    this.bytes = 0;
  }

  _transform(chunk, encoding, callback) {
    this.bytes += chunk.length;
    if (this.bytes > this.limit) {
      const error = new Error('BACKUP_VERIFY_FILE_TOO_LARGE');
      error.code = 'BACKUP_VERIFY_FILE_TOO_LARGE';
      callback(error);
      return;
    }
    callback(null, chunk);
  }
}

async function removeTemporaryDirectory(directory) {
  const resolved = path.resolve(directory);
  const temporaryRoot = path.resolve(os.tmpdir());
  if (path.dirname(resolved) !== temporaryRoot ||
      !path.basename(resolved).startsWith('healthsync-backup-verify-')) {
    throw new Error('BACKUP_VERIFY_TEMP_PATH_INVALID');
  }
  await fs.promises.rm(resolved, { recursive: true, force: true });
}

const storage = {
  _handleFile(req, file, callback) {
    let directory;
    fs.promises.mkdtemp(path.join(os.tmpdir(), 'healthsync-backup-verify-'))
      .then(async (temporaryDirectory) => {
        directory = temporaryDirectory;
        try {
          await fs.promises.chmod(directory, 0o700);
          const filePath = path.join(directory, 'uploaded.hsbak');
          const output = fs.createWriteStream(filePath, { flags: 'wx', mode: 0o600 });
          const limiter = new SizeLimitTransform(configuredMaxBytes);
          pipeline(file.stream, limiter, output, (error) => {
            if (error) {
              removeTemporaryDirectory(directory).catch((cleanupError) => {
                logger.error('Backup verification upload cleanup failed', {
                  code: cleanupError?.code || 'BACKUP_VERIFY_UPLOAD_CLEANUP_FAILED',
                });
              }).finally(() => callback(error));
              return;
            }
            callback(null, {
              destination: directory,
              path: filePath,
              size: limiter.bytes,
            });
          });
        } catch (error) {
          try {
            await removeTemporaryDirectory(directory);
          } catch (cleanupError) {
            logger.error('Backup verification upload cleanup failed', {
              code: cleanupError?.code || 'BACKUP_VERIFY_UPLOAD_CLEANUP_FAILED',
            });
          }
          callback(error);
        }
      })
      .catch(callback);
  },

  _removeFile(req, file, callback) {
    const directory = file.destination;
    if (!directory) {
      callback(null);
      return;
    }
    removeTemporaryDirectory(directory).then(() => callback(null), callback);
  },
};

const parser = multer({
  storage,
  limits: { fileSize: configuredMaxBytes, files: 1, fields: 0 },
  fileFilter: (req, file, callback) => {
    if (path.extname(file.originalname || '').toLowerCase() !== '.hsbak') {
      callback(new Error('BACKUP_VERIFY_FILE_TYPE'));
      return;
    }
    callback(null, true);
  },
}).single('backup');

function uploadBackupForVerification(req, res, next) {
  parser(req, res, (error) => {
    if (!error) {
      next();
      return;
    }
    const isSize = error.code === 'LIMIT_FILE_SIZE' || error.code === 'BACKUP_VERIFY_FILE_TOO_LARGE';
    const isType = error.message === 'BACKUP_VERIFY_FILE_TYPE';
    res.status(isSize ? 413 : 400).json({
      success: false,
      message: isSize
        ? 'The selected backup file exceeds the verification size limit.'
        : (isType ? 'Choose a HealthSync .hsbak backup file.' : 'The backup file could not be uploaded safely.'),
      errorCode: isSize ? 'BACKUP_VERIFY_FILE_TOO_LARGE' : (isType ? 'BACKUP_VERIFY_FILE_TYPE' : 'BACKUP_VERIFY_UPLOAD_FAILED'),
    });
  });
}

async function removeTemporaryBackup(req) {
  if (!req.file?.destination) return;
  await removeTemporaryDirectory(req.file.destination);
}

module.exports = {
  configuredMaxBytes,
  removeTemporaryBackup,
  uploadBackupForVerification,
};
