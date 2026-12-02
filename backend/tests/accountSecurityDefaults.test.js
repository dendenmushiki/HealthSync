const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
const servicePath = require.resolve('../src/services/accountSecurityService');

function loadAccountSecurityService(pool) {
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename === servicePath && request === '../config/database') return pool;
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[servicePath];
  try {
    return require(servicePath);
  } finally {
    Module._load = originalLoad;
  }
}

test('new accounts default to light while stored preferences remain unchanged', async () => {
  let storedPreferences = null;
  const pool = {
    async query(sql) {
      if (sql.startsWith('SELECT preferences')) {
        return [storedPreferences ? [{ preferences: storedPreferences }] : [], []];
      }
      return [[], []];
    },
  };
  const { readPreferences } = loadAccountSecurityService(pool);

  assert.equal((await readPreferences(1)).theme, 'light');

  storedPreferences = JSON.stringify({ theme: 'dark', textSize: 'large' });
  const existing = await readPreferences(2);
  assert.equal(existing.theme, 'dark');
  assert.equal(existing.textSize, 'large');
});
