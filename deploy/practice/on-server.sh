#!/usr/bin/env bash
# The part of deploy.sh that runs on the server, in the unpacked commit: image, then containers. deploy.sh starts it, and CI does
# (.github/workflows/practice-both.yml). Settings: deploy.sh. LATHRA_DIR is where compose.yaml, .env and the way back live.
set -euo pipefail
cd "$(dirname "$0")/../.."
commit="${1:?commit}" here=$PWD dir="${LATHRA_DIR:?}" both=${LATHRA_ENCRYPTED:+encrypted}
bash deploy/practice/vrf-files.sh "$dir"
[ "$(df --output=avail -k / | tail -1)" -gt 10485760 ] || { echo 'Less than 10 GB free on the server: not building.' >&2; exit 1; }

# the same commit once more (another setting) keeps its image, and 'before' stays the version before it; but not an image without the second program
has() { docker image inspect "hk-lathra-api:$commit" >/dev/null 2>&1 && { [ -z "$both" ] || docker run --rm --network none --entrypoint test "hk-lathra-api:$commit" -e /lathra/lathra-sequencer-encrypted; }; }
has || flock -w 3600 "$dir/../.build.lock" nice -n 15 docker build --quiet --build-arg "LATHRA_COMMIT=$commit" -t "hk-lathra-api:$commit" -f deploy/practice/Dockerfile .
cp deploy/practice/compose.yaml "$dir/compose.yaml"
cat > "$dir/.env" <<ENV
LATHRA_COMMIT=$commit
LATHRA_HOST=${LATHRA_HOST:?}
LATHRA_ORIGIN=${LATHRA_ORIGIN:?}
LATHRA_MACHINE=${LATHRA_MACHINE:-}
LATHRA_OLD_SDK=${LATHRA_OLD_SDK:-}
LATHRA_ENCRYPTED=${both:+/encrypted}
LATHRA_NEIGHBOUR=${LATHRA_NEIGHBOUR:-}
COMPOSE_PROFILES=$both
ENV
# from here on that file counts, as it does for whoever types a command there later: compose would take the shell's settings first
unset LATHRA_HOST LATHRA_ORIGIN LATHRA_MACHINE LATHRA_OLD_SDK LATHRA_ENCRYPTED LATHRA_NEIGHBOUR
cd "$dir"
case "$here" in "$dir"/build-*) rm -rf "$here" ;; esac

compose() { docker compose --profile encrypted "$@"; }
id() { docker images -q --no-trunc "hk-lathra-api:$1"; }
api=$(compose ps -q api)
ran=$([ -z "$api" ] || docker inspect -f "{{.Image}}" "$api" 2>/dev/null || true) new=$(id "$commit") older=$(id before)
if [ -n "$ran" ] && [ "$ran" != "$new" ]; then
  docker tag "$ran" hk-lathra-api:before; echo "   Kept as hk-lathra-api:before: $ran"
  case "$older" in ''|"$ran"|"$new") ;; *) docker rmi "$older" >/dev/null 2>&1 || true ;; esac
fi

# no new rounds from now on, in either of them; then the ones that are on, to their end
running=$(compose ps --services --status running | grep -xE 'api|encrypted' || true)
for one in $running; do compose kill -s USR2 "$one" >/dev/null; done
for one in $running; do
  for i in $(seq 150); do
    compose exec -T "$one" node -e "fetch('http://127.0.0.1:8790/health').then((r) => r.json()).then((h) => process.exit(h.playing))" 2>/dev/null && break
    [ "$i" = 1 ] && echo '   Waiting for the rounds that are being played (15 minutes at most, 25 on encrypted accounts)'
    sleep 10
  done
done
compose up -d --wait --wait-timeout 120 api
if [ -n "$both" ]; then
  compose up -d --wait --wait-timeout 240 encrypted || echo '   The second server, for encrypted accounts, did not come up. The first one runs. Look: docker compose logs encrypted' >&2
else
  compose rm --stop --force encrypted >/dev/null 2>&1 || true
fi
# there may be no older one
docker images --format '{{.Repository}}:{{.Tag}}' | { grep '^hk-lathra-api:' || true; } | { grep -vE ":($commit|before)\$" || true; } | xargs -r docker rmi >/dev/null
