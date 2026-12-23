#!/usr/bin/env bash
# Builds Lathra's public page from the commit you are on and uploads the built files, nothing else: no source, no keys.
# The server has to be up already (deploy.sh): the first upload is public at once. Needs the Vercel CLI, signed in.
#   deploy/practice/page.sh                 builds, looks through it, uploads
#   deploy/practice/page.sh --check [dir]   uploads nothing; with a folder, leaves the page there to try it (scripts/strangers.ts, PAGE)
set -euo pipefail
cd "$(dirname "$0")/../.."
export VITE_SEQUENCER_URL="${LATHRA_API:-https://lathra-api.201-18-198-162.sslip.io}" SITE_URL="${LATHRA_ORIGIN:-https://lathra-stellar.vercel.app}"
[ -z "$(git status --porcelain)" ] || { echo "Commit first: only a commit can be deployed." >&2; exit 1; }
LATHRA_COMMIT=$(git rev-parse --short=12 HEAD); export LATHRA_COMMIT
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
(cd apps/web && pnpm run typecheck >/dev/null && node_modules/.bin/vite build --outDir "$out/dist" --emptyOutDir --logLevel warn)
if grep -rnIlE 'sk-ant-|PRIVATE KEY|S[A-Z2-7]{55}|/Users/|/Volumes/' "$out/dist"; then echo "Not uploaded: look at these files." >&2; exit 1; fi
grep -rqF "$VITE_SEQUENCER_URL" "$out/dist/assets" || { echo "Not uploaded: the page does not name its server." >&2; exit 1; }
[ -z "$(find "$out/dist" -name '*.map' -o -name '.env*')" ] || { echo "Not uploaded: source maps or .env files." >&2; exit 1; }
cat > "$out/dist/vercel.json" <<'J'
{
  "rewrites": [{ "source": "/((?!assets/|art/).*)", "destination": "/index.html" }],
  "headers": [
    { "source": "/assets/(.*)", "headers": [{ "key": "cache-control", "value": "public, max-age=31536000, immutable" }] },
    { "source": "/art/(.*)", "headers": [{ "key": "cache-control", "value": "public, max-age=604800" }] },
    { "source": "/(.*)", "headers": [{ "key": "x-content-type-options", "value": "nosniff" }, { "key": "x-frame-options", "value": "DENY" }, { "key": "referrer-policy", "value": "no-referrer" }] }
  ]
}
J
echo "Built from $LATHRA_COMMIT: $(find "$out/dist" -type f | wc -l | tr -d ' ') files, $(du -sh "$out/dist" | cut -f1), no keys, no paths of this computer."
if [ "${1:-}" = "--check" ]; then
  [ -z "${2:-}" ] || { mkdir -p "$2"; cp -R "$out/dist/." "$2"; }
  exit 0
fi
curl -fsS --max-time 15 "$VITE_SEQUENCER_URL/health" | grep -q '"ok":true' || { echo "Not uploaded: $VITE_SEQUENCER_URL is not well. Its /health says why." >&2; exit 1; }
vercel deploy "$out/dist" --prod --yes --project lathra-stellar
