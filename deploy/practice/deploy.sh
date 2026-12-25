#!/usr/bin/env bash
# Puts the practice venue of the commit you are on onto a server: clean checkout, image, container. UNATTESTED, like `pnpm start`.
#
#   LATHRA_HOST=lathra-api.example.org LATHRA_ORIGIN=https://lathra-stellar.vercel.app deploy/practice/deploy.sh root@server [ssh options]
#
# With LATHRA_MACHINE=https://… (what `scripts/phala.sh register` prints) players go to that secure machine while it runs, and stay here
# otherwise. The server notices both by itself; run this again only for a machine with another address. It adds the machine to /health.
#
# With LATHRA_ENCRYPTED=1 a second container runs beside it: one round of private perps at a time, on encrypted accounts. With
# LATHRA_NEIGHBOUR=https://… as well, the event stream of something on the same server that must not be slowed down, it takes no new round
# while those ticks are late (apps/house/src/neighbour.ts). Both are off when they are not set. After each new version it plays one round
# itself, for everybody to watch.
#
# The server needs Docker, Traefik on a network called `coolify`, and the two files for random numbers (README.md). A round that is being played is played to its end first.
# LATHRA_OLD_SDK=1 as well: it also takes SDK 0.2, whose lines are not sealed. For the hour in which the page changes; then once more without.
# The server's part of this is on-server.sh. The image that ran until now stays as hk-lathra-api:before. README.md says how to go back to it.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${LATHRA_HOST:?the name of the server for the venue}" "${LATHRA_ORIGIN:?the page that may use it}"
to="${1:?user@server}"; shift
[ -z "$(git status --porcelain)" ] || { echo "Commit first: only a commit can be deployed." >&2; exit 1; }
commit=$(git rev-parse --short=12 HEAD)
dir=/opt/hk/lathra
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

# shellcheck disable=SC2029
ssh "$@" "$to" "bash -s -- $dir" < deploy/practice/vrf-files.sh

echo "1. The sequencer GitHub built from this source"
tag=$(node_modules/.bin/tsx scripts/prebuilt.ts tag)
# get <its name in the image> <its name in the release> <where prebuilt.json has its sha256>
get() {
  local want file=$2-linux-x64.gz
  want=$(node -p "require('./scripts/lib/prebuilt.json').$3?.['linux-x64']?.sha256 ?? ''")
  [ -n "$want" ] || { echo "scripts/lib/prebuilt.json has no $2 for this source." >&2; exit 1; }
  curl -fsSL -o "$work/$file" "https://github.com/nickthelegend/lathra/releases/download/$tag/$file" 2>/dev/null || gh release download "$tag" --repo nickthelegend/lathra --pattern "$file" --dir "$work" --clobber
  gunzip -c "$work/$file" > "$work/$1"; rm "$work/$file"
  [ "$(shasum -a 256 "$work/$1" | cut -d' ' -f1)" = "$want" ] || { echo "$2 is not the pinned one." >&2; exit 1; }
  echo "   $tag, $2, sha256 $want"
}
get lathra-sequencer lathra-sequencer files
[ -z "${LATHRA_ENCRYPTED:-}" ] || get lathra-sequencer-encrypted lathra-sequencer-encrypted encrypted

echo "2. Commit $commit to the server, and its image"
git archive --format=tar HEAD package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json packages/sdk apps/house scripts deploy/practice | tar -x -C "$work"
settings=$(for v in LATHRA_HOST LATHRA_ORIGIN LATHRA_MACHINE LATHRA_OLD_SDK LATHRA_ENCRYPTED LATHRA_NEIGHBOUR; do printf '%s=%q ' "$v" "${!v:-}"; done)
# shellcheck disable=SC2029
COPYFILE_DISABLE=1 tar --no-xattrs -C "$work" -cz . | ssh "$@" "$to" "set -e; mkdir -p $dir/build-$commit; tar -xz -C $dir/build-$commit; LATHRA_DIR=$dir $settings bash $dir/build-$commit/deploy/practice/on-server.sh $commit"

echo "3. From outside"
well() {
  local health
  for _ in $(seq 30); do health=$(curl -fsS --max-time 10 "https://$LATHRA_HOST$1/health" 2>/dev/null) && echo "$health" | grep '"ok":true' && return; sleep 4; done
  echo "https://$LATHRA_HOST$1/health is not well: ${health:-no answer}" >&2; exit 1
}
well ""
[ -z "${LATHRA_ENCRYPTED:-}" ] || well /encrypted
