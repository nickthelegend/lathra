# Architecture: what runs where

Lathra has three parts:

| Part | Where it runs | Code |
|---|---|---|
| **SessionHub** contract | Stellar (Soroban, Protocol 30) | `contracts/session-hub` |
| **Beacon** contract | Stellar (Soroban) | `contracts/beacon` |
| **Sequencer** | an Intel TDX confidential VM on Phala Cloud (dstack) | `crates/sequencer`, `deploy/phala` |

The pieces around them:

- `lathra-verifier` (`crates/verifier`): off-chain attestation checks with dcap-qvl.
- `@lathra/sdk` (`packages/sdk`): TypeScript clients for the contracts, the sequencer and drand.
- The beacon relayer (`scripts/beacon-relayer.ts`).
- The web app (`apps/web`).

## A session, step by step

1. **Attest (once per enclave boot).**
   - The sequencer boots in a TDX CVM and generates an ed25519 session key.
   - It asks the dstack guest agent for a quote with `report_data = sha256("lathra/enclave/v1" ‖ key) ‖ 0^32`.
   - It runs the hub's verifier on the quote by simulation and refuses to serve if the quote fails.
   - Anyone then calls `register_enclave(quote, key)` on SessionHub.
2. **Open.**
   - The sequencer creates a game: a fresh secret seed, and a drand round about 2 minutes ahead.
   - The creator calls `open_session` with the players, the stake, the enclave key, that round, `sha256(seed)` and a timeout.
   - The contract rejects a round that is not at least 2 rounds (6 s) in the future, measured by ledger time.
3. **Deposit.** Each player calls `deposit` and the stake moves into the hub through the token's SAC.
4. **Play (off chain, in the enclave).**
   - When the round is published, the sequencer verifies it with BLS12-381 and deals each hand.
   - The dice of each hand are `sha256(seed ‖ randomness ‖ session ‖ hand ‖ player ‖ counter)` with rejection sampling, encrypted with tfhe-rs at once.
   - Players bid over a WebSocket authenticated by an ed25519 signature of their Stellar key.
   - Each player receives only their own dice.
   - A "Liar" call is resolved on ciphertexts (count, compare, select); only the count and the verdict are decrypted.
5. **Settle.**
   - The enclave signs `settle_digest`, which covers:
     - the network id and the hub contract id;
     - the session id, nonce and deadline;
     - the state root;
     - the drand randomness;
     - the payouts.
   - Any player submits `settle`.
   - The contract checks:
     - the enclave is registered, not revoked and not expired (7-day TTL);
     - the session is funded and not timed out;
     - the nonce and the deadline;
     - the payouts sum to the pot;
     - the session's drand round is verified on the beacon contract;
     - the ed25519 signature.
   - Then it pays every player in the same transaction.
6. **Refund.** If nothing settles before the timeout, anyone can call `refund`, and every deposit goes back to its player.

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
| Session key bound in report_data | **on chain** | `register_enclave` |
| One registration per quote | **on chain** | `QuoteAlreadyUsed` |
| TCB Info: signature by the TCB Signing cert, TCB level matching (CPU SVNs, PCE SVN, TDX module SVNs) | **off chain** | `lathra-verifier` (dcap-qvl) |
| QE Identity TCB levels | **off chain** | `lathra-verifier` |
| PCK CRL and Root CA CRL | **off chain** | `lathra-verifier` |
| dstack event log replay into RTMR3, compose hash | **off chain** | `lathra-verifier --event-log` |

**Cost of the on-chain part (measured):**
- Locally, with the WASM cost probe in `contracts/session-hub/tests/costs.rs`:
  - TDX v4 sample: **19,248,289** instructions;
  - v5 (TDX 1.5): **19,249,939**;
  - v5 (TDX 1.5 ex): **19,284,854**.
- On testnet, `verify_quote` of the v4 sample declared **20,412,952** instructions, about 5.1% of the 400M per-transaction limit, with a fee of 5,380,333 stroops.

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
- in the game, safety also comes from mixing in the enclave's seed, which was committed before the round existed.

## The FHE rail (EXPERIMENTAL)

- The sequencer generates a TFHE key pair (tfhe-rs 1.8.2, default parameters) inside the enclave.
- Dice are `FheUint8`; chip stacks are `FheUint16`.
- A challenge runs:
  - `eq` and `or` per die, then a sum (count);
  - `ge` (does the bid hold?);
  - `select` with `add` and `sub` to move a chip to the encrypted winner.
- The sha256 of every die ciphertext and of the final chip ciphertexts goes into the state root, and the enclave signs that root at settle.
- Timings are in [TESTING.md](../TESTING.md); the threat model is in [SECURITY.md](SECURITY.md).
