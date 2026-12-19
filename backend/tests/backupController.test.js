const assert = require('node:assert/strict');
const { PassThrough, Readable } = require('node:stream');
const test = require('node:test');
const backupService = require('../src/services/sqlBackupService');
const auditService = require('../src/services/auditService');
const pool = require('../src/config/database');
const { backupStatus, downloadBackup } = require('../src/controllers/backupController');

function responseStub() {
  const response = new PassThrough();
  response.headers = {};
  response.statusCode = 200;
  response.setHeader = (name, value) => { response.headers[name.toLowerCase()] = value; };
  response.status = (code) => {
    response.statusCode = code;
    return response;
  };
  response.json = (body) => {
    response.body = body;
    return response;
  };
  return response;
}

test('download controller streams SQL with the required file headers and completion audit', async (t) => {
  const originalPrepare = backupService.prepareSqlBackup;
  const originalAudit = auditService.logAudit;
  const auditActions = [];
  backupService.prepareSqlBackup = async () => ({
    stream: Readable.from(['-- SQL backup\n', 'CREATE TABLE `records` (`id` int);\n']),
    stats: { tableCount: 1, rowCount: 0 },
  });
  auditService.logAudit = async (entry) => {
    auditActions.push(entry.action);
    return true;
  };
  t.after(() => {
    backupService.prepareSqlBackup = originalPrepare;
    auditService.logAudit = originalAudit;
  });

  const response = responseStub();
  const output = [];
  response.on('data', (chunk) => output.push(chunk.toString()));
  await downloadBackup({ user: { user_id: 7 } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'application/sql');
  assert.match(response.headers['content-disposition'], /^attachment; filename="healthsync-backup-\d{4}-\d{2}-\d{2}\.sql"$/);
  assert.equal(response.headers['cache-control'], 'no-store, no-cache, must-revalidate, private');
  assert.match(response.headers['x-backup-created-at'], /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(output.join(''), '-- SQL backup\nCREATE TABLE `records` (`id` int);\n');
  assert.deepEqual(auditActions, ['DATABASE_BACKUP_STARTED', 'DATABASE_BACKUP_DOWNLOADED']);
});

test('backup status returns the last successfully completed SQL backup date', async (t) => {
  const originalQuery = pool.query;
  const lastBackupAt = '2026-12-20T02:00:00.000Z';
  pool.query = async (query) => {
    assert.match(query, /DATABASE_BACKUP_DOWNLOADED/);
    return [[{ lastBackupAt }], []];
  };
  t.after(() => { pool.query = originalQuery; });

  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await backupStatus({}, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { success: true, data: { lastBackupAt } });
});
