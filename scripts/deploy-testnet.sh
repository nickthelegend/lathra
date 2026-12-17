#!/usr/bin/env bash
# Builds and deploys the beacon and the session hub to Stellar testnet and
# writes deployments/testnet.json. Needs a funded identity (default
# lathra-deployer: `stellar keys generate lathra-deployer --network testnet --fund`).
set -euo pipefail
source "$(dirname "$0")/lib/tx.sh"
SRC="${LATHRA_DEPLOYER:-lathra-deployer}"
NET=testnet
W="$ROOT/target/contracts/wasm32v1-none/release"

(cd "$ROOT/contracts" && stellar contract build >/dev/null 2>&1)
ADMIN="$(stellar keys address "$SRC" 2>/dev/null)"

run_tx "upload beacon wasm" contract upload --wasm "$W/lathra_beacon.wasm" --source "$SRC" --network $NET
BEACON_WASM="$TX_RESULT"; BEACON_UPLOAD_TX="$TX_HASH"
run_tx "upload session-hub wasm" contract upload --wasm "$W/lathra_session_hub.wasm" --source "$SRC" --network $NET
HUB_WASM="$TX_RESULT"; HUB_UPLOAD_TX="$TX_HASH"
run_tx "deploy beacon" contract deploy --wasm-hash "$BEACON_WASM" --source "$SRC" --network $NET --alias lathra-beacon
BEACON="$TX_RESULT"; BEACON_TX="$TX_HASH"
run_tx "deploy session hub" contract deploy --wasm-hash "$HUB_WASM" --source "$SRC" --network $NET --alias lathra-hub \
  -- --admin "$ADMIN" --beacon "$BEACON"
HUB="$TX_RESULT"; HUB_TX="$TX_HASH"
NATIVE="$(stellar contract id asset --asset native --network $NET 2>/dev/null)"

node -e '
const [beacon,hub,admin,bw,hw,but,hut,bt,ht,native]=process.argv.slice(1);
const out={network:"testnet",rpc:"https://soroban-testnet.stellar.org",passphrase:"Test SDF Network ; September 2015",
  deployedAt:new Date().toISOString(),admin,nativeToken:native,
  beacon:{contract:beacon,wasmHash:bw,uploadTx:but,deployTx:bt},
  sessionHub:{contract:hub,wasmHash:hw,uploadTx:hut,deployTx:ht}};
require("fs").writeFileSync(process.argv[12],JSON.stringify(out,null,2)+"\n");' \
  "$BEACON" "$HUB" "$ADMIN" "$BEACON_WASM" "$HUB_WASM" "$BEACON_UPLOAD_TX" "$HUB_UPLOAD_TX" "$BEACON_TX" "$HUB_TX" "$NATIVE" \
  _ "$ROOT/deployments/testnet.json"
echo "beacon $BEACON"
echo "hub    $HUB"
