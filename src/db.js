import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('jumia-saas.db');
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS vendors (
    id TEXT PRIMARY KEY, business_name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    telegram_chat_id TEXT, whatsapp_jid TEXT, whatsapp_status TEXT NOT NULL DEFAULT 'pending',
    whatsapp_link_code TEXT, whatsapp_link_exp INTEGER, jumia_country TEXT NOT NULL DEFAULT 'ng',
    auto_fulfill INTEGER DEFAULT 1, preferred_hub_id TEXT, pending_hub_options TEXT,
    pending_hub_order_ids TEXT, created_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS vendor_credentials (
    vendor_id TEXT PRIMARY KEY REFERENCES vendors(id) ON DELETE CASCADE,
    encrypted_blob TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS processed_orders (
    vendor_id TEXT NOT NULL, order_id TEXT NOT NULL, channel TEXT NOT NULL,
    notified_at TEXT NOT NULL, PRIMARY KEY (vendor_id, order_id, channel)
  );
  CREATE TABLE IF NOT EXISTS global_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

db.prepare('INSERT OR IGNORE INTO global_settings (key, value) VALUES (?, ?)').run('admin_alerts_enabled', '1');

export default db;
