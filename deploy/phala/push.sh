#!/usr/bin/env bash
# Stores the image under a name taken from its source, and writes which exact image it is.
#   deploy/phala/push.sh <repository> <image.json> <image.tar> <other digest>
#       a file made by build.sh, and the digest another computer got from the same source
#   deploy/phala/push.sh <repository> <image.json>
#       the rehearsal's: the local image called lathra-sequencer, unless this source is stored already
# SOURCE is that name; without it, git says it.
set -euo pipefail
cd "$(dirname "$0")/../.."
SOURCE="${SOURCE:-$(scripts/phala.sh source-tag)}"
digest() { docker buildx imagetools inspect "$1:$SOURCE" --format '{{.Manifest.Digest}}' 2>/dev/null || true; }
SAME=null
if [ $# = 4 ]; then
  BUILT="$(tar -xOf "$3" index.json | grep -oE '"digest": ?"sha256:[0-9a-f]{64}"' | cut -d'"' -f4)"
  SAME=$([ "$BUILT" = "$4" ] && echo true || echo false)
  skopeo copy --quiet --preserve-digests "oci-archive:$3" "docker://$1:$SOURCE"
  DIGEST="$(digest "$1")"
  [ "$DIGEST" = "$BUILT" ] || { echo "the registry has $DIGEST, not the image that was built, $BUILT" >&2; exit 1; }
else
  DIGEST="$(digest "$1")"
  if [ -n "$DIGEST" ]; then
    echo "already stored: $1:$SOURCE"
  else
    docker tag lathra-sequencer "$1:$SOURCE"
    docker push --quiet "$1:$SOURCE"
    DIGEST="$(digest "$1")"
  fi
fi
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "the registry names no digest for $1:$SOURCE" >&2; exit 1; }
printf '{ "ref": "%s@%s", "source": "%s", "sameTwice": %s }\n' "$1" "$DIGEST" "$SOURCE" "$SAME" | tee "$2"
