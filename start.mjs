import { chdir, loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
chdir(fileURLToPath(new URL('.', import.meta.url)));
try { loadEnvFile('.env'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
if (!process.env.DATA_KEY && /^[a-f0-9]{64}$/i.test(process.env.CREDENTIAL_ENCRYPTION_KEY || '')) {
  process.env.DATA_KEY = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY, 'hex').toString('base64');
}
await import('./src/main.js');
