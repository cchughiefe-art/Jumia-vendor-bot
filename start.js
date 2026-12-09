import { execSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const REPO_URL = 'https://github.com/cchughiefe-art/Jumia-vendor-bot.git';
const DIR_NAME = 'Jumia-vendor-bot';

console.log('🚀 Bootstrap started...');

if (!fs.existsSync(DIR_NAME)) {
    console.log('📥 Cloning repository...');
    execSync(`git clone ${REPO_URL}`, { stdio: 'inherit' });
} else {
    console.log('📂 Pulling latest code...');
    execSync(`cd ${DIR_NAME} && git pull origin main`, { stdio: 'inherit' });
}

const nodeModulesPath = path.join(DIR_NAME, 'node_modules');
if (!fs.existsSync(nodeModulesPath)) {
    console.log('📦 Installing npm dependencies...');
    execSync(`cd ${DIR_NAME} && npm install`, { stdio: 'inherit' });
}

const envPath = path.join(DIR_NAME, '.env');
if (!fs.existsSync(envPath)) {
    console.log('⚠️ WARNING: .env file not found!');
    console.log('👉 You must create .env inside the Jumia-vendor-bot folder.');
}

console.log('🔄 Starting the bot...');
const child = spawn('node', ['src/index.js'], {
    cwd: path.join(process.cwd(), DIR_NAME),
    stdio: 'inherit'
});
child.on('close', (code) => process.exit(code));
