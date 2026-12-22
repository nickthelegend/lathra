#!/usr/bin/env bash
# Stores the image under a name taken from its source, once, and writes which exact image it is.
#   deploy/phala/push.sh <repository> <image.json>
# Needs a local image called lathra-sequencer, or builds it.
set -euo pipefail
cd "$(dirname "$0")/../.."
SOURCE="$(scripts/phala.sh source-tag)"
digest() { docker buildx imagetools inspect "$1:$SOURCE" --format '{{.Manifest.Digest}}' 2>/dev/null || true; }
DIGEST="$(digest "$1")"
if [ -n "$DIGEST" ]; then
  echo "already stored: $1:$SOURCE"
else
  docker image inspect lathra-sequencer >/dev/null 2>&1 || docker build -f deploy/phala/Dockerfile -t lathra-sequencer .
  docker tag lathra-sequencer "$1:$SOURCE"
  docker push --quiet "$1:$SOURCE"
  DIGEST="$(digest "$1")"
fi
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "the registry names no digest for $1:$SOURCE" >&2; exit 1; }
printf '{ "ref": "%s@%s", "source": "%s" }\n' "$1" "$DIGEST" "$SOURCE" | tee "$2"
