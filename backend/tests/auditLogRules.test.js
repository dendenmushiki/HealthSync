const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/config/database');
const { sanitizeAuditData } = require('../src/services/auditService');
const {
  buildFilters,
  cleanRow,
  csvCell,
  dateToManilaSql,
  activityPreviewSelect,
  formatManilaTimestamp,
  listAuditLogs,
  validateDateRange,
} = require('../src/controllers/auditController');

test('audit metadata redacts credential keys recursively', () => {
  const safe = sanitizeAuditData({
    user: { username: 'staff', password: 'temporary-password', password_hash: '$2b$10$private' },
    access_token: 'eyJhbGciOiJIUzI1NiJ9.abcdefghijk.abcdefghijk',
    changes: [{ field: 'role', value: 'bhw' }],
  });
  assert.equal(safe.user.username, 'staff');
  assert.equal(safe.user.password, '[REDACTED]');
  assert.equal(safe.user.password_hash, '[REDACTED]');
  assert.equal(safe.access_token, '[REDACTED]');
  assert.deepEqual(safe.changes, [{ field: 'role', value: 'bhw' }]);
});

test('audit search and filters bind values and retain actor/target distinction', () => {
  const query = buildFilters({
    q: "'; DROP TABLE audit_logs; --",
    actions: 'LOGIN_FAILED,user_created',
    modules: 'auth,users',
    userId: '12',
    target_user_id: '12',
    from: '2026-11-01',
    to: '2026-11-08',
    result: 'failure',
  });
  assert.match(query.where, /actor_id/);
  assert.match(query.where, /target\.user_id = \?/);
  assert.match(query.where, /ip_address LIKE \?/);
  assert.equal(query.params.includes("'; DROP TABLE audit_logs; --"), false);
  assert.ok(query.params.some((value) => String(value).includes("'; DROP TABLE audit_logs; --")));
  assert.deepEqual(query.params.slice(0, 9), Array(9).fill("%'; DROP TABLE audit_logs; --%"));
});

test('user activity filters match resolved target accounts and actor accounts', () => {
  const query = buildFilters({ target_user_id: '7' });

  assert.match(query.where, /target\.user_id = \?/);
  assert.match(query.where, /COALESCE\(al\.actor_id/);
  assert.doesNotMatch(query.where, /COALESCE\(al\.target_id/);
  assert.deepEqual(query.params, [7, 7]);
});

test('user activity count query includes the joins required by target-user filters', async (t) => {
  const originalQuery = pool.query;
  const calls = [];
  pool.query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }], []];
    if (sql.includes('SUM(CASE WHEN COALESCE(al.result')) return [[{ success: 1, failure: 0 }], []];
    return [[{ audit_id: 7, action: 'USER_UPDATED', result: 'success' }], []];
  };
  t.after(() => { pool.query = originalQuery; });

  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await listAuditLogs({ query: { target_user_id: '7', page: '1', pageSize: '10' } }, response);

  const countQuery = calls.find(({ sql }) => sql.includes('SUM(CASE WHEN COALESCE(al.result'));
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.total, 1);
  assert.match(countQuery.sql, /LEFT JOIN users target/);
  assert.match(countQuery.sql, /target\.user_id = \?/);
});

test('legacy failed sign-ins render the attempted username as target, never as actor', () => {
  const row = cleanRow({
    audit_id: 7,
    user_id: 12,
    actor_id: null,
    action: 'LOGIN_FAILED',
    target_type: 'user',
    target_label: '@hsync_admin',
    target_username: 'hsync_admin',
    description: 'Invalid password for account',
  });
  assert.equal(row.actor_id, null);
  assert.equal(row.description, 'Failed sign-in for @hsync_admin');
});

test('descriptions do not expose legacy numeric user or record identifiers', () => {
  const row = cleanRow({ action: 'UPDATE', description: 'Updated user 5 and resident #41' });
  assert.equal(row.description, 'Updated user account and record');
});

test('dashboard activity preview selects no audit payload or source details', () => {
  assert.match(activityPreviewSelect, /actor\.username AS actor_username/);
  assert.match(activityPreviewSelect, /target_label/);
  assert.doesNotMatch(activityPreviewSelect, /old_data|new_data|metadata|ip_address|user_agent/);
  const cleaned = cleanRow({ audit_id: 1, action: 'LOGIN', description: 'Signed in' });
  assert.equal('old_data' in cleaned || 'new_data' in cleaned || 'metadata' in cleaned, false);
});

test('audit dates use Manila wall time and reject invalid or reversed ranges', () => {
  assert.equal(dateToManilaSql('2026-11-08T11:29:00.000Z'), '2026-11-08 19:29:00');
  assert.equal(dateToManilaSql('2026-02-30'), null);
  assert.equal(formatManilaTimestamp(new Date('2026-11-08T11:29:00.000Z')), '2026-11-08T19:29:00+08:00');
  assert.equal(validateDateRange({ from: '2000-01-02', to: '2000-01-01' }), 'From date must be on or before To date.');
  assert.equal(validateDateRange({ from: '2026-02-30' }), 'Enter a valid date range.');
});

test('CSV cells quote content and neutralize spreadsheet formulas', () => {
  assert.equal(csvCell('=HYPERLINK("https://example.invalid")'), '"\'=HYPERLINK(""https://example.invalid"")"');
});
