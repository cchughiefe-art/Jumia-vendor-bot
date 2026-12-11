import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chdir, loadEnvFile } from 'node:process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
chdir(root);

// Some hosting panels launch start.mjs directly and skip the repository
// bootstrap. Repair an incomplete install before importing application modules.
if (!existsSync('node_modules/pdf-lib/package.json')) {
  console.log('📦 pdf-lib is missing. Installing locked project dependencies...');
  const install = spawnSync('npm', ['install', '--include=optional', '--no-audit', '--no-fund'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env
  });
  if (install.error) throw install.error;
  if (install.status !== 0) {
    console.error('❌ Dependency installation failed. The bot will not start.');
    process.exit(install.status || 1);
  }
}

try { loadEnvFile('.env'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
if (!process.env.DATA_KEY && /^[a-f0-9]{64}$/i.test(process.env.CREDENTIAL_ENCRYPTION_KEY || '')) {
  process.env.DATA_KEY = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY, 'hex').toString('base64');
}

// Keep the updater as the long-lived parent. It launches the verified release
// and keeps local secrets and persistent data outside the replaceable code tree.
if (process.env.GITHUB_UPDATE_TOKEN?.trim()) {
  const { main } = await import('./auto-update.mjs');
  await main();
} else {
  await import('./src/main.js');
}
