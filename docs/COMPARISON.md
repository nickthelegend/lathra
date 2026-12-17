# How Lathra compares

These notes come from public docs, repos and on-chain reads in December 2026; see the links. Where something is not known, this page says so.

## The headline difference

Two existing designs run a private matching engine or validator inside Intel TDX, and **both verify the attestation in the client**:
- SDF's TEE dark pool;
- MagicBlock's Private Ephemeral Rollups.

Lathra verifies the TDX quote **inside the Soroban contract** before an enclave key may settle anything. A user who never runs a client-side check is still protected by the contract.

## Private execution

| | Lathra | MagicBlock Private ER | SDF dark pool (TEE prototype) | Moonlight |
|---|---|---|---|---|
| Chain | Stellar (Soroban) | Solana | Stellar (Soroban) | Stellar (Soroban) |
| Private execution in | Intel TDX (Phala dstack) | Intel TDX (ER validator) | Intel TDX (Phala Cloud) | not a TEE: UTXO channels run by whitelisted "Trusted Privacy Providers" |
| Attestation checked by | **the contract** (quote signature, QE report, PCK chain to the pinned Intel root, QE identity, measurement allowlist, key binding) | the client (`verifyTeeRpcIntegrity`: DCAP QVL in WASM, collateral from PCCS) | the client; the blog lists contract-level verification as remaining work | n/a |
| TCB / CRL checks | off chain (`lathra-verifier`, dcap-qvl) before allowlisting | client side, with collateral | client side | n/a |
| What settles on chain | one signed result per session (payouts + state root) | state commits back to Solana (`commit_and_undelegate`) | trades settled by the vault contract | channel operations |
| Funds if the operator stops | refund after timeout, anyone can call | depends on undelegation | vault contract | channel exit |
| Maturity | hackathon, testnet; **our enclave is not live yet (needs Phala account)** | production on Solana | prototype, no testnet IDs published | testnet PoC; Runtime Verification audit report dated Jul 24 2026 |

MagicBlock is far more general: any Solana program can delegate accounts and run with low latency. Lathra is a session escrow plus an attested sequencer, much narrower. What it adds is the on-chain check.

## Randomness

| | Lathra beacon | Drand-Relay (kaankacar) | NebulaVRF | VRF-Soroban |
|---|---|---|---|---|
| Source | drand quicknet | drand quicknet | the app's own BLS key (commit-reveal) | ECVRF seeded by drand |
| Verified on chain | yes: BLS12-381 pairing + G1 subgroup check | yes: pairing check, RFC 9380 hash-to-G1 | yes: BLS signature verify | per its SCF #44 plan; delivery status unknown to us |
| Future-round commitment | yes (≥ 2 rounds by ledger time) | not in its core contract, as far as we read it | commit-reveal by the key holder | n/a |
| Live relayer | yes, `pnpm relayer` | its testnet feeder stopped in Oct 2026 (latest round on chain about 53 days behind on Dec 17) | yes (testnet; docs list mainnet) | unknown |
| Wired into sessions | yes: settle requires the session's round on chain and signs its randomness | no | no | no |

Lathra's beacon is the same idea as Drand-Relay, written independently. Credit to Drand-Relay, NebulaVRF and VRF-Soroban for showing the BLS12-381 path on Soroban.

It is **beacon randomness, not a VRF**: a drand round is public once it is published. Safety comes from committing to a future round. In the game, it also comes from mixing in the enclave's secret seed, committed on chain before the round existed.

## Confidential state

| | Lathra FHE rail | Fairblock | OZ Confidential Token | SDF FHE prototype |
|---|---|---|---|---|
| Technique | tfhe-rs inside the TEE, one key | MPC-IBE + HE + ZK, through Fairblock's own chain | Pedersen commitments + Noir circuits (UltraHonk) | Zama Concrete |
| Status on Stellar | EXPERIMENTAL, runs in the sequencer | SCF #40 funded; no Stellar deployment found | audited contracts and circuits; proofs use the non-ZK UltraHonk flavour | experiment; judged "not viable" for matching (204 min for 10×10 orders) |
| Who can decrypt | the enclave | threshold (planned) | the owner | n/a |
| Trust | **equal to the TEE's**; no threshold; the contract cannot check the maths | threshold network | ZK soundness (with the caveat above) | n/a |

For confidential balances on Stellar today, OZ Confidential Token is the stronger primitive. Lathra's FHE rail does a different job: it keeps per-hand game state encrypted inside the enclave, and it commits ciphertext digests in the signed state root. We present it as defence in depth and nothing more.
