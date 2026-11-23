#!/usr/bin/env bash
# End-to-end verification in real n8n Docker image (docker.n8n.io/n8nio/n8n:latest).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

pnpm run build
mkdir -p "$ROOT/tmp"
TGZ_NAME="$(npm_config_cache=/tmp/npm-cache npm pack --pack-destination "$ROOT/tmp" | tail -n 1)"
TGZ_PATH="$ROOT/tmp/$TGZ_NAME"
WORKFLOW="$ROOT/examples/sample-workflow-4way-conditions.json"

echo "▶ Installing $TGZ_NAME as an n8n community package and executing sample workflow..."
docker run --rm --entrypoint sh \
	-e DB_TYPE=sqlite \
	-e GENERIC_TIMEZONE=UTC \
	-e N8N_COMMUNITY_PACKAGES_ENABLED=true \
	-e N8N_UNVERIFIED_PACKAGES_ENABLED=true \
	-e N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=false \
	-v "$TGZ_PATH:/tmp/pkg.tgz:ro" \
	-v "$WORKFLOW:/tmp/workflow.json:ro" \
	docker.n8n.io/n8nio/n8n:latest \
	-c '
		set -e
		mkdir -p /home/node/.n8n/nodes
		cd /home/node/.n8n/nodes
		echo "{\"name\":\"installed-nodes\",\"private\":true}" > package.json
		npm install --no-audit --no-fund --ignore-scripts /tmp/pkg.tgz
		n8n import:workflow --input=/tmp/workflow.json
		n8n execute --id=foxSchemaMultiCondTest1 --rawOutput
	'
