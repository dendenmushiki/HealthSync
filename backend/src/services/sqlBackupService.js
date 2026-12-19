const { Readable } = require('node:stream');
const pool = require('../config/database');

const ROW_STREAM_HIGH_WATER_MARK = 32;
const BINARY_COLUMN_TYPES = /^(?:tinyblob|blob|mediumblob|longblob|binary|varbinary|bit|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)\b/i;

function quoteIdentifier(identifier) {
  return `\`${String(identifier).replace(/`/g, '``')}\``;
}

function sqlString(value) {
  const hex = Buffer.from(value, 'utf8').toString('hex');
  return `CONVERT(X'${hex}' USING utf8mb4)`;
}

function serializeSqlValue(value) {
  if (value === null) return 'NULL';
  if (value === undefined) throw new TypeError('Missing database column value.');
  if (Buffer.isBuffer(value)) return `X'${value.toString('hex')}'`;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError('Invalid date value in database row.');
    return sqlString(value.toISOString().replace('T', ' ').replace('Z', ''));
  }
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite number in database row.');
    return String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return sqlString(value);
  if (typeof value === 'object') {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('Unsupported object value in database row.');
    return sqlString(json);
  }
  throw new TypeError('Unsupported value in database row.');
}

function buildInsertStatement(tableName, columns, row) {
  const insertableColumns = columns.filter(({ Extra }) => !/\b(?:VIRTUAL|STORED)\s+GENERATED\b/i.test(String(Extra || '')));
  const columnList = insertableColumns.map(({ Field }) => quoteIdentifier(Field)).join(', ');
  const values = insertableColumns.map(({ Field }) => serializeSqlValue(row[Field])).join(', ');
  return `INSERT INTO ${quoteIdentifier(tableName)} (${columnList}) VALUES (${values});\n`;
}

function buildSelectProjection(columns) {
  return columns
    .filter(({ Extra }) => !/\b(?:VIRTUAL|STORED)\s+GENERATED\b/i.test(String(Extra || '')))
    .map(({ Field, Type }) => {
      const identifier = quoteIdentifier(Field);
      if (BINARY_COLUMN_TYPES.test(String(Type || ''))) return identifier;
      return `CAST(${identifier} AS CHAR) AS ${identifier}`;
    }).join(', ');
}

function getBackupFilename(date = new Date()) {
  const dateStamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return `healthsync-backup-${dateStamp}.sql`;
}

async function prepareSqlBackup({
  databasePool = pool,
  date = new Date(),
} = {}) {
  const connection = await databasePool.getConnection();
  let handedOff = false;
  try {
    await connection.query("SET time_zone = '+00:00'");
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    const [tableRows] = await connection.query(
      `SELECT TABLE_NAME
       FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys', 'metrics_schema')
         AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME`
    );

    const tables = [];
    for (const { TABLE_NAME: name } of tableRows) {
      const identifier = quoteIdentifier(name);
      const [createRows] = await connection.query(`SHOW CREATE TABLE ${identifier}`);
      const [columnRows] = await connection.query(`SHOW COLUMNS FROM ${identifier}`);
      const createStatement = createRows[0]?.['Create Table'];
      if (!createStatement || columnRows.length === 0) {
        throw new Error('Database table schema could not be read.');
      }
      tables.push({ name, createStatement, columns: columnRows });
    }

    const stats = { tableCount: tables.length, rowCount: 0 };
    const statements = async function* generateStatements() {
      let completed = false;
      try {
        yield `-- HealthSync SQL backup generated ${date.toISOString()}\n`;
        yield 'SET NAMES utf8mb4;\n';
        yield 'SET @HEALTHSYNC_PREVIOUS_TIME_ZONE = @@SESSION.time_zone;\n';
        yield "SET time_zone = '+00:00';\n";
        yield 'SET FOREIGN_KEY_CHECKS = 0;\n\n';
        for (const table of tables) {
          yield `DROP TABLE IF EXISTS ${quoteIdentifier(table.name)};\n`;
        }
        yield '\n';

        for (const table of tables) {
          yield `${table.createStatement};\n`;
          const projection = buildSelectProjection(table.columns);
          const selectSql = `SELECT ${projection} FROM ${quoteIdentifier(table.name)}`;
          // PromiseConnection.query buffers results; use its underlying mysql2 query stream instead.
          const rowStream = connection.connection
            .query(selectSql)
            .stream({ highWaterMark: ROW_STREAM_HIGH_WATER_MARK });
          for await (const row of rowStream) {
            yield buildInsertStatement(table.name, table.columns, row);
            stats.rowCount += 1;
          }
          yield '\n';
        }

        yield 'SET FOREIGN_KEY_CHECKS = 1;\n';
        yield 'SET time_zone = @HEALTHSYNC_PREVIOUS_TIME_ZONE;\n';
        await connection.commit();
        completed = true;
      } finally {
        try {
          if (!completed) await connection.rollback();
        } finally {
          connection.release();
        }
      }
    };

    const stream = Readable.from(statements());
    handedOff = true;
    return { stream, stats };
  } catch (error) {
    if (!handedOff) {
      try {
        await connection.rollback();
      } finally {
        connection.release();
      }
    }
    throw error;
  }
}

module.exports = {
  ROW_STREAM_HIGH_WATER_MARK,
  buildInsertStatement,
  buildSelectProjection,
  getBackupFilename,
  prepareSqlBackup,
  quoteIdentifier,
  serializeSqlValue,
};
