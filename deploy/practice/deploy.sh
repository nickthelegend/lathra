#!/usr/bin/env bash
# Puts the practice venue of the commit you are on onto a server: clean checkout, image, container. UNATTESTED, like `pnpm start`.
#
#   LATHRA_HOST=lathra-api.example.org LATHRA_ORIGIN=https://lathra-stellar.vercel.app deploy/practice/deploy.sh root@server [ssh options]
#
# With LATHRA_MACHINE=https://… (what `scripts/phala.sh register` prints) players go to that secure machine while it runs, and stay here
# otherwise. The server notices both by itself; run this again only for a machine with another address. It adds the machine to /health.
#
# The server needs Docker, and Traefik on a network called `coolify`. A round that is being played is played to its end first.
# LATHRA_OLD_SDK=1 as well: it also takes SDK 0.2, whose lines are not sealed. For the hour in which the page changes; then once more without.
# The image that ran until now stays as hk-lathra-api:before. README.md says how to go back to it.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${LATHRA_HOST:?the name of the server for the venue}" "${LATHRA_ORIGIN:?the page that may use it}"
to="${1:?user@server}"; shift
[ -z "$(git status --porcelain)" ] || { echo "Commit first: only a commit can be deployed." >&2; exit 1; }
commit=$(git rev-parse --short=12 HEAD)
dir=/opt/hk/lathra
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

echo "1. The sequencer GitHub built from this source"
tag=$(node_modules/.bin/tsx scripts/prebuilt.ts tag)
file=lathra-sequencer-linux-x64.gz
curl -fsSL -o "$work/$file" "https://github.com/nickthelegend/lathra/releases/download/$tag/$file" 2>/dev/null || gh release download "$tag" --repo nickthelegend/lathra --pattern "$file" --dir "$work" --clobber
gunzip -c "$work/$file" > "$work/lathra-sequencer"
want=$(node -p 'require("./scripts/lib/prebuilt.json").files["linux-x64"].sha256')
[ "$(shasum -a 256 "$work/lathra-sequencer" | cut -d' ' -f1)" = "$want" ] || { echo "It is not the pinned one." >&2; exit 1; }
echo "   $tag, sha256 $want"

echo "2. Commit $commit to the server, and its image"
git archive --format=tar HEAD package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json packages/sdk apps/house scripts deploy/practice | tar -x -C "$work"
rm "$work/$file"
# shellcheck disable=SC2029
COPYFILE_DISABLE=1 tar --no-xattrs -C "$work" -cz . | ssh "$@" "$to" "set -e; mkdir -p $dir/build-$commit; tar -xz -C $dir/build-$commit
  [ \$(df --output=avail -k / | tail -1) -gt 10485760 ] || { echo 'Less than 10 GB free on the server: not building.' >&2; exit 1; }
  cd $dir/build-$commit
  # the same commit once more (another setting) keeps its image, and 'before' stays the version before it
  docker image inspect hk-lathra-api:$commit >/dev/null 2>&1 || flock -w 3600 /opt/hk/.build.lock nice -n 15 docker build --quiet --build-arg LATHRA_COMMIT=$commit -t hk-lathra-api:$commit -f deploy/practice/Dockerfile .
  cp deploy/practice/compose.yaml $dir/compose.yaml
  printf 'LATHRA_COMMIT=%s\nLATHRA_HOST=%s\nLATHRA_ORIGIN=%s\nLATHRA_MACHINE=%s\nLATHRA_OLD_SDK=%s\n' '$commit' '$LATHRA_HOST' '$LATHRA_ORIGIN' '${LATHRA_MACHINE:-}' '${LATHRA_OLD_SDK:-}' > $dir/.env
  cd $dir; rm -rf $dir/build-$commit
  id() { docker images -q --no-trunc hk-lathra-api:\$1; }
  ran=\$(docker inspect -f '{{.Image}}' \$(docker compose ps -q api) 2>/dev/null || true); new=\$(id $commit); older=\$(id before)
  if [ -n \"\$ran\" ] && [ \"\$ran\" != \"\$new\" ]; then
    docker tag \$ran hk-lathra-api:before; echo \"   Kept as hk-lathra-api:before: \$ran\"
    case \"\$older\" in ''|\$ran|\$new) ;; *) docker rmi \$older >/dev/null 2>&1 || true ;; esac
  fi
  if [ -n \"\$(docker compose ps -q api)\" ]; then
    docker compose kill -s USR2 api >/dev/null
    for i in \$(seq 100); do
      docker compose exec -T api node -e \"fetch('http://127.0.0.1:8790/health').then((r) => r.json()).then((h) => process.exit(h.playing))\" 2>/dev/null && break
      [ \$i = 1 ] && echo '   Waiting for the rounds that are being played (15 minutes at most)'; sleep 10
    done
  fi
  docker compose up -d --wait --wait-timeout 120
  docker images --format '{{.Repository}}:{{.Tag}}' | grep '^hk-lathra-api:' | grep -vE ':($commit|before)\$' | xargs -r docker rmi >/dev/null"

echo "3. From outside"
for i in $(seq 30); do health=$(curl -fsS --max-time 10 "https://$LATHRA_HOST/health" 2>/dev/null) && echo "$health" | grep '"ok":true' && exit 0; sleep 4; done
echo "https://$LATHRA_HOST/health is not well: ${health:-no answer}" >&2; exit 1
