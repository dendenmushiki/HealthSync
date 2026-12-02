const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  BackupArchiveError,
  MAX_FRAME_PLAINTEXT_BYTES,
  encryptFrame,
  makeArchiveHeader,
  verifyArchiveFile,
} = require('../src/services/backupArchive');
const { deriveArchiveKey } = require('../src/services/backupKeys');
const { BACKUP_SCHEMA_VERSION, BACKUP_TABLES } = require('../src/services/backupTables');

const masterKey = Buffer.alloc(32, 19);
const keyId = 'test-key';

async function createArchive({ userRow = null, includeUploads = false } = {}) {
  const backupId = crypto.randomUUID();
  const header = {
    formatVersion: 1,
    keyId,
    backupId,
    createdAt: '2026-01-01T00:00:00.000Z',
    algorithm: 'AES-256-GCM',
    compression: 'deflate-raw-per-frame',
  };
  const serializedHeader = makeArchiveHeader(header);
  const derivedKey = deriveArchiveKey(masterKey, backupId);
  const chunks = [serializedHeader.bytes];
  const rowCounts = {};
  const tableEntries = [];
  let sequence = 0;
  for (const table of BACKUP_TABLES) {
    const rows = table.name === 'users' && userRow ? [userRow] : [];
    const hash = crypto.createHash('sha256');
    for (const row of rows) {
      hash.update(Buffer.from(`${JSON.stringify(row)}\n`, 'utf8'));
      const line = Buffer.from(`${JSON.stringify({ type: 'table-row', table: table.name, row })}\n`, 'utf8');
      for (let offset = 0; offset < line.length; offset += MAX_FRAME_PLAINTEXT_BYTES) {
        chunks.push(encryptFrame(
          line.subarray(offset, Math.min(offset + MAX_FRAME_PLAINTEXT_BYTES, line.length)),
          sequence,
          derivedKey,
          serializedHeader.aadPrefix
        ));
        sequence += 1;
      }
    }
    rowCounts[table.name] = rows.length;
    tableEntries.push({ name: table.name, rowCount: rows.length, sha256: hash.digest('hex') });
  }
  const manifest = {
    formatVersion: 1,
    appVersion: 'test',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: header.createdAt,
    createdByUserId: 7,
    backupType: 'manual',
    keyId,
    backupId,
    includesUploads: includeUploads,
    uploadCount: 0,
    uploadBytes: 0,
    tables: tableEntries,
  };
  const manifestLine = Buffer.from(`${JSON.stringify({ type: 'manifest', manifest })}\n`, 'utf8');
  chunks.push(encryptFrame(manifestLine, sequence, derivedKey, serializedHeader.aadPrefix));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hsbak-test-'));
  const filePath = path.join(directory, 'test.hsbak');
  await fs.writeFile(filePath, Buffer.concat(chunks));
  return {
    directory,
    filePath,
    bytes: Buffer.concat(chunks),
    rowCounts,
    keyring: { activeKeyId: keyId, keys: new Map([[keyId, masterKey]]) },
  };
}

async function removeArchive(archive) {
  await fs.rm(archive.directory, { recursive: true, force: true });
}

test('verifies an encrypted archive and returns summary metadata only', async () => {
  const row = Object.fromEntries(BACKUP_TABLES.find((table) => table.name === 'users').columns.map((column) => [column, null]));
  row.user_id = 7;
  row.username = 'synthetic-user';
  row.password = '$2b$12$synthetic-hash';
  const archive = await createArchive({ userRow: row });
  try {
    const result = await verifyArchiveFile(archive.filePath, archive.keyring);
    assert.equal(result.valid, true);
    assert.equal(result.tableCounts.users, 1);
    assert.equal(result.tableCounts.residents, 0);
    assert.equal(result.includesUploads, false);
    assert.equal(Object.prototype.hasOwnProperty.call(result, 'rows'), false);
  } finally {
    await removeArchive(archive);
  }
});

test('rejects encrypted-frame tampering and a wrong key', async () => {
  const archive = await createArchive();
  try {
    const tampered = Buffer.from(archive.bytes);
    tampered[tampered.length - 1] ^= 0x01;
    await fs.writeFile(archive.filePath, tampered);
    await assert.rejects(
      verifyArchiveFile(archive.filePath, archive.keyring),
      (error) => error instanceof BackupArchiveError && error.code === 'BACKUP_AUTH_FAILED'
    );

    await fs.writeFile(archive.filePath, archive.bytes);
    const wrongKeyring = { activeKeyId: keyId, keys: new Map([[keyId, Buffer.alloc(32, 20)]]) };
    await assert.rejects(
      verifyArchiveFile(archive.filePath, wrongKeyring),
      (error) => error instanceof BackupArchiveError && error.code === 'BACKUP_AUTH_FAILED'
    );
  } finally {
    await removeArchive(archive);
  }
});

test('rejects truncated archives and columns outside the static whitelist', async () => {
  const archive = await createArchive();
  try {
    await fs.writeFile(archive.filePath, archive.bytes.subarray(0, archive.bytes.length - 5));
    await assert.rejects(
      verifyArchiveFile(archive.filePath, archive.keyring),
      (error) => error instanceof BackupArchiveError
    );

    const table = BACKUP_TABLES.find((item) => item.name === 'users');
    const invalidRow = Object.fromEntries(table.columns.map((column) => [column, null]));
    invalidRow.user_id = 7;
    invalidRow.offline_pin_hash = 'must-not-be-allowed';
    const invalidArchive = await createArchive({ userRow: invalidRow });
    try {
      await assert.rejects(
        verifyArchiveFile(invalidArchive.filePath, invalidArchive.keyring),
        (error) => error instanceof BackupArchiveError && error.code === 'BACKUP_TABLE_NOT_ALLOWED'
      );
    } finally {
      await removeArchive(invalidArchive);
    }
  } finally {
    await removeArchive(archive);
  }
});
