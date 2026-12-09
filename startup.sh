#!/bin/bash
set -euo pipefail

REPO_URL="https://github.com/cchughiefe-art/Jumia-vendor-bot.git"
DIR_NAME="Jumia-vendor-bot"

echo "🚀 Starting Deployment Process..."

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js 22+ is required (the app uses node:sqlite)."
  exit 1
fi
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "❌ Node.js 22+ is required. Current version: $(node --version)"
  exit 1
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "📦 Installing PM2 process manager..."
  npm install -g pm2
fi

if [ -d "$DIR_NAME/.git" ]; then
  echo "📂 Repository exists. Pulling latest changes..."
  cd "$DIR_NAME"
  git pull --ff-only origin main
else
  echo "📥 Cloning repository from GitHub..."
  git clone "$REPO_URL" "$DIR_NAME"
  cd "$DIR_NAME"
fi

npm install
if [ ! -f .env ]; then
  cp .env.example .env
  echo "⚠️ Created .env.example copy. Add your real tokens and encryption key before starting."
  exit 1
fi

pm2 restart jumia-bot --update-env 2>/dev/null || pm2 start src/index.js --name "jumia-bot"
pm2 save

echo "✅ Deployment complete."
echo "View logs with: pm2 logs jumia-bot"
