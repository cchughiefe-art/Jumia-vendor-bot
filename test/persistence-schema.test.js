import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeSchema, CURRENT_SCHEMA_VERSION } from '../src/persistence/schema.js';

test('initializes the current schema and preserves existing version-one records', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE lease (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT, expires INTEGER);
      INSERT INTO kv VALUES ('existing', 'encrypted-payload');
      PRAGMA user_version=1;
    `);
    const result = initializeSchema(db, { now: () => 1000 });
    assert.deepEqual(result, { version: CURRENT_SCHEMA_VERSION });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
    assert.equal(db.prepare('SELECT v FROM kv WHERE k=?').get('existing').v, 'encrypted-payload');
    for (const table of ['notifications','audit_events','rate_windows','telegram_jobs','telegram_replies','write_operations','alert_deliveries','billing_invoices','billing_credits','billing_order_usage','billing_payments']) {
      assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table), table);
    }
  } finally { db.close(); }
});

test('refuses an unsafe downgrade from a newer schema', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE lease (id INTEGER PRIMARY KEY, expires INTEGER); PRAGMA user_version=99;');
    assert.throws(() => initializeSchema(db), /newer than this release/);
  } finally { db.close(); }
});

test('requires the previous worker to stop before a live schema migration', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE lease (id INTEGER PRIMARY KEY, expires INTEGER); INSERT INTO lease VALUES (1, 5000); PRAGMA user_version=1;');
    assert.throws(() => initializeSchema(db, { now: () => 1000 }), /Stop the previous worker/);
    assert.equal(initializeSchema(db, { snapshot: true, now: () => 1000 }).version, 2);
  } finally { db.close(); }
});

test('rejects an invalid database dependency', () => {
  assert.throws(() => initializeSchema(null), /SQLite database connection/);
});
