# Lathra: Stellar Hacks: Full Orbit submission (draft)

> Draft. Rewrite it in your own words before you submit. Deadline Dec 29 2026 20:00 UTC on DoraHacks. Only work from Dec 14–29 is scored; Lathra's first commit is Dec 17.

## Project name

Lathra

## One line

Trade perps on Stellar without showing the market your order. The contract itself checks a post-quantum signature, and on the attested venue Intel's proof of the machine.

## Summary

On a public perps venue everyone sees your size and your liquidation price. Lathra hides them.

- **Deposit once.** Traders put USDC into the SessionHub contract.
- **Trade behind the curtain.** Orders are encrypted in the browser and matched together every few seconds at one uniform price, ordered by drand.
- **Settle once, checked on chain.** SessionHub pays only if the signing key was registered, the result carries both an ed25519 and an ML-DSA-65 signature (Protocol 30, CAP-87), and the price matches Reflector's record, which the contract reads itself.
- **Funds are never stuck.** If nothing settles before the timeout, anyone can refund every deposit.

There are two venues on two contracts:
- **Practice, live today:** `pnpm start`, no keys, a full round on testnet in about a minute. It is **not attested**, and the app says so on every trading screen: whoever runs it can read the orders.
- **Attested:** keys enter only with an Intel TDX quote that the contract verifies. It ran on a rented TDX machine on December 23 and settled a round. The machine is deleted since, so it is not running now.

**Not in this version:** matching on orders that stay encrypted. Today the sequencer opens each order to match it. The attested build also keeps accounts under FHE (tfhe-rs, experimental); nothing that runs today uses that.

## What is new on Stellar

- SDF's own TEE dark pool checks attestation in the client and lists contract-level attestation as remaining work. **Lathra verifies the TDX quote inside Soroban**: 20.4M instructions on testnet, 5.1% of a transaction's budget.
- **ML-DSA-65 on Soroban** (Protocol 30) as the second half of a hybrid signature that releases escrowed funds. The ML-DSA key is bound into the TDX quote.
- **Oracle-checked settlement:** the enclave cannot settle at a made-up price.

## What runs today (testnet; every hash is in the README)

- SessionHub v3 attested `CDM23UVU…PQ2P`, practice `CAVM2KO2…GR3O`, and Beacon v2 `CD76ADCV…FE3G`.
- Two browsers traded with each other and settled: settle tx `7cfe852f…28a9`.
- The attested contract refused a settlement signed without attestation: failed tx `8cf4d9e6…f670`.
- Four sessions opened at the same moment all succeeded (caller-salted ids).
- An ed25519 + ML-DSA-65 hybrid signature is verified on chain: tx `9b7ec375…b7e4`.
- SessionHub matched Reflector's price: tx `dfb7e162…8434`.
- Intel's sample TDX quote is verified on chain, labelled as a sample: tx `7b5712b3…8cd7`.
- Our own TDX machine registered with its quote and settled a round on December 23: tx `459f02ac…8199` and `70d42d63…c72a`. `pnpm proof` checks it; the machine is deleted.
- 235 tests pass, 23 of them on Stellar testnet. CI is green. A second workflow clones the repo on a clean machine, follows the README, plays a round in Chrome and runs `pnpm verify`.

## What does not run now (stated plainly in the app and the README)

No attested venue runs today. A TDX machine costs money every hour, so we rented one, played on it, kept its proof in `docs/proof/2026-12-23` and deleted it. Without such a machine the attested sequencer refuses to start rounds. Nothing fakes an enclave.

## Target users

- **Traders** who do not want their size, side and liquidation price visible to the whole chain. On a public perps venue they can be front-run or hunted.
- **Builders on Stellar** who need private state that settles on chain, such as auctions, games, OTC desks or sealed RFQs. They get an escrow that verifies the enclave itself, through `@lathra/sdk`.

## Market and competition

- **Zenex** is the live perps venue on Stellar, and it is public by design.
- **Renegade** (Arbitrum and Base) is the strongest dark pool, built on MPC and ZK with no hardware trust, but it offers spot only.
- **SDF's stellar-dark-pool** is a TEE prototype with client-side attestation.
- **MagicBlock** Private Ephemeral Rollups on Solana also check attestation in the client.

Lathra is the escrow-and-verifier layer none of them has on Stellar, and a perps market is its first use. See docs/COMPARISON.md.

## Team

Nick: product, design and engineering.

## Links

- Repo: https://github.com/nickthelegend/lathra
- Web app: https://lathra-stellar.vercel.app
- Video: (optional)
