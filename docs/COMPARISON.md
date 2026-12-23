# How Lathra compares

These notes come from public docs, repos and on-chain reads in December 2026; see the links. Where something is not known, this page says so.

## Who needs a hidden order

Somebody whose position is large enough to be worth trading against: a market maker, or a company that hedges the XLM it holds with leverage.

This is not a theory. On March 16, 2025 a trader on Hyperliquid, where every position is public, held a bitcoin short of about $450 million at 40x. Another trader saw it and called on X for others to join in and push the price until it was liquidated. Bitcoin rose from $83,183 to more than $84,690 within about an hour, and the holder paid in $5 million more to stay in ([crypto.news, March 17, 2025](https://crypto.news/a-whale-is-being-hunted-down-for-short-positioning-over-5400-btc-with-40x-leverage/)). That hunt failed: the position was closed two days later with a profit ([The Block, March 19, 2025](https://www.theblock.co/news/markets/2025-03-19-infamous-hyperliquid-leverage-trader-closes-520-million-short-btc-position-netting-9-4-million-profit-346979)). But it was possible only because everyone could see the position.

Lathra is far from that size. It is one market on testnet, with test money.

## The headline difference

Two existing designs run a private matching engine or validator inside Intel TDX, and **both verify the attestation in the client**:
- SDF's TEE dark pool;
- MagicBlock's Private Ephemeral Rollups.

Lathra verifies the TDX quote **inside the Soroban contract** before an enclave key may settle anything, and then requires every settlement to carry **both** an ed25519 and an ML-DSA-65 signature by the attested key pair, plus an oracle price the contract re-reads itself. A user who never runs a client-side check is still protected by the contract.

SDF's stellar-dark-pool prototype is the closest prior work on Stellar: a TEE matching engine on Phala Cloud with client-side attestation. Its write-up lists verifying the attestation in the contract as remaining work. That is the piece Lathra builds. Credit to SDF for the design and the honest write-up.

## Private execution

| | Lathra | MagicBlock Private ER | SDF dark pool (TEE prototype) | Moonlight |
|---|---|---|---|---|
| Chain | Stellar (Soroban) | Solana | Stellar (Soroban) | Stellar (Soroban) |
| Private execution in | Intel TDX (Phala dstack) | Intel TDX (ER validator) | Intel TDX (Phala Cloud) | not a TEE: UTXO channels run by whitelisted "Trusted Privacy Providers" |
| Attestation checked by | **the contract** (quote signature, QE report, PCK chain to the pinned Intel root, QE identity, measurement allowlist, key binding) | the client (`verifyTeeRpcIntegrity`: DCAP QVL in WASM, collateral from PCCS) | the client; the blog lists contract-level verification as remaining work | n/a |
| TCB / CRL checks | off chain (`lathra-verifier`, dcap-qvl) before allowlisting | client side, with collateral | client side | n/a |
| Settlement signature checked on chain | **ed25519 + ML-DSA-65 (hybrid, post-quantum)** | n/a (state commits by the validator) | ed25519 / account auth | n/a |
| What settles on chain | one signed result per session (payouts + state root + oracle mark) | state commits back to Solana (`commit_and_undelegate`) | trades settled by the vault contract | channel operations |
| Funds if the operator stops | refund after timeout, anyone can call | depends on undelegation | vault contract | channel exit |
| Maturity | hackathon, testnet; **our enclave ran on December 23 and is not running now** | production on Solana | prototype, no testnet IDs published | testnet PoC; Runtime Verification audit report dated Jul 24 2026 |

MagicBlock is far more general: any Solana program can delegate accounts and run with low latency. Lathra is a session escrow plus an attested sequencer, much narrower. What it adds is the on-chain check.

## Private perps and dark pools

| | Lathra XLM-PERP | Renegade | Zenex | SDF dark pool (TEE) |
|---|---|---|---|---|
| Chain | Stellar testnet | Arbitrum and Base (mainnet) | Stellar mainnet and testnet | Stellar (prototype) |
| Product | XLM perpetual, up to 10x, USDC margin | spot dark pool | XLM-USD perpetual (one market) | spot dark pool |
| Order privacy from | Intel TDX + orders sealed to an attested key | MPC between relayers + ZK proofs of valid matches | none: positions are public contract state | Intel TDX |
| Matching / fill price | frequent batch auction at one uniform price, beacon-ordered rationing | midpoint of an external reference price | fills at a signed Chainlink Data Streams price | in the TEE |
| What the chain checks | attestation, hybrid signatures, Reflector price, payouts sum | ZK proofs of each match | the trade itself, in public | the vault's rules; attestation is checked by the client |
| Trust | TEE (Intel) + the measured image | cryptographic (MPC + ZK), no hardware | the chain + Chainlink | TEE, client-verified |
| Maturity | hackathon; **attested rounds ran on December 23; only the unattested practice venue runs now** | production | live (we read its testnet config API on Dec 17) | prototype |

Renegade is the stronger privacy design: no hardware trust at all, every match proven. Lathra trades that for hardware trust, which buys leverage, funding and liquidations at batch speed, and keeps one cheap on-chain settle per market. Zenex is the live perps venue on Stellar, public by design; Lathra's point is the same instrument with orders and positions kept private until settle.

## Others on Soroban, read on December 23, 2026

| | What it is | What it does better than Lathra | What is public there |
|---|---|---|---|
| [Noether](https://docs.noether.exchange) ([$86.2K from the Stellar Community Fund](https://communityfund.stellar.org/project/noether-vsn)) | A perpetual futures exchange on testnet, [six contracts](https://docs.noether.exchange/protocol/architecture) | Nearly everything a trader does all day. 14 markets against our one, stop-loss and take-profit, partial liquidation, and a pool that takes the other side, so nobody waits for an opponent. Matching runs in the contracts, so there is no operator to trust with it. An API and two SDKs | Orders and positions: "every position, order, liquidation and settlement is executed by Soroban smart contracts" |
| Stellars Finance ([$119.3K from the Stellar Community Fund](https://communityfund.stellar.org/project/rec4eS6MWD77p3qgo), [code](https://github.com/stellarsfinance/stellars-finance)) | Perpetuals on assets that don't exist on Stellar, such as BTC | More markets by design, and a liquidity pool as the other side. Its contracts are split by job, which is easier to review than our one large hub | Its page describes no way to hide an order. We could not try it: its site's address did not exist that day, and the code was last changed in January |
| [tenderbox](https://github.com/TheBenMeadows/tenderbox) | Sealed-bid, single-price auctions for tokenized assets | **No operator can read a bid, because there is none.** A bid is a commitment in the contract until its owner reveals it. It is built for one named customer: an issuer who sells a bill or a fund share to approved investors | Each bid once it is revealed, and before that the deposit, which "shows an upper bound on the bid's cost" |

tenderbox hides better than our practice venue does, with less to trust. What it doesn't do is trade: it sells something once. Lathra keeps positions open over many matches, with leverage and liquidations, and pays for that with an operator, or with a secure machine.

## Randomness

| | Lathra beacon | Drand-Relay (kaankacar) | NebulaVRF | VRF-Soroban |
|---|---|---|---|---|
| Source | drand quicknet | drand quicknet | the app's own BLS key (commit-reveal) | ECVRF seeded by drand |
| Verified on chain | yes: BLS12-381 pairing + G1 subgroup check | yes: pairing check, RFC 9380 hash-to-G1 | yes: BLS signature verify | per its SCF #44 plan; delivery status unknown to us |
| Future-round commitment | yes (≥ 2 rounds by ledger time) | not in its core contract, as far as we read it | commit-reveal by the key holder | n/a |
| Live relayer | yes, `pnpm relayer` | its testnet feeder stopped in Oct 2026 (latest round on chain about 53 days behind on Dec 17) | yes (testnet; docs list mainnet) | unknown |
| Wired into sessions | yes: settle requires the session's round on chain and signs its randomness | no | no | no |

Lathra's beacon is the same idea as Drand-Relay, written independently. Credit to Drand-Relay, NebulaVRF and VRF-Soroban for showing the BLS12-381 path on Soroban.

It is **beacon randomness, not a VRF**: a drand round is public once it is published. Safety comes from committing to a future round. In a market, rounds only order fills inside a batch; the clock, not the sequencer, decides which round.

## Confidential state

| | Lathra FHE rail | Fairblock | OZ Confidential Token | SDF FHE prototype |
|---|---|---|---|---|
| Technique | tfhe-rs inside the TEE, one key | MPC-IBE + HE + ZK, through Fairblock's own chain | Pedersen commitments + Noir circuits (UltraHonk) | Zama Concrete |
| Status on Stellar | EXPERIMENTAL, in the attested build only (positions and margin), which ran on December 23 and is not running now | SCF #40 funded; no Stellar deployment found | audited contracts and circuits; proofs use the non-ZK UltraHonk flavour | experiment; judged "not viable" for matching (204 min for 10×10 orders) |
| Who can decrypt | the enclave | threshold (planned) | the owner | n/a |
| Trust | **equal to the TEE's**; no threshold; the contract cannot check the maths | threshold network | ZK soundness (with the caveat above) | n/a |

For confidential balances on Stellar today, OZ Confidential Token is the stronger primitive. Lathra's FHE rail does a different job, and only in the attested build: it keeps each trader's position and margin encrypted inside the enclave, and it commits ciphertext digests in the signed state root. We present it as defence in depth and nothing more.
