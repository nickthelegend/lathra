#!/usr/bin/env bash
# Are the two files for random numbers on this server (README.md, Random numbers), for the container's user alone? It looks at them from
# outside and never opens them. deploy.sh asks this before it sends anything, on-server.sh before it builds or stops anything.
#   vrf-files.sh <the folder of compose.yaml>
set -euo pipefail
for name in key payers; do
  file="${1:?folder}/vrf/$name"
  about=$(stat -c '%F, mode %a, user %u' "$file" 2>/dev/null || echo 'not there')
  [ "$about" = 'regular file, mode 600, user 1000' ] && continue
  echo "Setup required: $file must be a file with mode 600 that belongs to user 1000 (deploy/practice/README.md, Random numbers). It is: $about. Nothing was stopped." >&2
  exit 1
done
