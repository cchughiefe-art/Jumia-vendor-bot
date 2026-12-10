import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO_URL = 'https://github.com/cchughiefe-art/Jumia-vendor-bot.git';
const DIR_NAME = 'Jumia-vendor-bot';
const botDir = path.resolve(process.cwd(), DIR_NAME);

console.log('🚀 Jumia Vendor Bot bootstrap starting...');

if (!fs.existsSync(botDir)) {
  console.log('📥 Cloning the bot repository...');
  execSync(`git clone ${REPO_URL} ${DIR_NAME}`, { stdio: 'inherit', cwd: process.cwd() });
} else {
  console.log('📂 Updating the bot repository...');
  execSync('git pull --ff-only origin main', { stdio: 'inherit', cwd: botDir });
}

console.log('📦 Installing exact locked dependencies...');
execSync('npm install --include=optional --no-audit --no-fund', { stdio: 'inherit', cwd: botDir });

if (!fs.existsSync(path.join(botDir, '.env'))) {
  console.error('❌ .env was not found inside the Jumia-vendor-bot folder.');
  console.error('Create it there with your existing bot credentials before starting.');
  process.exit(1);
}

console.log('🔄 Starting the current application entry point...');
const child = spawn(process.execPath, ['start.mjs'], {
  cwd: botDir,
  stdio: 'inherit',
  env: process.env
});

let stopping = false;
let finished = false;

function stopChild(signal) {
  if (finished || stopping) return;
  stopping = true;
  console.log(`🛑 Forwarding ${signal} to the bot process...`);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill(signal);
  }
}

process.on('SIGINT', () => stopChild('SIGINT'));
process.on('SIGTERM', () => stopChild('SIGTERM'));

child.on('error', (error) => {
  console.error('❌ Could not launch the bot:', error);
  process.exitCode = 1;
});

child.on('close', (code, signal) => {
  finished = true;
  if (signal) console.log(`Bot process stopped by signal ${signal}`);
  process.exitCode = code ?? (signal ? 1 : 0);
});
