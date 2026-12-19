# Testing

All counts below come from runs on Dec 17 2026 on an Apple M4 (10 cores, 16 GB). Nothing that touches a chain uses a mock client or a stub RPC: the testnet suites send real transactions to Stellar testnet, and the unit suites use real Intel-signed TDX quotes, real drand rounds and the real Reflector feed.

## Dec 19 re-run from a clean clone

`pnpm test` 28/28 and `pnpm test:testnet` 13/13 (now one file after another, 385 s) pass from a fresh clone; `pnpm test:contracts` 46/46 passed on the same contract sources in the repo. The crate suites were not re-run: this machine's memory watchdog stops the ~1.4 GB `tfhe` compile. Fixes and the route sweep: [JUDGE-FRESH-CLONE.md](JUDGE-FRESH-CLONE.md).

## Counts

| Suite | Command | Tests | Result |
|---|---|---:|---|
| SessionHub contract | `cd contracts && cargo test --release -p lathra-session-hub` | 34 | pass |
| Beacon contract | `cd contracts && cargo test --release -p lathra-beacon` | 12 | pass |
| WASM cost probes (manual) | `cd contracts && stellar contract build && cargo test --release --test costs -- --ignored --nocapture` | 2 | pass |
| Sequencer (digests, drand, TDX gate, keys, orders, perps engine, FHE, HTTP gate) | `cd crates && cargo test --release -p lathra-sequencer` | 26 | pass (209 s wall, 1.23 GB peak RSS) |
| Off-chain verifier (dcap-qvl) | `cd crates && cargo test --release -p lathra-verifier` | 7 | pass |
| SDK unit | `pnpm --filter @lathra/sdk test` | 28 | pass |
| SDK on Stellar testnet | `pnpm --filter @lathra/sdk test:testnet` | 13 | pass (4 files, 124 s in parallel on Dec 17; one after another since Dec 19, 385 s) |
| **Total** | | **122** | **all pass** |

### What the important ones prove

SessionHub (34):
- A real Intel-signed TDX v4 quote and real v5 quotes (TDX 1.5 and 1.5ex) pass the on-chain DCAP checks. Tampering with the TD report, the quote signature, the attestation key, the QE report, the PCK certificate, the root, or the validity dates is rejected. Low-S normalisation is exact.
- Registration refuses a measurement that is not allowlisted, a quote that does not bind the ed25519 key, and **a quote that does not bind the ML-DSA-65 key** (`register_rejects_a_pq_key_the_quote_does_not_bind`, with Intel's sample allowlisted so the check is reached).
- **Post-quantum tests:**
  - settle without the PQ half fails with `PqSignatureMissing`;
  - a PQ signature by the wrong key, over the wrong digest, or with the wrong context fails;
  - checkpoints need both halves too;
  - `check_hybrid_signature` agrees with settle.
- **Oracle tests:**
  - settle checks the signed mark against a SEP-40 feed (`OraclePriceMismatch` for a wrong price or timestamp);
  - a session without an oracle refuses any price;
  - a liquidation checkpoint publishes the oracle price it used.
- Settle, refund, nonce, deadline, replay across sessions, payouts that do not sum, revoked and expired enclaves, and admin-only allowlisting are all tested.

Sequencer (26):
- `perps.rs` (9): the matching engine.
  - Market orders clear at the oracle mark; limits clear at one uniform price nearest the mark.
  - The oversubscribed side is rationed in drand order.
  - Payouts are zero-sum and clamp a negative account.
  - Three tests run on real tfhe-rs ciphertexts:
    - encrypted accounts follow fills and pay PnL;
    - margin rejects an over-leveraged order by one decrypted bit;
    - a crash liquidates the long and deleverages the short.
- `keys_orders.rs` (5):
  - the ML-DSA-65 key equals `@noble/post-quantum`'s for the same seed;
  - hybrid signatures verify with both keys;
  - report_data binds all three keys;
  - a sealed order opens only for its own market and trader;
  - a sealed order from the SDK opens byte for byte in Rust.
- `digest_drand_tee.rs` (10):
  - settle and checkpoint digests and the binding match the SDK vectors;
  - real quicknet rounds verify;
  - no dstack socket means Setup required;
  - the dstack simulator is refused.
- `server_gate.rs` (2): without a TDX quote, `/status` explains Setup required and every market and attestation route answers 503.

SDK on testnet (13), every transaction recorded in `deployments/testnet-runs.jsonl`:
- beacon:
  - live quicknet rounds are submitted and verified on chain by pairing;
  - commit to a future round, then reveal.
- hub:
  - Intel's sample quote is verified on chain (labelled SAMPLE: not our enclave);
  - the report_data check is reached with the sample measurement allowlisted briefly, then removed;
  - open, deposit, beacon round, and refund after the timeout.
- PQ and oracle:
  - **ML-DSA-65 + ed25519 verified in a real transaction**;
  - **`verify_mark` matched Reflector on chain**.
- Perps margin: two traders buy testnet USDC on the DEX, open a Reflector-oracle session, deposit 5 USDC each and are refunded after the timeout.

## On-chain costs

The WASM probe uses the deployed v2 SessionHub WASM: 42,295 bytes, sha256 `2bb779ecde2df02cf352ac2ea23bcad1d7e7ad3d98eb7f029488872ea5cd4c63`.

| Call | Instructions | Memory | Where measured |
|---|---:|---:|---|
| `verify_quote`, TDX v4 sample (5,006 bytes) | 19,275,783 | 1,299,711 B | WASM probe |
| `verify_quote`, TDX v5 1.5 | 19,277,433 | 1,299,782 B | WASM probe |
| `verify_quote`, TDX v5 1.5ex (5,247 bytes) | 19,312,348 | 1,300,260 B | WASM probe |
| `register_enclave`, rejected at the allowlist | 19,075,855 – 19,112,420 | | WASM probe |
| `verify_quote`, v4 sample, v1 hub | 20,412,952 declared (5.1% of 400M), fee 5,380,333 stroops | | testnet tx `7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7` |
| `check_hybrid_signature` (ed25519 + ML-DSA-65, whole call) | 3,848,844 | 1,311,757 B | WASM probe |
| same, rejected for a missing PQ signature | 548,970 | | WASM probe |
| `check_hybrid_signature` | 4,274,648 declared, fee 14,623 stroops | | testnet tx `8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf` |
| `verify_mark` (cross-contract read of Reflector) | 1,585,576 declared, fee 2,517 stroops | | testnet tx `3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90` |

## FHE timings (EXPERIMENTAL rail)

The command is `cargo run --release -p lathra-sequencer --bin fhe-bench --manifest-path crates/Cargo.toml`. It ran on an Apple M4 with 10 threads, using tfhe-rs 1.8.2 `FheInt64` with default parameters.

| Operation | Time |
|---|---:|
| keygen (client + server key) | 979 ms |
| open an account (encrypt 3 × FheInt64) | 6.7 ms |
| apply a fill (2 scalar adds) | 1,598 ms |
| apply funding (scalar mul + sub) | 2,399 ms |
| equity at mark (scalar mul, add, sub) | 3,534 ms |
| margin check for an order (add, abs, 3 scalar mul, ge) | 10,139 ms |
| liquidation check (abs, 3 scalar mul, lt) | 9,048 ms |
| decrypt a trader's own account (3 × FheInt64) | 0.07 ms |
| one 2-trader batch end to end (2 margin checks, 4 fills, 2 funding, 2 liquidation checks, digests) | 54,405 ms |
| ciphertext size, FheInt64 (bincode) | 526,872 bytes |
| ciphertext size, FheBool | 16,480 bytes |
| one account (3 × FheInt64) | 1,580,616 bytes |

A 2-trader batch takes 54 s, which is why `LATHRA_BATCH_SECS` defaults to 60. A TDX VM with fewer cores will be slower. This rail is defence in depth, not a performance claim (see [SECURITY.md](docs/SECURITY.md)).

## Not tested, because it cannot run yet

- **Registering our own enclave and settling a market with its hybrid signature.** BLOCKED until the sequencer runs on Phala Cloud TDX (see the README). No test fakes it, and there is no dev mode.
- **A two-browser trading session against a live sequencer.** Same blocker. The engine is tested in `perps.rs`, and the web terminal shows Setup required.
