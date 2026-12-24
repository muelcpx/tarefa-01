'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const dotenv = require('dotenv');
const { Pool } = require('pg');
const { databaseConfig, ensureTestSchema } = require('../src/config');

async function run() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Backup/restore test blocked: NODE_ENV must be exactly "test".');
  }

  dotenv.config({
    path: path.resolve(__dirname, '..', '.env.test'),
    override: false,
    quiet: true
  });
  const pool = new Pool(databaseConfig());
  let client;
  let transactionStarted = false;
  try {
    await ensureTestSchema(pool);
    client = await pool.connect();

    const schema = await client.query(
      "SELECT current_schema() AS schema, current_setting('search_path') AS search_path"
    );
    const activePath = String(schema.rows[0] && schema.rows[0].search_path || '')
      .split(',')
      .map((item) => item.trim().replace(/^\"|\"$/g, '').toLowerCase())
      .filter(Boolean);
    if (schema.rows[0].schema !== 'test' || activePath.length !== 1 || activePath[0] !== 'test') {
      throw new Error('Backup/restore test requires an active search_path containing only "test".');
    }

    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(`
      CREATE TEMP TABLE backup_restore_records (
        record_key TEXT PRIMARY KEY,
        payload JSONB NOT NULL
      ) ON COMMIT DROP
    `);

    const runId = crypto.randomUUID();
    const fixtures = [
      { key: `${runId}:alpha`, payload: { title: 'alpha', sequence: 1 } },
      { key: `${runId}:beta`, payload: { title: 'beta', sequence: 2 } },
      { key: `${runId}:gamma`, payload: { title: 'gamma', sequence: 3 } }
    ];
    for (const fixture of fixtures) {
      await client.query(
        'INSERT INTO backup_restore_records (record_key, payload) VALUES ($1, $2::jsonb)',
        [fixture.key, JSON.stringify(fixture.payload)]
      );
    }

    const exported = (await client.query(
      'SELECT record_key, payload FROM backup_restore_records ORDER BY record_key'
    )).rows;
    assert.equal(exported.length, fixtures.length);

    await client.query('DELETE FROM backup_restore_records');
    assert.equal(Number((await client.query('SELECT COUNT(*) AS count FROM backup_restore_records')).rows[0].count), 0);

    for (const record of exported) {
      await client.query(
        'INSERT INTO backup_restore_records (record_key, payload) VALUES ($1, $2::jsonb)',
        [record.record_key, JSON.stringify(record.payload)]
      );
    }

    const restored = (await client.query(
      'SELECT record_key, payload FROM backup_restore_records ORDER BY record_key'
    )).rows;
    assert.deepEqual(restored, exported);
    assert.equal(
      crypto.createHash('sha256').update(JSON.stringify(restored)).digest('hex'),
      crypto.createHash('sha256').update(JSON.stringify(exported)).digest('hex')
    );

    await client.query('DELETE FROM backup_restore_records');
    assert.equal(Number((await client.query('SELECT COUNT(*) AS count FROM backup_restore_records')).rows[0].count), 0);
    await client.query('COMMIT');
    transactionStarted = false;
    console.log(`Backup/restore simulation passed (${restored.length} records; test schema only).`);
  } catch (error) {
    if (transactionStarted && client) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((error) => {
    console.error('Backup/restore simulation failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { run };
