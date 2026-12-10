#!/usr/bin/env bash
set -euo pipefail

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Node.js 24+ is required. Current version: $(node --version)" >&2
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env. Add your credentials and DATA_KEY, then run this script again."
  exit 1
fi

npm install --package-lock-only --ignore-scripts
npm ci
exec node start.mjs
