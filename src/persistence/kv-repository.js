export class KeyValueRepository {
  constructor(database, { seal, unseal }) {
    if (!database?.prepare || typeof seal !== 'function' || typeof unseal !== 'function') {
      throw new TypeError('A database and encrypted value codec are required');
    }
    this.database = database;
    this.seal = seal;
    this.unseal = unseal;
  }

  get(key) {
    const row = this.database.prepare('SELECT v FROM kv WHERE k=?').get(key);
    return row ? JSON.parse(this.unseal(row.v)) : undefined;
  }

  set(key, value) {
    this.database
      .prepare('INSERT INTO kv VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
      .run(key, this.seal(JSON.stringify(value)));
  }

  remove(key) {
    this.database.prepare('DELETE FROM kv WHERE k=?').run(key);
  }
}
