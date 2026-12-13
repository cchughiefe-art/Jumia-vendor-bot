export const CURRENT_SCHEMA_VERSION = 3;

/**
 * Create and migrate the SQLite schema without changing existing table names,
 * columns, encrypted values, or persisted business records.
 */
export function initializeSchema(db, { snapshot = false, now = Date.now } = {}) {
  if (!db || typeof db.exec !== 'function' || typeof db.prepare !== 'function') {
    throw new TypeError('A SQLite database connection is required');
  }

  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS actions (code TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT, expires INTEGER);`);

  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new Error('Database schema is newer than this release; refusing unsafe downgrade');
  }
  const held = db.prepare('SELECT expires FROM lease WHERE id=1').get();
  if (version < CURRENT_SCHEMA_VERSION && !snapshot && held?.expires > now()) {
    throw new Error('Stop the previous worker before migrating this database');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, tenant TEXT NOT NULL, payload TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      available INTEGER NOT NULL, created INTEGER NOT NULL, last_code TEXT);
    CREATE INDEX IF NOT EXISTS notifications_due ON notifications(state, available);
    CREATE TABLE IF NOT EXISTS audit_events (id INTEGER PRIMARY KEY, body TEXT NOT NULL, previous TEXT NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_windows (id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
    PRAGMA user_version=2;
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_jobs (id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS telegram_replies (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', body TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS write_operations (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS alert_deliveries (
      id TEXT PRIMARY KEY, tenant TEXT NOT NULL, owner TEXT NOT NULL, channel TEXT NOT NULL,
      body TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, code TEXT);
    CREATE INDEX IF NOT EXISTS alert_deliveries_owner ON alert_deliveries(owner,updated DESC);
    CREATE TABLE IF NOT EXISTS billing_invoices (id TEXT PRIMARY KEY,user TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS billing_invoices_user ON billing_invoices(user,created DESC);
    CREATE TABLE IF NOT EXISTS billing_credits (user TEXT PRIMARY KEY,available INTEGER NOT NULL DEFAULT 0,held INTEGER NOT NULL DEFAULT 0,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS billing_order_usage (id TEXT PRIMARY KEY,user TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS billing_payments (reference_digest TEXT PRIMARY KEY,invoice_id TEXT NOT NULL UNIQUE,user TEXT NOT NULL);
  `);
  const replyColumns = new Set(db.prepare('PRAGMA table_info(telegram_replies)').all().map(column => column.name));
  if (!replyColumns.has('last_code')) db.exec('ALTER TABLE telegram_replies ADD COLUMN last_code TEXT');
  if (!replyColumns.has('last_status')) db.exec('ALTER TABLE telegram_replies ADD COLUMN last_status INTEGER');
  db.exec('PRAGMA user_version=3');
  return { version: CURRENT_SCHEMA_VERSION };
}
