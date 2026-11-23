#!/usr/bin/env bash
# Build and stage this community node into tmp/n8n-pack for mounting into n8n.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PACK="$ROOT/tmp/n8n-pack/n8n-nodes-fox-schema-multi-conditions"

cd "$ROOT"
pnpm build

rm -rf "$PACK"
mkdir -p "$PACK"

node -e '
const fs = require("fs");
const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
delete pkg.devDependencies;
fs.writeFileSync(process.argv[2], JSON.stringify(pkg, null, 2) + "\n");
' "$ROOT/package.json" "$PACK/package.json"
cp -R "$ROOT/dist" "$PACK/dist"
cp "$ROOT/README.md" "$PACK/README.md"
cp "$ROOT/LICENSE" "$PACK/LICENSE"

echo "✓ packed → $PACK"
ls -la "$PACK"
