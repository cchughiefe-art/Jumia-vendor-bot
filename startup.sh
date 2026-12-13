#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/cchughiefe-art/Jumia-vendor-bot.git}"
DIR_NAME="${DIR_NAME:-Jumia-vendor-bot}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"

echo "🚀 Deploying Jumia Vendor Bot from ${DEPLOY_BRANCH}..."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 24+ is required." >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Node.js 24+ is required. Current version: $(node --version)" >&2
  exit 1
fi

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

if [ -d "$DIR_NAME/.git" ]; then
  cd "$DIR_NAME"
  git fetch origin "$DEPLOY_BRANCH"
  if git show-ref --verify --quiet "refs/heads/$DEPLOY_BRANCH"; then
    git checkout "$DEPLOY_BRANCH"
  else
    git checkout -b "$DEPLOY_BRANCH" "origin/$DEPLOY_BRANCH"
  fi
  # npm must never rewrite the committed lockfile on the server. Restore only
  # this generated dependency file before pulling; preserve .env and app data.
  git restore --source=HEAD --worktree -- package-lock.json
  git pull --ff-only origin "$DEPLOY_BRANCH"
else
  git clone --branch "$DEPLOY_BRANCH" --single-branch "$REPO_URL" "$DIR_NAME"
  cd "$DIR_NAME"
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env.example copy. Add real credentials and DATA_KEY before starting."
  exit 1
fi

npm ci --ignore-scripts
pm2 delete jumia-bot >/dev/null 2>&1 || true
pm2 start start.mjs --name "jumia-bot" --interpreter node
pm2 save

echo "✅ Deployment complete."
echo "View logs with: pm2 logs jumia-bot"
