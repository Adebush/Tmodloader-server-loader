#!/usr/bin/env bash
# Build the pre-packaged runtime consumed by start-panel.sh.
# Output: dist/panel-runtime.tar.gz (contains tmod-panel/ with node_modules)
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./package.json').version")"
rm -rf dist/tmod-panel dist/panel-runtime-*.tar.gz dist/panel-runtime.tar.gz
mkdir -p dist/tmod-panel

cp -a server public package.json package-lock.json LICENSE README.md dist/tmod-panel/
cp -a start-panel.sh dist/tmod-panel/start-panel.sh
printf '%s\n' "$(git rev-parse --short HEAD 2>/dev/null || date +%s)" > dist/tmod-panel/VERSION

( cd dist/tmod-panel && npm ci --omit=dev --no-audit --no-fund >/dev/null )

tar -czf "dist/panel-runtime-${VERSION}.tar.gz" -C dist tmod-panel

echo "built dist/panel-runtime-${VERSION}.tar.gz"
du -h "dist/panel-runtime-${VERSION}.tar.gz"
