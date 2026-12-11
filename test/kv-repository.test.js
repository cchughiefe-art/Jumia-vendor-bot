import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyValueRepository } from '../src/persistence/kv-repository.js';

function fixture() {
  const rows = new Map();
  const database = { prepare(sql) {
    if (sql.startsWith('SELECT v')) return { get: key => rows.has(key) ? { v: rows.get(key) } : undefined };
    if (sql.startsWith('INSERT INTO kv')) return { run: (key, value) => rows.set(key, value) };
    if (sql.startsWith('DELETE FROM kv')) return { run: key => rows.delete(key) };
    throw new Error('Unexpected SQL: ' + sql);
  }};
  const seal = value => 'sealed:' + Buffer.from(value).toString('base64');
  const unseal = value => Buffer.from(value.slice(7), 'base64').toString();
  return { repository: new KeyValueRepository(database, { seal, unseal }), rows };
}

test('encrypted key value repository stores, reads and removes structured values', () => {
  const { repository, rows } = fixture();
  repository.set('vendor:123', { shop: 'My shop', credits: 7 });
  assert.equal(rows.get('vendor:123').startsWith('sealed:'), true);
  assert.deepEqual(repository.get('vendor:123'), { shop: 'My shop', credits: 7 });
  repository.remove('vendor:123');
  assert.equal(repository.get('vendor:123'), undefined);
});

test('encrypted key value repository validates its database and codec dependencies', () => {
  assert.throws(() => new KeyValueRepository({}, { seal: () => '', unseal: () => '' }), /database/);
  assert.throws(() => new KeyValueRepository({ prepare() {} }, { seal: 'bad', unseal: () => '' }), /database/);
});
