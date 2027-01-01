# How Lathra compares

These notes come from public docs, repos and on-chain reads in December 2026; see the links. Where something is not known, this page says so.

## Private execution for other people's apps

MagicBlock's Private Ephemeral Rollups are what Lathra wants to be for Stellar: a place where any app can run in private and settle on its chain. They are in production on Solana, for programs of any size, with low latency. **Lathra is much narrower:** sessions of two to six players with one stake each, on testnet, and no secure machine runs now.

What Lathra adds is where the proof is checked. MagicBlock's design and SDF's TEE dark pool both have the **client** check that the machine is genuine. Lathra checks Intel's proof **inside the Soroban contract** before a machine's key may settle anything, and every settlement carries an ed25519 **and** an ML-DSA-65 signature by that machine. A user who never runs a check of their own is still protected by the contract. SDF's write-up lists that as remaining work; credit to SDF for the design and the honest write-up.

| | Lathra | MagicBlock Private ER | SDF dark pool (TEE prototype) | Moonlight |
|---|---|---|---|---|
| Chain | Stellar (Soroban) | Solana | Stellar (Soroban) | Stellar (Soroban) |
| What you can build on it | an app of three functions in Rust, 2 to 6 players with a stake | any Solana program | nothing: it is a dark pool | private payments through its channels |
| Private execution in | Intel TDX (Phala dstack) | Intel TDX (ER validator) | Intel TDX (Phala Cloud) | not a TEE: UTXO channels run by whitelisted "Trusted Privacy Providers" |
| Attestation checked by | **the contract** (quote signature, QE report, PCK chain to the pinned Intel root, QE identity, measurement allowlist, key binding) | the client (`verifyTeeRpcIntegrity`: DCAP QVL in WASM, collateral from PCCS) | the client; the blog lists contract-level verification as remaining work | n/a |
| TCB / CRL checks | off chain (`lathra-verifier`, dcap-qvl) before allowlisting | client side, with collateral | client side | n/a |
| Settlement signature checked on chain | **ed25519 + ML-DSA-65 (hybrid, post-quantum)** | n/a (state commits by the validator) | ed25519 / account auth | n/a |
| What settles on chain | one signed result per session: the payouts, the log as one hash, a price if the app has one | state commits back to Solana (`commit_and_undelegate`) | trades settled by the vault contract | channel operations |
| Funds if the operator stops | refund after timeout, anyone can call | depends on undelegation | vault contract | channel exit |
| Maturity | hackathon, testnet. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. [Its proof on Stellar](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) | production on Solana | prototype, no testnet IDs published | testnet PoC; Runtime Verification audit report dated Jul 24 2026 |

## Private perps, one of the demos

| | Lathra XLM-PERP | Renegade | Zenex | SDF dark pool (TEE) |
|---|---|---|---|---|
| Chain | Stellar testnet | Arbitrum and Base (mainnet) | Stellar mainnet and testnet | Stellar (prototype) |
| Product | XLM perpetual, up to 10x, USDC margin | spot dark pool | XLM-USD perpetual (one market) | spot dark pool |
| Order privacy from | the operator's word today; Intel TDX when it runs in a secure machine | MPC between relayers + ZK proofs of valid matches | none: positions are public contract state | Intel TDX |
| Matching / fill price | frequent batch auction at one uniform price, beacon-ordered rationing | midpoint of an external reference price | fills at a signed Chainlink Data Streams price | in the TEE |
| What the chain checks | attestation, hybrid signatures, Reflector price, payouts sum | ZK proofs of each match | the trade itself, in public | the vault's rules; attestation is checked by the client |
| Trust | TEE (Intel) + the measured image | cryptographic (MPC + ZK), no hardware | the chain + Chainlink | TEE, client-verified |
| Maturity | hackathon; **attested rounds ran on December 23 and 25; what runs now is not attested** | production | live (we read its testnet config API on Dec 17) | prototype |

Renegade is the stronger privacy design: no hardware trust at all, every match proven. Lathra trades that for hardware trust, which buys leverage, funding and liquidations at batch speed, and keeps one cheap on-chain settle per market. Zenex is the live perps venue on Stellar, public by design; Lathra's point is the same instrument with orders and positions kept private until settle.

### Who needs a hidden order

Somebody whose position is large enough to be worth trading against: a market maker, or a company that hedges the XLM it holds with leverage.

This is not a theory. On March 16, 2025 a trader on Hyperliquid, where every position is public, held a bitcoin short of about $450 million at 40x. Another trader saw it and called on X for others to join in and push the price until it was liquidated. Bitcoin rose from $83,183 to more than $84,690 within about an hour, and the holder paid in $5 million more to stay in ([crypto.news, March 17, 2025](https://crypto.news/a-whale-is-being-hunted-down-for-short-positioning-over-5400-btc-with-40x-leverage/)). That hunt failed: the position was closed two days later with a profit ([The Block, March 19, 2025](https://www.theblock.co/news/markets/2025-03-19-infamous-hyperliquid-leverage-trader-closes-520-million-short-btc-position-netting-9-4-million-profit-346979)). But it was possible only because everyone could see the position.

Our demo is far from that size. It is one market on testnet, with test money.

## Random numbers

| | Lathra VRF | [Stellar VRF](https://github.com/NibrasD/Stellar-VRF) (NibrasD) | [NebulaVRF](https://github.com/NebulaVRF/vrf-contract) | [Drand-Relay](https://github.com/kaankacar/Drand-Relay) |
|---|---|---|---|---|
| Where | testnet | **mainnet**, since December 6 | testnet | testnet until October; you run your own |
| Knows the number before everybody else | nobody, unless [Stellar's clock lags](VRF.md#what-it-does-not-do) | the operator, seconds before publishing | whoever asks | nobody |
| Can keep back a number they know | nobody, after our proof is on Stellar | the operator; the fee then goes back | whoever asks | nobody |
| Calls your contract back | no | **yes** | no | no |

Stellar VRF uses the same two sources, and is on mainnet: take it if you need numbers there today. [The whole table, and how ours works](VRF.md#others).

Under it lies **Lathra's beacon**, a contract that checks drand's rounds. It is the same idea as Drand-Relay, written independently: credit to Drand-Relay, NebulaVRF and VRF-Soroban for showing the BLS12-381 path on Soroban. What ours adds is that a session names its round before the round exists (2 rounds or more ahead), and that `settle` wants that round on chain. A drand round alone is **beacon randomness, not a VRF**: it is public once it is published. In a market, rounds only order fills inside a batch; the clock, not the sequencer, decides which round.

## Others on Soroban, read on December 23, 2026

| | What it is | What it does better than Lathra | What is public there |
|---|---|---|---|
| [Noether](https://docs.noether.exchange) ([$86.2K from the Stellar Community Fund](https://communityfund.stellar.org/project/noether-vsn)) | A perpetual futures exchange on testnet, [six contracts](https://docs.noether.exchange/protocol/architecture) | Nearly everything a trader does all day. 14 markets against our one, stop-loss and take-profit, partial liquidation, and a pool that takes the other side, so nobody waits for an opponent. Matching runs in the contracts, so there is no operator to trust with it. An API and two SDKs | Orders and positions: "every position, order, liquidation and settlement is executed by Soroban smart contracts" |
| Stellars Finance ([$119.3K from the Stellar Community Fund](https://communityfund.stellar.org/project/rec4eS6MWD77p3qgo), [code](https://github.com/stellarsfinance/stellars-finance)) | Perpetuals on assets that don't exist on Stellar, such as BTC | More markets by design, and a liquidity pool as the other side. Its contracts are split by job, which is easier to review than our one large hub | Its page describes no way to hide an order. We could not try it: its site's address did not exist that day, and the code was last changed in January |
| [tenderbox](https://github.com/TheBenMeadows/tenderbox) | Sealed-bid, single-price auctions for tokenized assets | **No operator can read a bid, because there is none.** A bid is a commitment in the contract until its owner reveals it. It is built for one named customer: an issuer who sells a bill or a fund share to approved investors | Each bid once it is revealed, and before that the deposit, which "shows an upper bound on the bid's cost" |

**tenderbox hides bids better than our auction demo does today**, with less to trust. The price of that: every bidder has to come back and reveal, and in the end each bid is public. In ours nobody comes back, and only the price is told, which is the second highest bid (with two or three bidders, somebody can work out whose). [A proof](ZK.md) stops the operator from naming another winner, but not from reading the bids: only a secure machine does that. And it is one of many things a session can do.
