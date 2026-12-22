#!/usr/bin/env bash
# Builds two of dstack's own programs from source, at one fixed commit (v0.6.8):
#   dstack-verifier           recomputes the operating system's measurements for a quote
#   dstack-simulator          the guest agent without a secure machine (rehearsal only)
#   dstack-simulator-expired  the same, but its test certificates ran out on 1 January 2021
# Linux, needs cargo, protoc and clang. Used by .github/workflows/phala.yml.
#   deploy/phala/dstack.sh <output folder>
set -euo pipefail
COMMIT=5c93a28b3ee73f0da5c74686d4d80425afcf78bf
mkdir -p "$1"
OUT="$(cd "$1" && pwd)"
SRC="$(mktemp -d)"
git -C "$SRC" init --quiet
git -C "$SRC" fetch --quiet --depth 1 https://github.com/Dstack-TEE/dstack.git "$COMMIT"
git -C "$SRC" checkout --quiet FETCH_HEAD
# the repository asks for its own toolchain with extra targets; the installed one is enough here
RUSTUP_TOOLCHAIN="$(rustup show active-toolchain | cut -d' ' -f1)"
export RUSTUP_TOOLCHAIN
build() { cargo build --manifest-path "$SRC/dstack/Cargo.toml" --release --locked "$@"; }

build -p dstack-guest-agent-simulator -p dstack-verifier
cp "$SRC/dstack/target/release/dstack-simulator" "$SRC/dstack/target/release/dstack-verifier" "$OUT/"
cp "$SRC/dstack/verifier/dstack-verifier.toml" "$OUT/"
rm -rf "$OUT/simulator" && cp -R "$SRC/sdk/simulator" "$OUT/simulator"

PKI="$SRC/dstack/crates/mock-attestation/src/tdx.rs"
sed -i 's|^const MOCK_PKI_NOT_AFTER: i64 = .*|const MOCK_PKI_NOT_AFTER: i64 = 1_609_459_200;|' "$PKI"
grep -q 'NOT_AFTER: i64 = 1_609_459_200;' "$PKI"
build -p dstack-guest-agent-simulator
cp "$SRC/dstack/target/release/dstack-simulator" "$OUT/dstack-simulator-expired"
echo "$COMMIT" > "$OUT/COMMIT"
rm -rf "$SRC"
