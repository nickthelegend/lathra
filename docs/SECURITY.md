# Security model

Lathra is hackathon software on Stellar **testnet**. It is unaudited. This page says what each part protects, what it trusts and what it does not do.

## What can the operator see?

The operator is whoever runs the sequencer. There are two venues, on two separate contracts.

| | Practice venue (runs today) | Attested venue (ran on December 23, not running now) |
|---|---|---|
| Your order before it is matched | **Yes, in plain text** | No: opened only inside the enclave |
| Your position and margin | **Yes, as plain numbers** | No: encrypted memory, and FHE ciphertext inside it |
| When you send an order, and its length | Yes | Yes |
| Can they trade ahead of you? | **Yes, if they are dishonest** | Not without changing the image, which changes its measurement |
| Can they invent a result? | **Yes: a practice key can sign any payouts that add up to the pot** | No: only the measured image holds the signing keys |
| Can they pay themselves from outside the round? | No: the contract pays the pot to the round's traders only | No: same check |
| Can they fake the price? | No: the contract re-reads Reflector at settle | No: same check |
| Can they stop the service? | Yes: everyone is refunded after the timeout | Yes: same refund |
| What the network and readers of Stellar see | Ciphertext and batch results | Ciphertext and batch results |
| What the other traders see | Batch results. Peek shows a trader their own orders and the bot's, and asks for their signature; another person's stay covered. A gate in front of the sequencer does that (`apps/house/src/gate.ts`), so it is as good as its operator's word | Batch results |
| Contract | `practiceHub`: `venue()` returns `practice` | `sessionHub`: `venue()` returns `attested` |

On https://lathra-stellar.vercel.app we are the operator. Play the practice venue with test money and an operator you trust. It exists so the matching, the settlement and the contract can be tried for real without a TDX machine.

## What stays public

An order is hidden. The money around it is not.

- **On Stellar, for good:** which accounts were in a round, that each paid in 100 test USDC, what each was paid, and the oracle's price at the end.
- **From the sequencer, while it runs:** the price and size of each match, without names.

From a payout and those prices a careful reader can work out much of what a trader did, **after** the round is over.

**In a round of two, the other side knows your trade as soon as it is filled.** Every match has two sides. If there are only two traders, whatever you bought is what the other sold, at the same price. The bot is no exception. The curtain then only hides an order until it is matched. More traders in a round hide more: the contract allows up to six.

## Who is trusted for what

| Party | Trusted for | Not trusted for |
|---|---|---|
| Intel (TDX hardware, QE, PCS) | The quote really comes from a TDX module running the measured image; the enclave's memory is confidential | Nothing else; the root CA is pinned in the contract |
| The measured sequencer image | Matching orders by the published rules, keeping orders and positions secret, using the latest oracle record, signing only true results | Moving funds outside a session: the contract only pays the session's own pot to the session's own traders |
| SessionHub admin | Adding measurements to the allowlist (after an off-chain TCB check), revoking enclaves | Moving funds. The admin has no path to deposits. |
| Reflector (oracle) | The XLM/USD price it records every 5 minutes | Being quoted wrongly: the contract re-reads the feed and requires the exact signed price |
| drand League of Entropy | Producing rounds at the scheduled time (threshold BLS) | Choosing values: rounds are verified by pairing check, and committed before they exist |
| Beacon relayer | Liveness only | Anything else: invalid rounds are rejected on chain |
| Traders | Signing their own deposits and orders | Seeing anyone else's orders, positions or margin |

## What the contract enforces

- **Only an attested enclave can settle.** The settle signature must come from a key registered by `register_enclave`, which requires:
  - a quote that passes the on-chain DCAP checks;
  - a non-debug TD;
  - an allowlisted MRTD/RTMR measurement;
  - `report_data[0..32]` binding that exact ed25519 key **and** the ML-DSA-65 key registered with it.
- A registered key expires after 7 days and can be revoked by the admin.
- **The attested contract has no way in without a quote.**
  - The practice venue is a different contract, built from the same source with the `practice` feature. Its `register_practice_key` does not exist in the attested build, and the attested build's `register_enclave` does not exist in the practice one.
  - A practice key that signs a valid settlement for the attested hub is refused with `UnknownEnclave`. That is a test and a real failed transaction ([transactions](PROOF.md#what-the-contracts-refuse)).
  - The sequencer opens the practice venue only when it is built with the `practice` feature **and** started with `--unattested-dev`. The TDX image is built without the feature. Without the flag, it refuses to start sessions without a dstack quote, and it refuses the dstack simulator.
- **Session ids cannot collide or be raced.** An id is the first 8 bytes of `sha256("lathra/session-id/v3" ‖ creator ‖ salt)`, so the caller knows it before sending, and nobody else can claim it: the creator signs. Shared lists have a constant size, so sessions opened in the same ledger do not outgrow each other's resource limits. Four opens sent at the same moment all succeed on testnet.
- **Hybrid post-quantum signatures.** `settle` and `checkpoint` need an ed25519 signature **and** an ML-DSA-65 signature (FIPS 204, context `lathra/v2`) over the same digest, by the registered pair. No PQ signature: `PqSignatureMissing`. A PQ signature by another key, over another digest or with another context: the host's `ml_dsa_65_verify` fails the call. Tests cover each case.
- **Oracle-checked mark.** On a session with an oracle, the signed mark `{price, timestamp}` must equal the oracle's `price(asset, timestamp)` (`OraclePriceMismatch`). A session without an oracle must sign `0/0`.
- **Funds only go to depositors.** `settle` pays exactly the pot (stake × traders) to the session's traders, in amounts the enclave signed. `refund` returns each deposit to its own trader after the timeout, and anyone may call it.
- **Replay protection.** The settle and checkpoint digests include:
  - the network id;
  - the hub contract id;
  - the session id;
  - a strictly increasing nonce;
  - a deadline.

  A quote can register an enclave only once.
- **Randomness binding.** The settle digest includes the drand randomness of the session's round, and the contract checks that randomness against the beacon contract. The enclave cannot settle a market whose fills were ordered by some other randomness. The round must also be at least 2 rounds in the future when the session opens.

## What the contract does not check (and where it is checked instead)

- **TCB status and CRLs are not checked on chain.**
  - A quote from an unpatched platform passes the on-chain signature checks. Today's Intel collateral rates the dcap-qvl v4 sample **OutOfDate**, and the contract still accepts it.
  - Mitigation: the admin allowlists a measurement only after `lathra-verifier` reports the TCB status, the CRLs and the RTMR3 event-log replay.
  - This puts the admin in the trust base for *which* platforms count; it is not in the trust base for funds.
  - Moving TCB Info and the CRLs on chain is possible (they are P-256 signed too), but it was cut for transaction size and time.
- **The matching logic is not checked on chain.** The contract trusts the attested image to match, fund and liquidate by the published rules. That trust is the point of attestation: the image is pinned by measurement, so changing the code changes the measurement.
- **Oracle recency is not enforced on chain.** The contract checks that the signed price is a real Reflector record at that timestamp, not that it is the newest one. The measured image always uses `lastprice`; a modified image would have a different measurement. A future version could require `timestamp ≥ ledger time − 2 × resolution`.
- **Attestation is not post-quantum.** TDX quotes are ECDSA P-256 under Intel's PKI. The hybrid signature protects settlement against a forger of ed25519; it does not protect registration against a forger of P-256.
- **One oracle.** Reflector is a single feed. A manipulated or stale Reflector price moves marks, funding and liquidations exactly as it would on any perps venue that uses it.

## The FHE rail (EXPERIMENTAL): threat model

**Nothing that runs today uses it.** Only the attested build has it, and that ran on a rented TDX machine on December 23. The practice venue keeps accounts as plain numbers.

What it is: inside the sequencer, every trader's position, cost basis and cash are tfhe-rs `FheInt64` ciphertexts. Fills, funding, margin checks and liquidation checks run on ciphertexts; only yes/no answers, and each trader's own account (for that trader), are decrypted. The FHE secret key is generated inside the enclave and never leaves it.

What it gives:
- **Defence in depth for state at rest inside the operator's reach.** Positions in memory dumps, logs, swap or snapshots are ciphertext, not plaintext.
- **A commitment to the encrypted state.** The sha256 of each account ciphertext goes into the state root that the enclave signs at every checkpoint and at settle.

What it does **not** give:
- **No extra trust beyond the TEE.** The FHE key lives in the same enclave that does the computation. Anyone who breaks the TEE gets the key too. **Trust equals the TEE's.**
- **The contract cannot check the FHE maths.** Soroban sees only digests and the enclave's signatures; nothing verifies that an evaluation was correct. Integrity rests on attestation.
- **No threshold decryption.** One key, held by one enclave. Real FHE chains (Zama's protocol, Fhenix) use a threshold-MPC key service. Lathra does not.
- **Orders are not FHE.** Orders are plaintext inside the TD for matching (they arrive sealed to the order key). SDF's study found FHE matching "not viable" (204 minutes for 10×10 orders); Lathra does not try it.
- **Not fast.** Measured on an Apple M4 with 10 threads (TESTING.md): a margin check takes about 10 s and a 2-trader batch about 54 s. A small TDX VM will be slower. Batches run every 60 s for that reason.

## The sequencer

- The ed25519, ML-DSA-65 and X25519 keys are generated in memory at boot; they are never written to disk or logs.
- Opened orders exist in plaintext only inside the TD.
- **Batch-ordering caveat:** a batch rations fills with the latest drand round published before it runs. An order sent in the last few seconds before a batch may arrive after that round is public, so its sender could compute its rank. The sequencer still cannot choose the round.
- Orders are sealed to the X25519 key bound in report_data[32..64], with the market and the trader's address as associated data, so a sealed order cannot be replayed into another market or under another trader.
- WebSocket messages are authenticated by an ed25519 signature over `lathra-ws-auth:<market>:<nonce>`, made with the trader's Stellar key. Raw signatures and SEP-53 signed messages are both accepted.
- A trader's fills and account go only to that trader's own authenticated sockets.
- **Metadata leaks.** The network sees when a trader sends an order and the ciphertext length (a limit order is a few bytes longer than a market order). Batch results are public: clearing price, funding, who was liquidated.
- **A market order has no price limit.** It fills against whatever is in the book. In a two-person round the other side can ask far above the oracle price, and at 10x that fill alone can liquidate you. Use a limit order to cap the price. The house bot quotes around the oracle price.
- **A few bytes of a quote are not signed.** The length field of the signature block, the newline after the last certificate and the zero padding after it can change without changing the result. In a test of 84 single-bit flips on the Intel sample, 81 were refused; the other three were in these places.
- **Known gap (liveness):** if the sequencer goes down mid-market, the state is lost and the session ends in a timeout refund. Funds are safe; the market is not resumable. Checkpoints posted on chain record the state root and mark, not the positions.
- **Known gap (selective abort):** the enclave image is honest by assumption. A dishonest operator cannot change the image without changing the measurement, but it *can* stop the VM. That forces a refund, not a theft.

## Reporting

This is a hackathon entry on testnet. Please report issues to the repository owner.
