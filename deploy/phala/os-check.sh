#!/usr/bin/env bash
# Runs dstack's own verifier on a machine's evidence (the sequencer's /attestation/dstack):
# Intel's signature, the boot record, and the operating system's measurements, recomputed.
#   deploy/phala/os-check.sh <folder made by dstack.sh> <evidence.json> <report data the sequencer shows>
# The report data holds the sequencer's keys, so a match means: these keys, on this checked machine.
set -euo pipefail
OUT="$("$1/dstack-verifier" --config "$1/dstack-verifier.toml" --verify "$2" | tail -n 1)" || true
jq -e . >/dev/null <<<"$OUT" || { echo "dstack's verifier gave no result: $OUT" >&2; exit 1; }
jq -r '"valid: \(.is_valid)", "Intel signed it: \(.details.quote_verified)", "boot record: \(.details.event_log_verified)",
  "operating system: \(.details.os_image_hash_verified)", "system version: \(.details.os_image_version // "not stated")",
  "hardware: \(.details.tcb_status // "not stated")", "reason: \(.reason // "none")"' <<<"$OUT"
jq -e '.is_valid and .details.quote_verified and .details.event_log_verified and .details.os_image_hash_verified' >/dev/null <<<"$OUT" ||
  { echo "NOT ACCEPTED" >&2; exit 1; }
jq -e '.details.os_image_is_dev != true' >/dev/null <<<"$OUT" ||
  { echo "NOT ACCEPTED: a development system, whose operator can log in" >&2; exit 1; }
jq -e --arg rd "${3#0x}" '(.details.report_data | ltrimstr("0x")) == $rd' >/dev/null <<<"$OUT" ||
  { echo "NOT ACCEPTED: this evidence is about other keys than the sequencer's" >&2; exit 1; }
echo "ACCEPTED"
