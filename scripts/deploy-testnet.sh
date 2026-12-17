#!/usr/bin/env bash
# Builds and deploys the beacon and the session hub to Stellar testnet and
# writes deployments/testnet.json. Needs a funded identity (default
# lathra-deployer: `stellar keys generate lathra-deployer --network testnet --fund`).
#
#   scripts/deploy-testnet.sh            beacon + session hub
#   scripts/deploy-testnet.sh --hub-only new session hub on the recorded beacon;
#                                        the previous hub stays in testnet.json
#                                        under sessionHubHistory.
set -euo pipefail
source "$(dirname "$0")/lib/tx.sh"
SRC="${LATHRA_DEPLOYER:-lathra-deployer}"
NET=testnet
W="$ROOT/target/contracts/wasm32v1-none/release"

(cd "$ROOT/contracts" && stellar contract build >/dev/null 2>&1)
ADMIN="$(stellar keys address "$SRC" 2>/dev/null)"

if [ "${1:-}" = "--hub-only" ]; then
  HUB_ONLY=1
  read -r BEACON BEACON_WASM BEACON_UPLOAD_TX BEACON_TX < <(node -e '
    const d=require(process.argv[1]);const b=d.beacon;console.log([b.contract,b.wasmHash,b.uploadTx,b.deployTx].join(" "))' \
    "$ROOT/deployments/testnet.json")
else
  HUB_ONLY=0
  run_tx "upload beacon wasm" contract upload --wasm "$W/lathra_beacon.wasm" --source "$SRC" --network $NET
  BEACON_WASM="$TX_RESULT"; BEACON_UPLOAD_TX="$TX_HASH"
fi
run_tx "upload session-hub wasm" contract upload --wasm "$W/lathra_session_hub.wasm" --source "$SRC" --network $NET
HUB_WASM="$TX_RESULT"; HUB_UPLOAD_TX="$TX_HASH"
if [ "$HUB_ONLY" = 0 ]; then
  run_tx "deploy beacon" contract deploy --wasm-hash "$BEACON_WASM" --source "$SRC" --network $NET --alias lathra-beacon
  BEACON="$TX_RESULT"; BEACON_TX="$TX_HASH"
fi
run_tx "deploy session hub" contract deploy --wasm-hash "$HUB_WASM" --source "$SRC" --network $NET --alias lathra-hub \
  -- --admin "$ADMIN" --beacon "$BEACON"
HUB="$TX_RESULT"; HUB_TX="$TX_HASH"
NATIVE="$(stellar contract id asset --asset native --network $NET 2>/dev/null)"

node -e '
const [beacon,hub,admin,bw,hw,but,hut,bt,ht,native,hubOnly]=process.argv.slice(1);
const fs=require("fs"),f=process.argv[13];
const prev=hubOnly==="1"&&fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):null;
const out={network:"testnet",rpc:"https://soroban-testnet.stellar.org",passphrase:"Test SDF Network ; September 2015",
  deployedAt:new Date().toISOString(),admin,nativeToken:native,
  beacon:{contract:beacon,wasmHash:bw,uploadTx:but,deployTx:bt},
  sessionHub:{contract:hub,wasmHash:hw,uploadTx:hut,deployTx:ht}};
if(prev){out.beaconDeployedAt=prev.beaconDeployedAt||prev.deployedAt;
  out.sessionHubHistory=[...(prev.sessionHubHistory||[]),{...prev.sessionHub,deployedAt:prev.deployedAt,
  retiredBy:hub}];}
fs.writeFileSync(f,JSON.stringify(out,null,2)+"\n");' \
  "$BEACON" "$HUB" "$ADMIN" "$BEACON_WASM" "$HUB_WASM" "$BEACON_UPLOAD_TX" "$HUB_UPLOAD_TX" "$BEACON_TX" "$HUB_TX" "$NATIVE" "$HUB_ONLY" \
  _ "$ROOT/deployments/testnet.json"
echo "beacon $BEACON"
echo "hub    $HUB"
