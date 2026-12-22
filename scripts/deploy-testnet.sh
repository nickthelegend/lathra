#!/usr/bin/env bash
# Builds and deploys Lathra's contracts to Stellar testnet and records them in
# deployments/testnet.json, moving the contracts they replace to `history`.
# Needs a funded identity (default lathra-deployer:
# `stellar keys generate lathra-deployer --network testnet --fund`).
#
#   scripts/deploy-testnet.sh              beacon, attested hub, practice hub
#   scripts/deploy-testnet.sh hub practice only the named ones, on the recorded beacon
set -euo pipefail
source "$(dirname "$0")/lib/tx.sh"
SRC="${LATHRA_DEPLOYER:-lathra-deployer}"
NET=testnet
FILE="$ROOT/deployments/testnet.json"
OUT="$ROOT/target/wasm"
WANT="${*:-beacon hub practice}"
wants() { [[ " $WANT " == *" $1 "* ]]; }

# One crate, two contracts: only the practice one is built with --features practice.
(cd "$ROOT/contracts" &&
  stellar contract build --package lathra-beacon --out-dir "$OUT" >/dev/null 2>&1 &&
  stellar contract build --package lathra-session-hub --out-dir "$OUT" >/dev/null 2>&1 &&
  stellar contract build --package lathra-session-hub --features practice --out-dir "$OUT/practice" >/dev/null 2>&1)
ADMIN="$(stellar keys address "$SRC" 2>/dev/null)"

# deploy <name in testnet.json> <wasm file> [constructor args...]; the address ends up in $TX_RESULT
deploy() {
  local name="$1" wasm="$2" hash upload; shift 2
  run_tx "upload $name wasm" contract upload --wasm "$wasm" --source "$SRC" --network $NET
  hash="$TX_RESULT"; upload="$TX_HASH"
  run_tx "deploy $name" contract deploy --wasm-hash "$hash" --source "$SRC" --network $NET ${@:+-- "$@"}
  node "$ROOT/scripts/lib/record-deploy.mjs" "$FILE" "$name" "$TX_RESULT" "$hash" "$upload" "$TX_HASH"
}
recorded() { node -p 'JSON.parse(require("fs").readFileSync(process.argv[1]))[process.argv[2]].contract' "$FILE" "$1"; }

if wants beacon; then deploy beacon "$OUT/lathra_beacon.wasm"; fi
BEACON="$(recorded beacon)"
if wants hub; then deploy sessionHub "$OUT/lathra_session_hub.wasm" --admin "$ADMIN" --beacon "$BEACON"; fi
if wants practice; then deploy practiceHub "$OUT/practice/lathra_session_hub.wasm" --admin "$ADMIN" --beacon "$BEACON"; fi
node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1]));for(const k of ["beacon","sessionHub","practiceHub"])if(d[k])console.log(k.padEnd(12),d[k].contract)' "$FILE"
