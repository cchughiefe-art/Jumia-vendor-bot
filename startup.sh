#!/bin/bash

# Configuration
REPO_URL="https://github.com/cchughiefe-art/Jumia-vendor-bot.git"
DIR_NAME="Jumia-vendor-bot"

echo "🚀 Starting Deployment Process..."

# 1. Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed. Please install Node.js 20+ first."
    exit 1
fi

# 2. Install PM2 globally if not installed
if ! command -v pm2 &> /dev/null; then
    echo "📦 Installing PM2 process manager..."
    npm install -g pm2
fi

# 3. Clone or Pull the repository
if [ -d "$DIR_NAME" ]; then
    echo "📂 Repository exists. Pulling latest changes..."
    cd "$DIR_NAME"
    git pull origin main
else
    echo "📥 Cloning repository from GitHub..."
    git clone "$REPO_URL"
    cd "$DIR_NAME"
fi

# 4. Install dependencies
echo "📦 Installing npm dependencies..."
npm install

# 5. Setup .env file if it doesn't exist
if [ ! -f .env ]; then
    echo "📝 Creating .env file from example..."
    cp .env.example .env
    echo "⚠️ WARNING: You must edit .env with your actual tokens before the bot will work!"
fi

# 6. Start or Restart the bot using PM2
echo "🔄 Starting/Restarting the bot..."
pm2 restart jumia-bot --update-env 2>/dev/null || pm2 start src/index.js --name "jumia-bot"

# 7. Save PM2 state so it restarts on server reboot
pm2 save

echo "✅ Deployment Complete!"
echo "To view the WhatsApp Pairing Code and logs, run: pm2 logs jumia-bot"
