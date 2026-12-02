const crypto = require('crypto');

const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

class BackupKeyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupKeyError';
    this.code = code;
  }
}

function decodeKey(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const encoded = value.trim();
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) {
    throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
  }
  return key;
}

function loadBackupKeyring() {
  const activeKeyId = String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1').trim();
  if (!KEY_ID_PATTERN.test(activeKeyId)) {
    throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
  }

  const keys = new Map();
  const keyringJson = process.env.BACKUP_ENCRYPTION_KEYRING;
  if (keyringJson) {
    let parsed;
    try {
      parsed = JSON.parse(keyringJson);
    } catch (error) {
      throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
    }
    for (const [keyId, encodedKey] of Object.entries(parsed)) {
      if (!KEY_ID_PATTERN.test(keyId)) {
        throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
      }
      const key = decodeKey(encodedKey);
      if (!key) throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
      keys.set(keyId, key);
    }
  }

  const activeKey = decodeKey(process.env.BACKUP_ENCRYPTION_KEY);
  if (activeKey) keys.set(activeKeyId, activeKey);
  if (!keys.has(activeKeyId)) {
    throw new BackupKeyError('BACKUP_KEY_MISSING', 'Configure BACKUP_ENCRYPTION_KEY before creating or verifying backups.');
  }

  return { activeKeyId, keys };
}

function deriveArchiveKey(masterKey, backupId) {
  return Buffer.from(crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from(backupId, 'utf8'),
    Buffer.from('HealthSync encrypted backup format v1', 'utf8'),
    32
  ));
}

function loadRestoreKeyring() {
  const keyringJson = process.env.BACKUP_ENCRYPTION_KEYRING;
  const keys = new Map();
  if (keyringJson) {
    let parsed;
    try {
      parsed = JSON.parse(keyringJson);
    } catch (error) {
      throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
    }
    for (const [keyId, encodedKey] of Object.entries(parsed)) {
      if (!KEY_ID_PATTERN.test(keyId)) {
        throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
      }
      const key = decodeKey(encodedKey);
      if (!key) throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
      keys.set(keyId, key);
    }
  }
  if (process.env.BACKUP_ENCRYPTION_KEY) {
    const activeKeyId = String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1').trim();
    if (!KEY_ID_PATTERN.test(activeKeyId)) {
      throw new BackupKeyError('BACKUP_KEY_INVALID', 'Backup encryption key configuration is invalid.');
    }
    keys.set(activeKeyId, decodeKey(process.env.BACKUP_ENCRYPTION_KEY));
  }
  if (!keys.size) {
    throw new BackupKeyError('BACKUP_KEY_MISSING', 'Configure BACKUP_ENCRYPTION_KEY or BACKUP_ENCRYPTION_KEYRING before restoring a backup.');
  }
  return { activeKeyId: String(process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1'), keys };
}

module.exports = { BackupKeyError, deriveArchiveKey, loadBackupKeyring, loadRestoreKeyring };
