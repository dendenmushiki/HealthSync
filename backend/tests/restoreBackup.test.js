const assert = require('node:assert/strict');
const test = require('node:test');

const {
  ensureTargetIsNotLive,
  parseArguments,
  parseMysqlUrl,
} = require('../src/scripts/restoreBackup');

test('restore arguments require explicit file and target values', () => {
  assert.throws(
    () => parseArguments(['--file']),
    /Missing value/
  );
  assert.equal(parseArguments(['--dry-run']).dryRun, true);
});

test('restore target URL parser extracts host port and database', () => {
  assert.deepEqual(
    parseMysqlUrl('mysql://alice:secret@tidb.example.com:4000/healthsync_recovery?ssl=true'),
    {
      host: 'tidb.example.com',
      port: 4000,
      database: 'healthsync_recovery',
    }
  );
});

test('restore refuses a target that matches the live TiDB database', () => {
  const originalHost = process.env.DB_HOST;
  const originalPort = process.env.DB_PORT;
  const originalName = process.env.DB_NAME;
  process.env.DB_HOST = 'tidb.example.com';
  process.env.DB_PORT = '4000';
  process.env.DB_NAME = 'healthsync_live';
  try {
    assert.throws(
      () => ensureTargetIsNotLive('mysql://alice:secret@tidb.example.com:4000/healthsync_live'),
      /live application database/
    );
  } finally {
    if (originalHost === undefined) delete process.env.DB_HOST;
    else process.env.DB_HOST = originalHost;
    if (originalPort === undefined) delete process.env.DB_PORT;
    else process.env.DB_PORT = originalPort;
    if (originalName === undefined) delete process.env.DB_NAME;
    else process.env.DB_NAME = originalName;
  }
});
