const assert = require('node:assert/strict');
const express = require('express');
const test = require('node:test');
const pool = require('../src/config/database');
const configureTrustProxy = require('../src/config/trustProxy');
const {
  requireBackupHttps,
  requireFreshBackupAdmin,
} = require('../src/middleware/requireFreshBackupAdmin');

function responseStub() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('backup authorization checks the current database role and audits a stale admin claim', async (t) => {
  const originalQuery = pool.query;
  const statements = [];
  pool.query = async (sql) => {
    statements.push(sql);
    if (String(sql).startsWith('SELECT role, is_active FROM users')) {
      return [[{ role: 'BHW', is_active: 1 }], []];
    }
    if (String(sql).includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error('Unexpected mocked query');
  };
  t.after(() => { pool.query = originalQuery; });

  const req = {
    user: { user_id: 23, role: 'admin' },
    ip: '192.0.2.10',
    socket: { remoteAddress: '192.0.2.10' },
    get: () => 'backup-authorization-test',
  };
  const res = responseStub();
  let nextCalled = false;
  await requireFreshBackupAdmin(req, res, () => { nextCalled = true; });

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.errorCode, undefined);
  assert.equal(nextCalled, false);
  assert.equal(statements.length, 2);
  assert.match(statements[1], /INSERT INTO audit_logs/);
});

test('a current Administrator role is accepted even when the JWT role is stale', async (t) => {
  const originalQuery = pool.query;
  pool.query = async () => [[{ role: 'Administrator', is_active: 1 }], []];
  t.after(() => { pool.query = originalQuery; });

  const req = { user: { user_id: 24, role: 'bhw' } };
  const res = responseStub();
  let nextCalled = false;
  await requireFreshBackupAdmin(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.backupCurrentRole, 'administrator');
  assert.equal(res.statusCode, 200);
});

test('production backup endpoints reject HTTP and missing or invalid forwarded protocols', async (t) => {
  const originalQuery = pool.query;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTrustProxy = process.env.TRUST_PROXY;
  const statements = [];
  process.env.NODE_ENV = 'production';
  process.env.TRUST_PROXY = 'false';
  pool.query = async (sql) => {
    statements.push(sql);
    return [{ affectedRows: 1 }, []];
  };
  t.after(() => {
    pool.query = originalQuery;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = originalTrustProxy;
  });

  for (const forwardedProtocol of [null, 'http', 'ftp', 'https,http', 'https']) {
    const req = {
      secure: false,
      user: { user_id: 25 },
      get: (name) => name === 'x-forwarded-proto' ? forwardedProtocol : 'backup-https-test',
    };
    const res = responseStub();
    let nextCalled = false;
    await requireBackupHttps(req, res, () => { nextCalled = true; });

    assert.equal(res.statusCode, 426);
    assert.equal(res.body.errorCode, 'BACKUP_HTTPS_REQUIRED');
    assert.equal(nextCalled, false);
  }
  assert.equal(statements.length, 5);
  assert.match(statements[0], /INSERT INTO audit_logs/);
});

test('production accepts HTTPS forwarded through the configured Render proxy hop', async (t) => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTrustProxy = process.env.TRUST_PROXY;
  process.env.NODE_ENV = 'production';
  process.env.TRUST_PROXY = 'false';
  t.after(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = originalTrustProxy;
  });

  const app = express();
  configureTrustProxy(app, { NODE_ENV: 'production', TRUST_PROXY: 'false' });
  assert.equal(app.get('trust proxy'), 1);
  app.get('/backup', requireBackupHttps, (req, res) => {
    res.json({ secure: req.secure, protocol: req.protocol });
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/backup`, {
    headers: { 'X-Forwarded-Proto': 'https' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { secure: true, protocol: 'https' });
});

test('localhost HTTP development requests remain available', async (t) => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTrustProxy = process.env.TRUST_PROXY;
  process.env.NODE_ENV = 'development';
  process.env.TRUST_PROXY = 'false';
  t.after(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = originalTrustProxy;
  });

  const req = { secure: false, get: () => null };
  const res = responseStub();
  let nextCalled = false;
  await requireBackupHttps(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
});

test('production accepts a direct HTTPS request', async (t) => {
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  const req = { secure: true, get: () => null };
  const res = responseStub();
  let nextCalled = false;
  await requireBackupHttps(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
});
