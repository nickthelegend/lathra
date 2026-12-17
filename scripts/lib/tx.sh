# Helpers shared by the testnet scripts. Source it; never prints secrets.
# run_tx <label> <stellar args...>: runs a stellar CLI command that sends a
# transaction, appends {label, tx, result} to deployments/testnet-runs.jsonl
# and leaves the command's last stdout line in $TX_RESULT and the hash in $TX_HASH.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUNS="$ROOT/deployments/testnet-runs.jsonl"
export STELLAR_NO_UPDATE_CHECK=1

run_tx() {
  local label="$1"; shift
  local out
  if ! out="$(stellar "$@" 2>&1)"; then
    echo "FAILED: $label" >&2
    echo "$out" | grep -v -iE "dotenv|\[settings\]|Add it to|^\s*$" >&2
    return 1
  fi
  TX_HASH="$(echo "$out" | sed -n 's/.*Signing transaction: \([0-9a-f]\{64\}\).*/\1/p' | tail -1)"
  TX_RESULT="$(echo "$out" | grep -v -iE "dotenv|\[settings\]|Add it to|^\s*$|^ℹ️|^🌎|^✅|^🔗|^⚠️|^\+|^📅|^\s" | tail -1)"
  node -e 'const [l,h,r,f]=process.argv.slice(1);require("fs").appendFileSync(f,JSON.stringify({at:new Date().toISOString(),label:l,tx:h||null,result:r})+"\n")' \
    "$label" "$TX_HASH" "$TX_RESULT" "$RUNS"
  echo "  $label: tx ${TX_HASH:-<read-only>} -> $TX_RESULT"
}
