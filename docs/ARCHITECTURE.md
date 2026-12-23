# Architecture: what runs where

Lathra has three parts:

| Part | Where it runs | Code |
|---|---|---|
| **SessionHub** contract | Stellar (Soroban, Protocol 30) | `contracts/session-hub` |
| **Beacon** contract | Stellar (Soroban) | `contracts/beacon` |
| **Sequencer** | an Intel TDX confidential VM on Phala Cloud (dstack), or your own computer as the unattested practice venue | `crates/sequencer`, `deploy/phala` |

The pieces around them:

- `lathra-verifier` (`crates/verifier`): off-chain attestation checks with dcap-qvl.
- `@lathra/sdk` (`packages/sdk`): TypeScript clients for the contracts, the sequencer and drand.
- The beacon relayer (`scripts/beacon-relayer.ts`).
- The web app (`apps/web`).
- The house (`apps/house`): a labelled bot that trades on the practice venue, so one person can finish a round. The gate next to it (`gate.ts`) stands in front of the practice sequencer: it asks for a trader's signature where something is theirs alone, and has the limits of the public server.

## Two venues, two contracts

| | Attested | Practice |
|---|---|---|
| Contract | `sessionHub` | `practiceHub`: the same source, built with the `practice` feature |
| How a signing key gets in | `register_enclave`: a TDX quote the contract verifies | `register_practice_key`: the key signs for itself, valid one day |
| Sequencer | TDX image, FHE accounts, 60 s batches | `--unattested-dev`, plain accounts, 6 s batches |
| Who can read orders | nobody outside the enclave | whoever runs the sequencer |
| Runs today | no: it ran on a rented TDX machine on December 23 | yes: `pnpm start` |

Everything after registration is the same code in both: deposits, sealed orders, matching, hybrid signatures, the oracle check, settle and refund. A practice key means nothing to the attested contract.

## A private XLM-PERP market, step by step

The showcase is a private perpetuals market: XLM-PERP, margined in testnet USDC, marked to the Reflector XLM/USD feed.

1. **Attest (once per enclave boot).**
   - The sequencer boots in a TDX CVM and generates three keys in memory:
     - an ed25519 signing key;
     - an ML-DSA-65 (FIPS 204) signing key;
     - an X25519 order key that traders encrypt orders to.
   - It asks the dstack guest agent for a quote with
     - `report_data[0..32] = sha256("lathra/enclave/v2" ‖ ed25519 ‖ sha256(ML-DSA-65 public key))`;
     - `report_data[32..64] = sha256("lathra/orders/v1" ‖ X25519 order key)`.
   - It runs the hub's verifier on the quote by simulation and refuses to serve if the quote fails.
   - Anyone then calls `register_enclave(quote, ed25519 key, ML-DSA-65 key)`. The contract checks the quote and that its first half binds **both** signing keys, then stores the ML-DSA key.
2. **Open.**
   - The sequencer creates a market: a fresh secret seed, and a drand round about 2 minutes ahead.
   - A trader calls `open_session` with the traders, the USDC margin each, the enclave key, that round, `sha256(seed)`, a timeout, and the oracle (`Sep40 { contract: Reflector, asset: "XLM" }`).
   - The session id is the first 8 bytes of `sha256("lathra/session-id/v3" ‖ creator ‖ salt)`. The caller picks the salt, so the id is known before the transaction is sent and two people opening at once never compete for one.
   - The contract rejects a round that is not at least 2 rounds (6 s) in the future, measured by ledger time.
3. **Deposit.** Each trader calls `deposit`; the margin moves into the hub through the USDC SAC.
4. **Trade (off chain, in the enclave).**
   - Orders (long or short, market or limit, size in XLM, leverage 1–10x) are sealed in the browser: X25519 with an ephemeral key, HKDF-SHA256, ChaCha20-Poly1305, with `lathra/order/v1:<market>:<trader>` as associated data. The network and the host see only `{eph, nonce, ct}`. The client takes the order key from the sequencer and can check it against report_data in the quote.
   - Traders authenticate the WebSocket with an ed25519 signature of `lathra-ws-auth:<market>:<nonce>` by their Stellar key (raw or SEP-53).
   - Every batch (60 s by default) the engine:
     - reads the mark from Reflector (`lastprice`);
     - checks each order's initial margin against the trader's **encrypted** account;
     - clears every crossing order at **one uniform price** (frequent batch auction: the price that maximises volume, ties to the one nearest the mark);
     - rations the oversubscribed side: market orders first, then better limits, then `sha256("lathra/perps/priority/v1" ‖ drand randomness ‖ order id)` with the latest drand round published before the batch, so nobody (the sequencer included) picks who fills first;
     - pays funding: `clamp((batch price − mark) / 8, ±mark/2000)` per XLM, longs to shorts when positive;
     - runs liquidation checks against the oracle mark (maintenance margin 5% of notional); a liquidated position closes at the mark against the opposite side, in beacon order (auto-deleveraging).
   - Each trader gets their own fills, rejections, liquidations and decrypted account over their own socket.
   - Public per batch: the oracle price and timestamp used, the drand round, whether and where it cleared, the funding rate, which traders were liquidated, and the state root. Each batch also yields a **checkpoint** signed with both keys (state root + oracle mark) that anyone can post to the hub; a liquidation is published that way with the oracle round it used.
5. **Settle.**
   - When the trading window closes (5 minutes before the timeout), or as soon as every trader has asked to settle, the enclave signs `settle_digest` with ed25519 **and** ML-DSA-65 (context `lathra/v2`). The digest covers:
     - the network id and the hub contract id;
     - the session id, nonce and deadline;
     - the state root;
     - the oracle mark (price and timestamp);
     - the drand randomness;
     - the payouts (each trader's equity at the mark, in USDC stroops).
   - Any trader submits `settle`. The contract checks:
     - the enclave is registered, not revoked and not expired (7-day TTL);
     - the session is funded and not timed out;
     - the nonce and the deadline;
     - the payouts sum to the pot;
     - the session's drand round is verified on the beacon contract;
     - **the ed25519 signature and the ML-DSA-65 signature** (`ml_dsa_65_verify`, CAP-87, Protocol 30); a missing PQ signature is `PqSignatureMissing`;
     - **the mark price**: it calls the oracle's `price(asset, timestamp)` and requires the exact price the enclave signed (`OraclePriceMismatch` otherwise).
   - Then it pays every trader in the same transaction.
6. **Refund.** If nothing settles before the timeout, anyone can call `refund`, and every deposit goes back to its trader.

Zero-sum by construction: every fill has an equal and opposite fill at the same price, funding nets to zero across positions, and liquidations close against opposite positions. Negative equity is clamped to 0 and the shortfall is taken pro rata from the gains, so the payouts always sum to exactly the pot.

Units: size in whole XLM; prices in micro-USD per XLM (Reflector's 14-decimal price / 10^8); money in micro-USD inside the engine, 1 micro-USD = 10 USDC stroops on chain.

## The attestation check: what runs on chain, what runs off chain

| Check | Where | Notes |
|---|---|---|
| Quote structure (v4 and v5; TDX 1.0 / 1.5 / 1.5ex bodies), Intel vendor id, TEE type | **on chain** | `dcap.rs`, allocation-free parser |
| Quote signature (ECDSA P-256 by the attestation key, low-S normalised) | **on chain** | `secp256r1_verify` host function |
| QE report binds the attestation key: `report_data == sha256(ak ‖ qe_auth_data) ‖ 0^32` | **on chain** | |
| QE report signature by the PCK leaf certificate | **on chain** | |
| PCK chain: leaf → Platform or Processor CA → **pinned Intel SGX Root CA** (sha256 `44a0196b…74d3` and its public key) | **on chain** | DER parsing, issuer/subject names, CN checks |
| Certificate validity windows against ledger time | **on chain** | |
| QE identity: MRSIGNER, ISVPRODID 2, attributes and miscselect under mask | **on chain** | pinned from Intel's TD QE Identity |
| Debug bit (TD attributes bit 0) | **on chain** | debug TDs are refused at registration |
| MRTD + RTMR0–3 on the admin allowlist | **on chain** | `allow_measurement` |
| ed25519 key **and** ML-DSA-65 key bound in report_data[0..32] | **on chain** | `register_enclave`, `binding_for` |
| X25519 order key bound in report_data[32..64] | **client / `lathra-verifier --attestation`** | the contract never reads orders |
| One registration per quote | **on chain** | `QuoteAlreadyUsed` |
| TCB Info: signature by the TCB Signing cert, TCB level matching (CPU SVNs, PCE SVN, TDX module SVNs) | **off chain** | `lathra-verifier` (dcap-qvl) |
| QE Identity TCB levels | **off chain** | `lathra-verifier` |
| PCK CRL and Root CA CRL | **off chain** | `lathra-verifier` |
| dstack event log replay into RTMR3, compose hash | **off chain** | `lathra-verifier --event-log` |

**Cost of the on-chain part (measured):**
- Locally, with the WASM cost probe in `contracts/session-hub/tests/costs.rs` (deployed v2 WASM, sha256 `2bb779ec…4c63`):
  - TDX v4 sample: **19,275,783** instructions;
  - v5 (TDX 1.5): **19,277,433**;
  - v5 (TDX 1.5 ex): **19,312,348**.
- On testnet, `verify_quote` of the v4 sample (v1 hub) declared **20,412,952** instructions, about 5.1% of the 400M per-transaction limit, with a fee of 5,380,333 stroops.

## Post-quantum signatures (ML-DSA-65)

Protocol 30 added `ml_dsa_65_verify` to Soroban (CAP-87). SessionHub uses it as the second half of a **hybrid** signature: a settlement or checkpoint must carry a valid ed25519 signature **and** a valid ML-DSA-65 signature over the same digest. A forger has to break both.

- The ML-DSA-65 key (1,952 bytes) is bound into the TDX quote with the ed25519 key, so the contract knows both came from the attested enclave.
- Signatures are 3,309 bytes, made with context `lathra/v2` (FIPS 204 domain separation).
- The sequencer signs with RustCrypto `ml-dsa`; the SDK verifies with `@noble/post-quantum`. Tests pin the same key from the same seed in both.
- Cost: `check_hybrid_signature` (ed25519 + ML-DSA-65, whole contract call) is **3,848,844** instructions in the WASM probe, and declared **4,274,648** on testnet in tx `8bcfcb7d…8ecf`. A call missing the PQ signature is refused after 548,970 instructions.

What it protects: a future quantum attacker who can forge ed25519 still cannot settle a session. What it does not: the TDX quote itself is ECDSA P-256 (Intel's choice), so attestation is **not** post-quantum. An attacker who could forge P-256 could register a fake enclave key pair of their own. Post-quantum is about the signatures the contract accepts for settlement, not about Intel's chain.

## Mark price from an oracle (Reflector, SEP-40)

- A session may name a SEP-40 feed. The perps market uses Reflector's testnet XLM/USD feed `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` (14 decimals, one record every 300 s).
- Every checkpoint and settle carries the mark `{price, timestamp}` the enclave used. SessionHub re-reads `price(Other("XLM"), timestamp)` from the feed and requires an exact match.
- `verify_mark(id, mark)` runs that check alone; on testnet it matched Reflector's 11938490594324 at 1797510600 in tx `3eb952d6…ee90`.
- The Chainlink testnet proxy on Stellar was not used: its data id for XLM/USD is not published, and we would not guess it.

The off-chain checks are kept off chain for three reasons:
- the collateral (TCB Info and QE Identity JSON, two CRLs) adds another 4–8 KB per transaction;
- it needs a JSON parser;
- it changes monthly.

With today's Intel collateral, dcap-qvl rates the sample quote **OutOfDate** (advisories INTEL-SA-01192, -01245, -01312, -01313). The on-chain verifier accepts it anyway, because its signatures and chain are valid. That is why the admin allowlist step exists. It is also why an operator must run `lathra-verifier` on a quote before it calls `allow_measurement`.

## Beacon randomness

- `submit(round, signature)` checks `e(-σ, g2) · e(H(m), pk) == 1` with the BLS12-381 host functions, where:
  - `H` is `hash_to_g1` with DST `BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_`;
  - `m = sha256(round as u64 BE)`;
  - `pk` is the pinned quicknet key.
- The signature must also be in the G1 subgroup.
- Randomness is `sha256(compressed signature)`, which equals drand's own `randomness` field.
- `commit(owner, round, tag)` requires a round at least 2 rounds after the ledger's current round.
- `reveal` derives `sha256(randomness ‖ id ‖ tag)` from the verified round.
- The relayer is untrusted: anyone can post rounds, and a bad round is rejected.

This is **beacon randomness, not a VRF**:
- drand rounds are public once published, so safety comes from committing to a future round;
- in a market, the session's own round (named at open, posted on chain before settle) is signed into the settlement, and each batch rations fills with the latest round published before that batch ran, verified by the sequencer with BLS12-381. The sequencer cannot choose the round: it is fixed by the clock.

## The FHE rail (EXPERIMENTAL)

**Nothing that runs today uses it.** It is part of the attested build, which ran on a rented TDX machine on December 23; the practice venue keeps plain numbers. Orders are not under FHE in either build: matching on orders that stay encrypted is **not in this version**.

- The sequencer generates a TFHE key pair (tfhe-rs 1.8.2, default parameters) inside the enclave.
- Each trader's account is three `FheInt64` ciphertexts: position (XLM), cost basis and cash (micro-USD).
- Fills and funding are homomorphic scalar adds and multiplies.
- The margin check (`|position + Δ| · mark ≤ equity · leverage`) and the liquidation check (`equity < |position| · mark / 20`) run on ciphertexts; only the yes/no answer is decrypted.
- A trader's own account is decrypted only for their authenticated socket, and at settle for the payouts.
- The sha256 of every account ciphertext goes into the state root, which the enclave signs at each checkpoint and at settle.
- It is slow: a 2-trader batch takes about 54 s on an Apple M4 and 266 to 290 s on the rented machine's one core (TESTING.md). Batches start 60 s after the one before has ended.
- Timings are in [TESTING.md](../TESTING.md); the threat model is in [SECURITY.md](SECURITY.md).
