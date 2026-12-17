# Lathra: Stellar Hacks: Full Orbit submission (draft)

> Draft for Nick. Rewrite it in your own words before you submit. Deadline Dec 29 2026 20:00 UTC on DoraHacks. Only work from Dec 14–29 is scored; Lathra's first commit is Dec 17.

## Project name

Lathra

## One line

Post-quantum private sessions for Stellar: attestation and post-quantum signatures are both checked in the contract.

## Summary

Lathra lets a Soroban contract trust a private computation without trusting its operator.

- **Deposit once.** Traders put USDC into the SessionHub contract.
- **Trade unseen.** Their XLM-PERP orders are sealed in the browser to a key that exists only inside an Intel TDX enclave on Phala Cloud. The enclave matches them in batches at one uniform price, ordered by drand. It keeps every position and margin as an FHE ciphertext (experimental).
- **Settle once, checked on chain.** SessionHub pays out only if:
  - the enclave's TDX quote passed the contract's own DCAP verification (Intel's chain, measurement allowlist, key binding);
  - the result carries both an ed25519 and an ML-DSA-65 signature (Protocol 30, CAP-87) from the attested key pair;
  - the mark price matches Reflector's XLM/USD record, which the contract reads itself.
- **Funds are never stuck.** If nothing settles before the timeout, anyone can refund every deposit.

## What is new on Stellar

- SDF's own TEE dark pool checks attestation in the client and lists contract-level attestation as remaining work. **Lathra verifies the TDX quote inside Soroban**: 20.4M instructions on testnet, 5.1% of a transaction's budget.
- **ML-DSA-65 on Soroban** (Protocol 30) as the second half of a hybrid signature that releases escrowed funds. The ML-DSA key is bound into the TDX quote.
- **Oracle-checked settlement:** the enclave cannot settle at a made-up price.

## What runs today (testnet; every hash is in the README)

- SessionHub v2 `CDX2GDVR…ZBIF` and Beacon `CDZBPWVZ…3ZD7` are deployed.
- Intel's sample TDX quote is verified on chain, labelled as a sample: tx `7b5712b3…98cd7`.
- An ed25519 + ML-DSA-65 hybrid signature is verified on chain: tx `8bcfcb7d…8ecf`.
- SessionHub matched Reflector's price: tx `3eb952d6…ee90`.
- Real USDC margin path: open → deposit → refund after timeout (session #15, refund `9fbb8c33…2149`).
- drand rounds are verified by pairing; commit and reveal work.
- 122 tests pass: 46 contract, 26 sequencer, 7 verifier, 28 SDK unit, 13 on Stellar testnet.

## BLOCKED (stated plainly in the app and the README)

Our own enclave's registration, a settlement signed by it, and the two-browser trading demo all need a Phala Cloud account, an API key and one TDX CVM. Without them the sequencer refuses with "Setup required: no TDX quote (run on Phala Cloud TDX)". There is no mock enclave and no dev mode.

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

- Repo: (public repo URL, once Nick publishes)
- Web app: (hosted URL, if deployed)
- Video: (optional)
