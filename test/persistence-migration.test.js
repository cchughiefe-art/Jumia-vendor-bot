import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { sealData } from '../src/persistence/data-crypto.js';

test('version-one database migration preserves encrypted vendor data, credits and queued notices across restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'jumia-persistence-migration-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir);
  const key = randomBytes(32);
  const encodedKey = key.toString('base64');
  const file = join(dataDir, 'bot.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE seen (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
    CREATE TABLE outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL);
    CREATE TABLE messages (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE actions (code TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE lease (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT, expires INTEGER);
    CREATE TABLE billing_credits (user TEXT PRIMARY KEY, available INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0);
    PRAGMA user_version=1;
  `);
  const account = { mode: 'credits', trial: { granted: 20 }, bonus: { available: 3, held: 1, used: 0 } };
  legacy.prepare('INSERT INTO kv VALUES (?,?)').run('billingAccount:200', sealData(key, JSON.stringify(account)));
  legacy.prepare('INSERT INTO billing_credits VALUES (?,?,?,?)').run('200', 22, 1, 0);
  legacy.prepare('INSERT INTO outbox(text) VALUES (?)').run('New order notice');
  legacy.prepare('INSERT INTO outbox(text) VALUES (?)').run('Jumia feed update notice');
  legacy.close();

  let store = new Store(dataDir, encodedKey);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.deepEqual(store.get('billingAccount:200'), account);
  assert.deepEqual({ ...store.db.prepare('SELECT available,held,used FROM billing_credits WHERE user=?').get('200') }, {
    available: 22, held: 1, used: 0
  });
  const rows = store.db.prepare('SELECT text FROM outbox ORDER BY id').all();
  assert.ok(rows.every(row => row.text.includes('enc:v1:')));
  assert.equal(store.decodeNotice(store.nextNotice()).text, 'New order notice');
  assert.equal(store.decodeNotice(store.db.prepare('SELECT * FROM outbox WHERE id=2').get()).text, 'Jumia feed update notice');
  store.close();

  store = new Store(dataDir, encodedKey);
  assert.deepEqual(store.get('billingAccount:200'), account);
  assert.deepEqual({ ...store.db.prepare('SELECT available,held,used FROM billing_credits WHERE user=?').get('200') }, {
    available: 22, held: 1, used: 0
  });
  assert.equal(store.decodeNotice(store.nextNotice()).text, 'New order notice');
});
