const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const {
  buildInsertStatement,
  buildSelectProjection,
  getBackupFilename,
  prepareSqlBackup,
  quoteIdentifier,
  ROW_STREAM_HIGH_WATER_MARK,
  serializeSqlValue,
} = require('../src/services/sqlBackupService');

function makeDatabasePool({ columns, createStatement, rows, rowStreamError = null }) {
  const statements = [];
  const connectionState = { committed: false, rolledBack: false, released: false, streamHighWaterMark: null };
  const connection = {
    connection: {
      query(sql) {
        statements.push(sql);
        return {
          stream(options) {
            connectionState.streamHighWaterMark = options.highWaterMark;
            const values = (async function* rowValues() {
              for (const row of rows) yield row;
              if (rowStreamError) throw rowStreamError;
            }());
            return Readable.from(values);
          },
        };
      },
    },
    async query(sql) {
      statements.push(sql);
      if (String(sql).includes('INFORMATION_SCHEMA.TABLES')) {
        return [[{ TABLE_NAME: 'future_module_records' }], []];
      }
      if (String(sql).startsWith('SHOW CREATE TABLE')) {
        return [[{ 'Create Table': createStatement }], []];
      }
      if (String(sql).startsWith('SHOW COLUMNS FROM')) return [columns, []];
      return [[], []];
    },
    async commit() { connectionState.committed = true; },
    async rollback() { connectionState.rolledBack = true; },
    release() { connectionState.released = true; },
  };
  return {
    connectionState,
    statements,
    async getConnection() { return connection; },
  };
}

test('discovers tables dynamically and streams schema and rows with preserved values', async () => {
  const columns = [
    { Field: 'record_id', Type: 'bigint' },
    { Field: 'resident_id', Type: 'bigint' },
    { Field: 'notes', Type: 'text' },
    { Field: 'recorded_at', Type: 'datetime' },
    { Field: 'metadata', Type: 'json' },
    { Field: 'attachment', Type: 'longblob' },
    { Field: 'remarks', Type: 'varchar(255)' },
  ];
  const createStatement = 'CREATE TABLE `future_module_records` (`record_id` bigint NOT NULL AUTO_INCREMENT, `resident_id` bigint NOT NULL, PRIMARY KEY (`record_id`), KEY `idx_recorded_at` (`recorded_at`), CONSTRAINT `fk_future_resident` FOREIGN KEY (`resident_id`) REFERENCES `residents` (`resident_id`)) ENGINE=InnoDB AUTO_INCREMENT=8';
  const row = {
    record_id: '9007199254740993',
    resident_id: '4',
    notes: "O'Reilly\\clinic\nvisit",
    recorded_at: '2026-12-20 02:40:00',
    metadata: '{"value":"quote: \\""}',
    attachment: Buffer.from([0, 255]),
    remarks: null,
  };
  const databasePool = makeDatabasePool({ columns, createStatement, rows: [row] });
  const prepared = await prepareSqlBackup({
    databasePool,
    date: new Date('2026-12-19T16:30:00.000Z'),
  });
  const chunks = [];
  for await (const chunk of prepared.stream) chunks.push(String(chunk));
  const sql = chunks.join('');

  assert.match(sql, /SET NAMES utf8mb4;/);
  assert.match(sql, /SET FOREIGN_KEY_CHECKS = 0;/);
  assert.match(sql, /DROP TABLE IF EXISTS `future_module_records`;/);
  assert.match(sql, /AUTO_INCREMENT=8/);
  assert.match(sql, /KEY `idx_recorded_at`/);
  assert.match(sql, /CONSTRAINT `fk_future_resident` FOREIGN KEY/);
  assert.match(sql, /INSERT INTO `future_module_records`/);
  assert.match(sql, /CONVERT\(X'39303037313939323534373430393933' USING utf8mb4\)/);
  assert.ok(sql.includes(serializeSqlValue(row.notes)));
  assert.ok(sql.includes(serializeSqlValue(row.recorded_at)));
  assert.ok(sql.includes(serializeSqlValue(row.metadata)));
  assert.match(sql, /X'00ff'/);
  assert.match(sql, /NULL\);/);
  assert.match(sql, /SET FOREIGN_KEY_CHECKS = 1;/);
  assert.match(databasePool.statements.join('\n'), /START TRANSACTION WITH CONSISTENT SNAPSHOT/);
  assert.match(databasePool.statements.join('\n'), /INFORMATION_SCHEMA\.TABLES/);
  assert.equal(databasePool.connectionState.streamHighWaterMark, ROW_STREAM_HIGH_WATER_MARK);
  assert.equal(databasePool.connectionState.committed, true);
  assert.equal(databasePool.connectionState.rolledBack, false);
  assert.equal(databasePool.connectionState.released, true);
  assert.equal(prepared.stats.tableCount, 1);
  assert.equal(prepared.stats.rowCount, 1);
});

test('SQL serializer safely handles nulls, strings, JSON, and binary data', () => {
  assert.equal(serializeSqlValue(null), 'NULL');
  assert.throws(() => serializeSqlValue(undefined), /Missing database column value/);
  assert.equal(serializeSqlValue("a'b\\c\n"), `CONVERT(X'6127625c630a' USING utf8mb4)`);
  assert.equal(serializeSqlValue({ enabled: true }), `CONVERT(X'7b22656e61626c6564223a747275657d' USING utf8mb4)`);
  assert.equal(serializeSqlValue(Buffer.from([0, 255])), "X'00ff'");
  assert.equal(quoteIdentifier('odd`table'), '`odd``table`');
  assert.match(
    buildSelectProjection([{ Field: 'payload', Type: 'blob' }, { Field: 'visit_date', Type: 'date' }]),
    /^`payload`, CAST\(`visit_date` AS CHAR\) AS `visit_date`$/
  );
  assert.match(
    buildInsertStatement('records', [{ Field: 'value' }], { value: null }),
    /VALUES \(NULL\);/
  );
  const generatedColumns = [
    { Field: 'source_value', Type: 'int' },
    { Field: 'derived_value', Type: 'int', Extra: 'STORED GENERATED' },
  ];
  assert.match(buildSelectProjection(generatedColumns), /`source_value`/);
  assert.doesNotMatch(buildSelectProjection(generatedColumns), /derived_value/);
  assert.doesNotMatch(
    buildInsertStatement('records', generatedColumns, { source_value: 1, derived_value: 2 }),
    /derived_value/
  );
});

test('failed row streams roll back and release the snapshot connection', async () => {
  const databasePool = makeDatabasePool({
    columns: [{ Field: 'record_id', Type: 'int' }],
    createStatement: 'CREATE TABLE `future_module_records` (`record_id` int)',
    rows: [],
    rowStreamError: new Error('row stream failed'),
  });
  const prepared = await prepareSqlBackup({ databasePool });
  await assert.rejects(async () => {
    for await (const chunk of prepared.stream) void chunk;
  }, /row stream failed/);
  assert.equal(databasePool.connectionState.rolledBack, true);
  assert.equal(databasePool.connectionState.released, true);
  assert.equal(databasePool.connectionState.committed, false);
});

test('backup filenames use the HealthSync local calendar date', () => {
  assert.equal(
    getBackupFilename(new Date('2026-12-19T16:30:00.000Z')),
    'healthsync-backup-2026-12-20.sql'
  );
});
