# Security model

Lathra is hackathon software on Stellar **testnet**. It is unaudited. This page says what each part protects, what it trusts and what it does not do.

## Who is trusted for what

| Party | Trusted for | Not trusted for |
|---|---|---|
| Intel (TDX hardware, QE, PCS) | The quote really comes from a TDX module running the measured image; the enclave's memory is confidential | Nothing else; the root CA is pinned in the contract |
| The measured sequencer image | Following the game rules, keeping the seed and dice secret, signing only true results | Moving funds outside a session: the contract only pays the session's own pot to the session's own players |
| SessionHub admin | Adding measurements to the allowlist (after an off-chain TCB check), revoking enclaves | Moving funds. The admin has no path to deposits. |
| drand League of Entropy | Producing rounds at the scheduled time (threshold BLS) | Choosing values: rounds are verified by pairing check, and committed before they exist |
| Beacon relayer | Liveness only | Anything else: invalid rounds are rejected on chain |
| Players | Signing their own deposits and moves | Seeing the opponent's dice |

## What the contract enforces

- **Only an attested enclave can settle.** The settle signature must come from a key registered by `register_enclave`, which requires:
  - a quote that passes the on-chain DCAP checks;
  - a non-debug TD;
  - an allowlisted MRTD/RTMR measurement;
  - `report_data` binding that exact key.
- A registered key expires after 7 days and can be revoked by the admin.
- **There is no dev mode.** Nothing in the deployed WASM accepts a key without a quote:
  - the test helper `attest_test_key` exists only in `src/test.rs`, which is compiled only for `cargo test` (`#[cfg(test)] mod test`);
  - the sequencer refuses to start sessions without a dstack quote, and it refuses the dstack simulator.
- **Funds only go to depositors.** `settle` pays exactly the pot (stake × players) to the session's players, in amounts the enclave signed. `refund` returns each deposit to its own player after the timeout, and anyone may call it.
- **Replay protection.** The settle and checkpoint digests include:
  - the network id;
  - the hub contract id;
  - the session id;
  - a strictly increasing nonce;
  - a deadline.

  A quote can register an enclave only once.
- **Randomness binding.** The settle digest includes the drand randomness of the session's round, and the contract checks that randomness against the beacon contract. The enclave cannot settle a game dealt from some other randomness. The round must also be at least 2 rounds in the future when the session opens.

## What the contract does not check (and where it is checked instead)

- **TCB status and CRLs are not checked on chain.**
  - A quote from an unpatched platform passes the on-chain signature checks. Today's Intel collateral rates the dcap-qvl v4 sample **OutOfDate**, and the contract still accepts it.
  - Mitigation: the admin allowlists a measurement only after `lathra-verifier` reports the TCB status, the CRLs and the RTMR3 event-log replay.
  - This puts the admin in the trust base for *which* platforms count; it is not in the trust base for funds.
  - Moving TCB Info and the CRLs on chain is possible (they are P-256 signed too), but it was cut for transaction size and time.
- **The game logic is not checked on chain.** The contract trusts the attested image to deal fairly and to count correctly. That trust is the point of attestation: the image is pinned by measurement, so changing the code changes the measurement.

## The FHE rail (EXPERIMENTAL): threat model

What it is: inside the sequencer, dice and chip stacks are held as tfhe-rs ciphertexts, and challenges are resolved on ciphertexts. The FHE secret key is generated inside the enclave and never leaves it.

What it gives:
- **Defence in depth for state at rest inside the operator's reach.** Game state in memory dumps, logs, swap or snapshots is ciphertext, not plaintext. If someone extracts a heap snapshot without the key, the dice are unreadable.
- **A commitment to the encrypted state.** The sha256 of each ciphertext goes into the state root that the enclave signs at settle. After the game, anyone holding the transcript can match the ciphertexts to the committed root.

What it does **not** give:
- **No extra trust beyond the TEE.** The FHE key lives in the same enclave that does the computation. Anyone who breaks the TEE gets the key too. **Trust equals the TEE's.**
- **The contract cannot check the FHE maths.** Soroban sees only digests and the enclave's signature; nothing verifies that an evaluation was correct. Integrity rests on attestation.
- **No threshold decryption.** One key, held by one enclave. Real FHE chains (Zama's protocol, Fhenix) use a threshold-MPC key service. Lathra does not.
- **Not fast.** Measured on an Apple M4 with 10 threads (TESTING.md):
  - counting 10 dice takes about 1.6 s;
  - a full challenge takes about 2.4 s.

  A 1–2 vCPU TDX VM will be several times slower. SDF's dark-pool study found FHE "not viable" for order matching (204 minutes for 10×10 orders). Lathra uses FHE only for tiny per-hand state.

## The sequencer

- The session key is generated in memory at boot; it is never written to disk or logs.
- The game seed sits in a zeroising buffer and is wiped when the match ends. Plaintext dice are zeroised as soon as they are encrypted.
- WebSocket moves are authenticated by an ed25519 signature over `lathra-ws-auth:<game>:<nonce>`, made with the player's Stellar key. Raw signatures and SEP-53 signed messages are both accepted.
- A player's dice are sent only to that player's own authenticated sockets.
- **Known gap (liveness):** if the sequencer goes down mid-game, the game state is lost and the session ends in a timeout refund. Funds are safe; the game is not resumable.
- **Known gap (selective abort):** the enclave image is honest by assumption. A dishonest operator cannot change the image without changing the measurement, but it *can* stop the VM. That forces a refund, not a theft.

## Reporting

This is a hackathon entry on testnet. Please report issues to the repository owner.
