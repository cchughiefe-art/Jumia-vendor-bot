import db from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { config } from '../config.js';
const tokenCache = new Map();
function getCreds(vendorId) {
  const row = db.prepare('SELECT encrypted_blob FROM vendor_credentials WHERE vendor_id = ?').get(vendorId);
  if (!row) throw new Error(`No credentials for vendor ${vendorId}`);
  return decrypt(row.encrypted_blob);
}
function saveCreds(vendorId, creds) {
  db.prepare(`INSERT INTO vendor_credentials (vendor_id, encrypted_blob, updated_at) VALUES (?, ?, ?) ON CONFLICT(vendor_id) DO UPDATE SET encrypted_blob = excluded.encrypted_blob, updated_at = excluded.updated_at`).run(vendorId, encrypt(creds), new Date().toISOString());
}
export function storeVendorCredentials(vendorId, { clientId, refreshToken }) {
  saveCreds(vendorId, { clientId, refreshToken });
  tokenCache.delete(vendorId);
}
export async function getAccessToken(vendorId) {
  const cached = tokenCache.get(vendorId);
  if (cached && Date.now() < cached.exp - 60000) return cached.token;
  const creds = getCreds(vendorId);
  const vendor = db.prepare('SELECT jumia_country FROM vendors WHERE id = ?').get(vendorId);
  const base = config.jumia.countryBases[vendor?.jumia_country] || config.jumia.apiBase;
  const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: creds.clientId, refresh_token: creds.refreshToken });
  const resp = await fetch(`${base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!resp.ok) throw new Error(`Token refresh failed (${resp.status})`);
  const data = await resp.json();
  if (data.refresh_token && data.refresh_token !== creds.refreshToken) saveCreds(vendorId, { clientId: creds.clientId, refreshToken: data.refresh_token });
  tokenCache.set(vendorId, { token: data.access_token, exp: Date.now() + data.expires_in * 1000 });
  return data.access_token;
}
export async function validateCredentials({ clientId, refreshToken, country }) {
  const base = config.jumia.countryBases[country] || config.jumia.apiBase;
  const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken });
  const resp = await fetch(`${base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!resp.ok) throw new Error(`Invalid credentials (${resp.status})`);
  const data = await resp.json();
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}
