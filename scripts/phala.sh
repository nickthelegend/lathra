#!/usr/bin/env bash
# Runs Lathra on a secure machine at Phala Cloud, one step at a time: scripts/phala.sh <step>
# docs/PHALA.md walks through every step. The steps are in deploy/phala/steps.ts.
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v node >/dev/null || [ "$(node -p 'parseInt(process.versions.node)')" -lt 22 ]; then
  echo "Setup required: Node 22 or newer. https://nodejs.org" >&2
  exit 1
fi
if [ ! -e node_modules/tsx ] || [ ! -e packages/sdk/node_modules ]; then
  echo "Setup required: the project's packages. Run: corepack enable && pnpm install" >&2
  exit 1
fi
exec node_modules/.bin/tsx deploy/phala/steps.ts "$@"
