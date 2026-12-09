#!/bin/bash

echo "🚀 Starting Deployment..."

# Pull the latest code IF the .git folder exists
if [ -d ".git" ]; then
    echo "📂 Pulling latest changes from GitHub..."
    git fetch --all
    git reset --hard origin/main
fi

# Setup .env if missing
if [ ! -f .env ]; then
    echo "📝 Creating .env file from example..."
    cp .env.example .env
    echo "⚠️ WARNING: You must edit .env with your actual tokens!"
fi

# Start the bot
echo "🔄 Starting Node.js application..."
node src/index.js
