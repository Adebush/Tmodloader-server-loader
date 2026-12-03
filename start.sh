#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.5+ is required: https://nodejs.org" >&2
  exit 1
fi

MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$MAJOR" -lt 22 ]; then
  echo "Node.js 22.5+ is required (found $(node -v)). node:sqlite is required." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[start] installing dependencies..."
  npm install --omit=dev --no-audit --no-fund
fi

export NODE_ENV="${NODE_ENV:-production}"
exec node server/index.js
