# Testing

Nothing that touches a chain uses a mock client or a stub RPC: the testnet suites send real transactions to Stellar testnet, and the unit suites use real Intel-signed TDX quotes, real drand rounds and the real Reflector feed.

## Counts (Dec 22 2026)

| Suite | Command | Tests | Where it ran |
|---|---|---:|---|
| Beacon contract | `cd contracts && cargo test --release -p lathra-beacon` | 13 | CI and an Apple M4 |
| SessionHub, attested build | `cd contracts && cargo test --release -p lathra-session-hub` | 41 | CI and M4 |
| SessionHub, practice build | `cd contracts && cargo test --release -p lathra-session-hub --features practice` | 5 | CI and M4 |
| Sequencer, practice build (plain accounts) | `cd crates && cargo test -p lathra-sequencer --no-default-features --features practice` | 32 | CI and M4 |
| Off-chain verifier (dcap-qvl) | `cd crates && cargo test -p lathra-verifier` | 7 | CI |
| SDK unit | `pnpm --filter @lathra/sdk test` | 32 | CI and M4 |
| House quotes | `pnpm --filter @lathra/house test` | 5 | CI and M4 |
| SDK on Stellar testnet | `pnpm test:testnet`, with `pnpm start` running | 17 | M4, 499 s, one file after another |
| **Total** | | **152** | **all pass** |

Two more suites are started by hand in GitHub Actions ("Run workflow"):
- **FHE build**: the attested sequencer as it ships, with tfhe-rs accounts. 27 tests passed on Dec 22, three of them on real FHE ciphertexts (270 s). They repeat the engine and key tests above, so they are not added to the total.
- **Container**: builds `docker compose` on a clean Linux machine, waits for "Lathra is running" and plays one real round on testnet against it. Passed on Dec 22; the round itself took 66 s.

`cd contracts && stellar contract build && cargo test --release --test costs -- --ignored --nocapture` runs 2 more tests that only print costs.

### What the important ones prove

SessionHub (41 + 5):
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
- **Session ids:** the caller's salt fixes the id before sending, the same salt cannot be used twice, another creator cannot take the id, and opening a session never changes the size of shared storage (that is what lets several opens land in one ledger).
- **Practice build:** it says it is the practice venue, a practice key needs both halves of the pair, cannot be re-pointed at another key and expires after a day, and a practice session settles through the same checks as an attested one.
- Settle, refund, nonce, deadline, replay across sessions, payouts that do not sum, revoked and expired enclaves, and admin-only allowlisting are all tested.

Sequencer (32 in the practice build):
- `perps.rs` (9): the matching engine.
  - Market orders clear at the oracle mark; limits clear at one uniform price nearest the mark.
  - The oversubscribed side is rationed in drand order.
  - Payouts are zero-sum and clamp a negative account.
  - In the FHE build, three tests run on real tfhe-rs ciphertexts:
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
- `practice.rs`: every status says the venue is unattested, there is no attestation to show, its registration is signed by its own key for the practice hub, the operator can read orders, and it will not start against the attested hub.
- `server_gate.rs`: without a TDX quote, `/status` explains Setup required and every market and attestation route answers 503.

SDK on testnet (17), every transaction recorded in `deployments/testnet-runs.jsonl`:
- beacon:
  - live quicknet rounds are submitted and verified on chain by pairing;
  - commit to a future round, then reveal.
- hub:
  - Intel's sample quote is verified on chain (labelled SAMPLE: not our enclave);
  - the report_data check is reached with the sample measurement allowlisted briefly, then removed;
  - open, deposit, beacon round, and refund after the timeout.
  - four sessions opened at the same moment all succeed;
  - **the attested hub refuses a valid settlement signed by a key without attestation** (`UnknownEnclave`) and a genuine quote of another program (`MeasurementNotAllowed`): both are real failed transactions.
- practice venue: a whole round against the house, from open to settle, on the practice hub.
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

## From a fresh clone

Dec 22, on an Apple M4 limited to one compile job, with nothing cached in the clone: `pnpm install` 3 s (packages already in pnpm's store), `pnpm start` ready after 173 s, then a full round in the browser. Ctrl-C stopped everything and freed both ports.

## Played in a real browser

Dec 22, scripted headless Chrome against `pnpm start`, new wallets each time, 0 console errors:
- one person against the house: about 70 s from the first click to paid, at 1440 and at 390 px;
- two separate browsers (1440 and 390 px) against each other: invited by link, matched with each other, settled in session 5060408499205126515 (README, proof table).

## Not tested, because it cannot run yet

- **Registering our own enclave and settling a market with its signature on the attested hub.** Blocked until the sequencer runs on Phala Cloud TDX (see the README). No test fakes it. The practice venue runs the same matching and settlement code, on a separate contract, without attestation.
