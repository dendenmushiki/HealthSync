const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const { promisify } = require('util');
const { BACKUP_SCHEMA_VERSION, BACKUP_TABLE_BY_NAME, BACKUP_TABLES } = require('./backupTables');
const { deriveArchiveKey } = require('./backupKeys');

const MAGIC = Buffer.from('HSBAK01\n', 'ascii');
const MAX_HEADER_BYTES = 8 * 1024;
const MAX_FRAME_PLAINTEXT_BYTES = 256 * 1024;
const MAX_FRAME_BYTES = MAX_FRAME_PLAINTEXT_BYTES + 64 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_FILES = 5000;
const MAX_UPLOAD_PATH_BYTES = 1024;
const inflateRaw = promisify(zlib.inflateRaw);

class BackupArchiveError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupArchiveError';
    this.code = code;
  }
}

function makeArchiveHeader(header) {
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  if (headerBytes.length > MAX_HEADER_BYTES) {
    throw new BackupArchiveError('BACKUP_HEADER_INVALID', 'The backup header is invalid.');
  }
  const headerLength = Buffer.alloc(4);
  headerLength.writeUInt32BE(headerBytes.length, 0);
  return {
    bytes: Buffer.concat([MAGIC, headerLength, headerBytes]),
    headerBytes,
    aadPrefix: Buffer.concat([MAGIC, headerLength, headerBytes]),
  };
}

function encryptFrame(plainBytes, sequence, key, aadPrefix) {
  if (!Buffer.isBuffer(plainBytes) || plainBytes.length > MAX_FRAME_PLAINTEXT_BYTES) {
    throw new BackupArchiveError('BACKUP_FRAME_TOO_LARGE', 'A backup data frame exceeded the safe size limit.');
  }

  const compressed = zlib.deflateRawSync(plainBytes, { level: 6 });
  const sequenceBytes = Buffer.alloc(4);
  sequenceBytes.writeUInt32BE(sequence, 0);
  const ciphertextLength = Buffer.alloc(4);
  ciphertextLength.writeUInt32BE(compressed.length, 0);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.concat([aadPrefix, sequenceBytes, ciphertextLength]));
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const bodyLength = 4 + 4 + 12 + 16 + encrypted.length;
  if (bodyLength > MAX_FRAME_BYTES) {
    throw new BackupArchiveError('BACKUP_FRAME_TOO_LARGE', 'A backup data frame exceeded the safe size limit.');
  }
  const frameLength = Buffer.alloc(4);
  frameLength.writeUInt32BE(bodyLength, 0);
  return Buffer.concat([frameLength, sequenceBytes, ciphertextLength, iv, tag, encrypted]);
}

class StreamReader {
  constructor(stream) {
    this.iterator = stream[Symbol.asyncIterator]();
    this.buffer = Buffer.alloc(0);
    this.ended = false;
  }

  async readExact(length, allowEof = false) {
    while (this.buffer.length < length && !this.ended) {
      const next = await this.iterator.next();
      if (next.done) {
        this.ended = true;
        break;
      }
      this.buffer = this.buffer.length
        ? Buffer.concat([this.buffer, next.value])
        : Buffer.from(next.value);
    }
    if (this.buffer.length < length) {
      if (allowEof && this.buffer.length === 0) return null;
      throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup file is truncated or malformed.');
    }
    const result = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return result;
  }

  async assertEnd() {
    if (this.buffer.length) throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'Unexpected data follows the backup manifest.');
    if (!this.ended) {
      const next = await this.iterator.next();
      if (!next.done || next.value?.length) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'Unexpected data follows the backup manifest.');
      }
      this.ended = true;
    }
  }
}

function safeArchivePath(value) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > MAX_UPLOAD_PATH_BYTES) return false;
  if (value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment && segment !== '.' && segment !== '..' && /^[A-Za-z0-9._-]+$/.test(segment));
}

function compareObjectKeys(value, expectedColumns) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === expectedColumns.length && expectedColumns.every((column) => Object.prototype.hasOwnProperty.call(value, column));
}

async function verifyArchiveFile(filePath, keyring, onRecord = null) {
  let stream;
  try {
    stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    const reader = new StreamReader(stream);
    const magic = await reader.readExact(MAGIC.length);
    if (!magic.equals(MAGIC)) {
      throw new BackupArchiveError('BACKUP_MAGIC_INVALID', 'The selected file is not a HealthSync backup.');
    }
    const headerLengthBytes = await reader.readExact(4);
    const headerLength = headerLengthBytes.readUInt32BE(0);
    if (!headerLength || headerLength > MAX_HEADER_BYTES) {
      throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup header is invalid.');
    }
    const headerBytes = await reader.readExact(headerLength);
    let header;
    try {
      header = JSON.parse(headerBytes.toString('utf8'));
    } catch (error) {
      throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup header is invalid.');
    }
    if (header?.formatVersion !== 1 || typeof header.backupId !== 'string' ||
        typeof header.keyId !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(header.keyId)) {
      throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup header is invalid.');
    }
    const masterKey = keyring.keys.get(header.keyId);
    if (!masterKey) {
      throw new BackupArchiveError('BACKUP_KEY_UNAVAILABLE', 'The encryption key for this backup is not configured on the server.');
    }
    const key = deriveArchiveKey(masterKey, header.backupId);
    const aadPrefix = Buffer.concat([MAGIC, headerLengthBytes, headerBytes]);
    const rowCounts = new Map(BACKUP_TABLES.map((table) => [table.name, 0]));
    const rowHashes = new Map(BACKUP_TABLES.map((table) => [table.name, crypto.createHash('sha256')]));
    const uploadPaths = new Set();
    let uploadCount = 0;
    let uploadBytes = 0;
    let currentUpload = null;
    let manifest = null;
    let pendingLine = Buffer.alloc(0);
    let expectedSequence = 0;

    const processLine = async (line) => {
      if (!line.length || line.length > MAX_LINE_BYTES) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'A backup record is invalid or too large.');
      }
      let record;
      try {
        record = JSON.parse(line.toString('utf8'));
      } catch (error) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'A backup record is invalid.');
      }
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'A backup record is invalid.');
      }
      if (record.type === 'manifest') {
        if (manifest || currentUpload) {
          throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup manifest is misplaced.');
        }
        manifest = record.manifest;
        return;
      }
      if (manifest) throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'Unexpected data follows the backup manifest.');
      if (record.type === 'table-row') {
        if (currentUpload) throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup record order is invalid.');
        const table = BACKUP_TABLE_BY_NAME.get(record.table);
        if (!table || !compareObjectKeys(record.row, table.columns)) {
          throw new BackupArchiveError('BACKUP_TABLE_NOT_ALLOWED', 'The backup contains a table or column that is not allowed.');
        }
        rowCounts.set(table.name, rowCounts.get(table.name) + 1);
        rowHashes.get(table.name).update(Buffer.from(`${JSON.stringify(record.row)}\n`, 'utf8'));
        if (typeof onRecord === 'function') await onRecord(record);
        return;
      }
      if (record.type === 'upload-start') {
        if (currentUpload || !safeArchivePath(record.path) ||
            !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < 0 ||
            uploadPaths.has(record.path) || uploadPaths.size >= MAX_UPLOAD_FILES) {
          throw new BackupArchiveError('BACKUP_UPLOAD_INVALID', 'The backup contains an invalid uploaded file entry.');
        }
        uploadPaths.add(record.path);
        currentUpload = {
          path: record.path,
          expectedBytes: record.sizeBytes,
          bytes: 0,
          hash: crypto.createHash('sha256'),
        };
        if (typeof onRecord === 'function') await onRecord(record);
        return;
      }
      if (record.type === 'upload-chunk') {
        if (!currentUpload || record.path !== currentUpload.path ||
            typeof record.data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(record.data)) {
          throw new BackupArchiveError('BACKUP_UPLOAD_INVALID', 'The backup contains invalid uploaded file data.');
        }
        const bytes = Buffer.from(record.data, 'base64');
        if (bytes.toString('base64') !== record.data || bytes.length > 64 * 1024 ||
            currentUpload.bytes + bytes.length > currentUpload.expectedBytes) {
          throw new BackupArchiveError('BACKUP_UPLOAD_INVALID', 'The backup contains invalid uploaded file data.');
        }
        currentUpload.bytes += bytes.length;
        currentUpload.hash.update(bytes);
        if (typeof onRecord === 'function') await onRecord(record);
        return;
      }
      if (record.type === 'upload-end') {
        if (!currentUpload || record.path !== currentUpload.path ||
            currentUpload.bytes !== currentUpload.expectedBytes ||
            record.sha256 !== currentUpload.hash.digest('hex')) {
          throw new BackupArchiveError('BACKUP_UPLOAD_CHECKSUM_MISMATCH', 'An uploaded file in the backup failed verification.');
        }
        uploadCount += 1;
        uploadBytes += currentUpload.bytes;
        if (typeof onRecord === 'function') await onRecord(record);
        currentUpload = null;
        return;
      }
      throw new BackupArchiveError('BACKUP_RECORD_NOT_ALLOWED', 'The backup contains an unsupported record type.');
    };

    while (true) {
      const frameLengthBytes = await reader.readExact(4, true);
      if (!frameLengthBytes) break;
      const frameLength = frameLengthBytes.readUInt32BE(0);
      if (frameLength < 36 || frameLength > MAX_FRAME_BYTES + 36) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'A backup frame has an invalid size.');
      }
      const frame = await reader.readExact(frameLength);
      const sequenceBytes = frame.subarray(0, 4);
      const sequence = sequenceBytes.readUInt32BE(0);
      const ciphertextLengthBytes = frame.subarray(4, 8);
      const ciphertextLength = ciphertextLengthBytes.readUInt32BE(0);
      if (sequence !== expectedSequence || frame.length !== 36 + ciphertextLength) {
        throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'Backup frames are missing, reordered, or malformed.');
      }
      expectedSequence += 1;
      const iv = frame.subarray(8, 20);
      const tag = frame.subarray(20, 36);
      const ciphertext = frame.subarray(36);
      let compressed;
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.concat([aadPrefix, sequenceBytes, ciphertextLengthBytes]));
        decipher.setAuthTag(tag);
        compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      } catch (error) {
        throw new BackupArchiveError('BACKUP_AUTH_FAILED', 'The backup could not be authenticated with the configured key.');
      }
      let plaintext;
      try {
        plaintext = await inflateRaw(compressed, { maxOutputLength: MAX_FRAME_PLAINTEXT_BYTES });
      } catch (error) {
        throw new BackupArchiveError('BACKUP_COMPRESSION_INVALID', 'A backup frame could not be decompressed.');
      }
      if (plaintext.length > MAX_FRAME_PLAINTEXT_BYTES) {
        throw new BackupArchiveError('BACKUP_FRAME_TOO_LARGE', 'A backup frame exceeded the safe size limit.');
      }
      const combined = pendingLine.length ? Buffer.concat([pendingLine, plaintext]) : plaintext;
      let offset = 0;
      while (offset < combined.length) {
        const newline = combined.indexOf(0x0a, offset);
        if (newline === -1) break;
        await processLine(combined.subarray(offset, newline));
        offset = newline + 1;
      }
      pendingLine = Buffer.from(combined.subarray(offset));
      if (pendingLine.length > MAX_LINE_BYTES) {
        throw new BackupArchiveError('BACKUP_RECORD_TOO_LARGE', 'A backup record exceeded the safe size limit.');
      }
    }

    if (pendingLine.length || !manifest || currentUpload) {
      throw new BackupArchiveError('BACKUP_FORMAT_INVALID', 'The backup is truncated or missing its authenticated manifest.');
    }
    await reader.assertEnd();

    if (manifest.formatVersion !== 1 || !Number.isInteger(manifest.schemaVersion)) {
      throw new BackupArchiveError('BACKUP_MANIFEST_INVALID', 'The backup manifest is invalid.');
    }
    if (manifest.schemaVersion > BACKUP_SCHEMA_VERSION) {
      throw new BackupArchiveError('BACKUP_SCHEMA_NEWER', 'This backup was created by a newer HealthSync schema.');
    }
    if (manifest.schemaVersion < BACKUP_SCHEMA_VERSION) {
      throw new BackupArchiveError('BACKUP_SCHEMA_UNSUPPORTED', 'This backup uses an unsupported schema version.');
    }
    if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION || manifest.keyId !== header.keyId ||
        manifest.backupId !== header.backupId || !Number.isInteger(manifest.createdByUserId) ||
        typeof manifest.createdAt !== 'string' || typeof manifest.appVersion !== 'string' ||
        manifest.backupType !== 'manual' || typeof manifest.includesUploads !== 'boolean') {
      throw new BackupArchiveError('BACKUP_MANIFEST_INVALID', 'The backup manifest is invalid or incompatible.');
    }
    if (!Array.isArray(manifest.tables) || manifest.tables.length !== BACKUP_TABLES.length) {
      throw new BackupArchiveError('BACKUP_TABLE_LIST_INVALID', 'The backup table list is incomplete.');
    }
    const tableCounts = {};
    for (let index = 0; index < BACKUP_TABLES.length; index += 1) {
      const expectedTable = BACKUP_TABLES[index];
      const manifestTable = manifest.tables[index];
      if (!manifestTable || manifestTable.name !== expectedTable.name ||
          !Number.isSafeInteger(manifestTable.rowCount) || manifestTable.rowCount < 0 ||
          !/^[a-f0-9]{64}$/.test(manifestTable.sha256)) {
        throw new BackupArchiveError('BACKUP_TABLE_LIST_INVALID', 'The backup table list is invalid.');
      }
      const actualCount = rowCounts.get(expectedTable.name);
      const actualHash = rowHashes.get(expectedTable.name).digest('hex');
      if (actualCount !== manifestTable.rowCount || actualHash !== manifestTable.sha256) {
        throw new BackupArchiveError('BACKUP_TABLE_CHECKSUM_MISMATCH', 'A table in the backup failed count or checksum verification.');
      }
      tableCounts[expectedTable.name] = actualCount;
    }
    if (!Number.isSafeInteger(manifest.uploadCount) || manifest.uploadCount !== uploadCount ||
        !Number.isSafeInteger(manifest.uploadBytes) || manifest.uploadBytes !== uploadBytes ||
        (uploadCount > 0 && !manifest.includesUploads)) {
      throw new BackupArchiveError('BACKUP_UPLOAD_CHECKSUM_MISMATCH', 'Uploaded file contents failed verification.');
    }

    return {
      valid: true,
      createdAt: manifest.createdAt,
      appVersion: manifest.appVersion,
      schemaVersion: manifest.schemaVersion,
      tableCounts,
      includesUploads: manifest.includesUploads,
      uploadCount,
      uploadBytes,
      keyId: manifest.keyId,
    };
  } catch (error) {
    if (error instanceof BackupArchiveError) throw error;
    if (error?.code === 'ENOENT') {
      throw new BackupArchiveError('BACKUP_FILE_MISSING', 'The uploaded backup file is unavailable.');
    }
    throw new BackupArchiveError('BACKUP_VERIFY_FAILED', 'The backup could not be verified.');
  } finally {
    if (stream) stream.destroy();
  }
}

module.exports = {
  BackupArchiveError,
  MAGIC,
  MAX_FRAME_PLAINTEXT_BYTES,
  encryptFrame,
  makeArchiveHeader,
  safeArchivePath,
  verifyArchiveFile,
};
