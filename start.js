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

// Always sync node_modules with package-lock.json. Checking only whether the
// node_modules folder exists can leave required packages (such as pdf-lib) missing.
console.log('📦 Installing exact locked dependencies...');
execSync('npm ci --include=optional', { stdio: 'inherit', cwd: botDir });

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

child.on('error', (error) => {
  console.error('❌ Could not launch the bot:', error);
  process.exit(1);
});
child.on('close', (code, signal) => {
  if (signal) {
    console.error(`Bot process stopped by signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
