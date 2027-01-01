# Architecture: what runs where

Lathra is privacy infrastructure for Stellar: other apps are built on it. Your app calls the SDK. Lathra's engine opens the sealed messages, runs your app's rules and signs or proves the result. Contracts on Stellar hold the stakes, check the result and pay.

Four blocks do the private part, and each has its own page or section:

1. **FHE:** in an encrypted round of private perps the engine calculates on accounts it keeps encrypted ([FHE.md](FHE.md)).
2. **A secure machine:** the engine can run in Intel TDX, and the contract checks Intel's proof of it ([below](#with-and-without-a-secure-machine)). None runs now.
3. **Zero-knowledge:** the auction's contract pays only on a proof of the winner and the price ([ZK.md](ZK.md)).
4. **Random numbers:** our signature and drand's, both checked by the contract ([VRF.md](VRF.md)).

A session is one round of your app: two to six players, one stake each, sealed messages, one payout. These are the parts:

| Part | Where it runs | Code |
|---|---|---|
| **The machine**: opens the messages, runs your app, keeps the encrypted accounts, signs the result | your server, or an Intel TDX virtual machine | `crates/sequencer`, `deploy/phala` |
| **SessionHub** contract: holds the stakes, checks the result, pays | Stellar (Soroban, Protocol 30) | `contracts/session-hub` |
| [Proven auction](ZK.md), [open tender](OPEN-TENDER.md) and [raffle](../examples/raffle) | Stellar (Soroban) | `contracts/proven-auction`, `contracts/open-tender`, `examples/raffle` |
| **Beacon** contract: checks drand's numbers | Stellar (Soroban) | `contracts/beacon` |
| **VRF** contract: random numbers with a proof ([VRF.md](VRF.md)) | Stellar (Soroban) | `contracts/vrf`; the server proves in `crates/sequencer/src/vrf.rs` |

The pieces around them:

- `@lathra/sdk` (`packages/sdk`): the five calls, and TypeScript clients for the contracts and drand.
- The bots and the gate (`apps/house`): labelled bots, so one person can finish a session alone. The gate stands in front of the machine on `pnpm start` and on the public server: it asks for a player's signature where something is theirs, and has the public server's limits.
- `lathra-verifier` (`crates/verifier`): off-chain attestation checks with dcap-qvl.
- The beacon relayer (`scripts/beacon-relayer.ts`) and the web app (`apps/web`).

## An app is three functions

`crates/app/src/lib.rs`:

| | Gets | Answers |
|---|---|---|
| `open` | the opener's params, how many players, the stake | your app, or why not. Before any money moves |
| `on_message` | who sent it, and the opened message | what each player may see now, or why it is refused |
| `finish` | 32 random bytes | what each player gets, and what to say at the end |

For signed sessions, the shared logic lives in `session.rs`: seats, stakes, sealed messages, the clock, who gets told what, fair randomness, the log, the two signatures. A result that does not add up to the pot is never signed. An app that lives by a price or by the clock has more to hook into (`every`, `on_tick` in `crates/sequencer/src/app.rs`): private perps use it, compiled into the server.

**You hand your app to a running server as one wasm file** ([BUILD.md](BUILD.md)). `crates/sequencer/src/hosted.rs` runs it in [wasmi](https://github.com/wasmi-labs/wasmi), an interpreter in plain Rust:

- **It can't reach anything.** A file that imports anything is refused, so there is no function by which an app could touch a clock, a network, a disk or another session. It gets the questions in the table and answers them, and nothing else leaves it. A test hands in files with an import and sees each refused.
- **It can only hurt itself.** Its size, memory, steps and answers have an end ([the numbers](SDK.md#limits)). When it traps, runs over or answers nonsense, its session fails, nothing is signed, and the contract gives the stakes back after the timeout. What a panic says stays inside: a player's secret could be in it.
- **Its address is its code:** `name@sha256(file)`. There is no list of names to own and nothing to change behind an address. A server that no longer has the file asks for it again, and the address stays the same.
- **The code is part of the session.** The opener puts `sha256("lathra/seed/v2" ‖ sha256(secret) ‖ code)` on Stellar in place of `sha256(secret)`, and the signed log begins with `sha256("lathra/log/v2" ‖ session ‖ code)`. The SDK checks the first before a stake moves and both before it settles. The server's own apps are part of the server: they have no code of their own there, and keep `v1`.

SessionHub knows nothing about app rules. It takes payouts that add up, one mark (a price, or none) and the session's drand number. A new app needs no new contract.

## A session, step by step

This is the signed SessionHub path. The [default auction](ZK.md) uses commitments and a proof instead.

1. **Seats.** The opener asks the machine for a session: app, params, players, stake, token. The machine makes a secret for it. A free seat is taken with the player's signature. The session's id is the first 8 bytes of `sha256("lathra/session-id/v3" ‖ creator ‖ salt)`: both sides know it before anything is sent, and the contract rejects an id already in use.
2. **Open on Stellar.** The machine names a drand round about 39 seconds ahead. The opener's wallet calls `open_session` with the players, the stake, the machine's key, that round, the hash of the secret (and of the app's code, if somebody handed it in), a timeout and, for an app with a price, the oracle. The contract refuses a round that is not at least 2 rounds (6 s) in the future.
3. **Deposit.** Each player's wallet moves the stake into the contract.
4. **Messages.** Sealed in the browser: X25519 with a key made for this one message, HKDF-SHA256, ChaCha20-Poly1305, padded to a multiple of 256 bytes, bound to the session and the player. The socket opens for a player's own Stellar key only (ed25519 over `lathra-ws-auth:<session>:<nonce>:<key>`, raw or SEP-53). `<key>` is a throwaway one, and with it everything on the line is sealed once more, both ways, in pieces of 4,096 bytes. The app answers, and each player is told only what the app names for them. The hash of each sealed message goes into the log. The same message twice counts once.
5. **The end:** when the app is over, when everybody has said they are done, or when the time is up. The machine waits for the session's drand number, checks it with BLS12-381, and gives the app `sha256(secret ‖ drand)`. The app answers with the payouts.
6. **Sign.** The machine signs one digest with ed25519 **and** ML-DSA-65 (context `lathra/v2`). It covers the network, the contract, the session id, nonce and deadline, the state root (the log, hashed into one), the mark, the drand number and the payouts.
7. **Settle.** The SDK checks the result first: the sum, both signatures, the secret against its hash on Stellar, that the randomness was made from it, that every message of yours is in the log. Then any player sends `settle`. The contract checks:
   - the key is registered, not revoked and not expired;
   - the session is funded and not timed out, the nonce and the deadline;
   - the payouts are exactly the pot;
   - the session's drand round, verified on the beacon contract;
   - **the ed25519 signature and the ML-DSA-65 signature** (`ml_dsa_65_verify`, CAP-87, Protocol 30); without the second it is `PqSignatureMissing`;
   - **the mark price**, if the session has an oracle: it calls `price(asset, timestamp)` itself and wants the exact price that was signed (`OraclePriceMismatch` otherwise).

   Then it pays every player in the same transaction.
8. **Refund.** If nothing settles before the timeout, anyone can call `refund`, and every stake goes back to its player.

Luck: nobody can choose it. The secret is fixed before the opening, and the drand number does not exist until after it. The players learn the secret with the result. The contract doesn't check that the winner follows from it, so a server without attestation could still sign another one. The machine can work the luck out as soon as drand publishes its number, usually while messages still come in ([what that means](SECURITY.md#the-machine)).

## With and without a secure machine

| | Attested | Practice |
|---|---|---|
| Contract | `sessionHub` | `practiceHub`: the same source, built with the `practice` feature |
| How a signing key gets in | `register_enclave`: a TDX quote the contract verifies | `register_practice_key`: the key signs for itself, valid one day |
| Who can read messages | by Intel's design, nobody outside the machine | whoever runs it |
| Runs today | no. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. [Its transactions](PROOF.md#the-secure-machine-december-25) | yes: `pnpm start`, and the public server |

Everything after the registration is the same code in both. A practice key means nothing to the attested contract.

**How a secure machine gets its key in**, once per start:
   - It boots in a TDX virtual machine and generates three keys in memory:
     - an ed25519 signing key;
     - an ML-DSA-65 (FIPS 204) signing key;
     - an X25519 key that messages are sealed to.
   - It asks the dstack guest agent for a quote with
     - `report_data[0..32] = sha256("lathra/enclave/v2" ‖ ed25519 ‖ sha256(ML-DSA-65 public key))`;
     - `report_data[32..64] = sha256("lathra/orders/v1" ‖ X25519 key)`.
   - It runs the hub's verifier on the quote by simulation and refuses to serve if the quote fails.
   - Anyone then calls `register_enclave(quote, ed25519 key, ML-DSA-65 key)`. The contract checks the quote and that its first half binds **both** signing keys, then stores the ML-DSA key. The SDK checks the second half, so a player seals to the key that is in the quote.

## The secure machine beside the public server

The page and the SDK know one address, the public server's. While a secure machine runs, that server's `/status` names a second path, `/machine`, and passes on what goes there. Every player's program checks the machine itself before it seals anything ([what it checks](SECURITY.md#the-line-to-a-secure-machine)). If the check fails or nobody answers, it stays on the public server. Nobody has to switch anything.

- `apps/house/src/machine.ts` looks at the machine every few seconds, and registers its new keys when it has started anew.
- The machine takes sealed lines only, and starts anew before the hub forgets its key, after 6 days, at a moment without stakes.
- An app that somebody hands in goes to the public server. When it is opened at the machine and the machine doesn't have it, the server hands it over. The machine keeps such apps in memory only, so it gets them the same way after every new start.
- A session stays where it was opened. If its machine is gone, every stake comes back when its time is over.

## The attested build

The same program without the unattested mode: it takes sessions only behind a quote that the hub accepts, and sealed lines only. Its image keeps the accounts of private perps encrypted in memory (tfhe-rs, `src/accounts.rs`) and calculates on them. The key is in the same machine, so this adds no privacy there, and it makes a match slow: 344 and 450 s on the machine's one core on December 25. The other apps' numbers are plain.

## Private perps, the app with a price

XLM-PERP, margined in testnet USDC, marked to the Reflector XLM/USD feed. The rules are in `src/perps.rs`, the app around them in `src/apps/perps.rs`. The trading page speaks to it through `/markets`, the routes from before the engine.

- An order: long or short, market or limit, size in XLM, leverage 1 to 10x. The trading page seals it the older way, with `lathra/order/v1:<market>:<trader>` as associated data.
- Every batch (6 s) the engine:
  - reads the mark from Reflector (`lastprice`);
  - checks each order's initial margin against the trader's account;
  - clears every crossing order at **one uniform price** (frequent batch auction: the price that maximises volume, ties to the one nearest the mark);
  - rations the oversubscribed side: market orders first, then better limits, then `sha256("lathra/perps/priority/v1" ‖ drand randomness ‖ order id)` with the latest drand round published before the batch, so nobody (the sequencer included) picks who fills first;
  - pays funding: `clamp((batch price − mark) / 8, ±mark/2000)` per XLM, longs to shorts when positive;
  - runs liquidation checks against the oracle mark (maintenance margin 5% of notional); a liquidated position closes at the mark against the opposite side, in beacon order (auto-deleveraging).
- Each trader gets their own fills, rejections, liquidations and account over their own socket.
- Public per batch: the oracle price and timestamp used, the drand round, whether and where it cleared, the funding rate, which traders were liquidated, and the state root. Each batch also yields a **checkpoint** signed with both keys (state root + oracle mark) that anyone can post to the hub; a liquidation is published that way with the oracle round it used.
- The payouts are each trader's equity at the mark when the round ends.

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
