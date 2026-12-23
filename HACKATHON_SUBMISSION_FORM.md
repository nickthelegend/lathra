# Lathra: Stellar Hacks: Full Orbit submission (draft)

> Draft. Rewrite it in your own words before you submit. Deadline: December 29, 2026, 20:00 UTC on DoraHacks.

## Project name

Lathra

## One line

Trade with leverage on Stellar without showing the market your order.

## Summary

On a public trading venue everyone sees your order, your size and the price at which you would be liquidated. Lathra (Greek for "in secret") hides them from the other traders. It is a market for XLM with up to 10x leverage, in test USDC.

- **Deposit once.** Each trader puts USDC into a Soroban contract.
- **Trade behind a curtain.** Your browser seals the order. Orders are matched off chain every six seconds, all at one price.
- **Get paid in one transaction.** The contract pays everybody in the round at once.
- **Never stuck.** If nobody settles the round in time, anyone can send every deposit back to its owner.

## How it uses Stellar

Before the contract pays, it checks two signatures over the same result (ed25519 and the post-quantum ML-DSA-65 of Protocol 30), the price, which it reads itself from the Reflector oracle, and that the payouts add up to exactly what was deposited. A second contract checks drand's public random numbers, which decide who is filled first inside a match.

A stricter version of the contract, the attested venue, takes a signing key only with a proof from Intel TDX hardware. The contract checks that proof itself, inside Soroban. Taking our own machine's key this way used 22.0 million instructions, 5.5% of a transaction's limit.

## Transactions

- [The contract took our own secure machine's key on Intel's proof](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199). December 23. The machine is deleted since.
- [It paid a round on that machine's signature: 98.80 and 101.20 USDC](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a). `pnpm proof` checks it without the machine.
- [A trader was liquidated, and both were still paid: 162.23 and 37.77 USDC](https://stellar.expert/explorer/testnet/tx/3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7). Practice venue. We played both sides, and the loser overpaid on purpose.
- [A result signed without such a proof is refused](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670). This one failed on purpose.
- [Two signatures are checked in one call](https://stellar.expert/explorer/testnet/tx/9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4). ed25519 and ML-DSA-65.
- [The contract reads Reflector itself and compares the signed price](https://stellar.expert/explorer/testnet/tx/dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434).

Every one is on the contracts that are live now. More, with the code behind each: `docs/PROOF.md`.

## What is live, and what is not

- **The practice venue is live** at https://lathra-stellar.vercel.app/trade, against a bot that is labelled as one, or against a friend.
- **It is not attested.** Other traders can't see your order. We run that server, so we can. The page says so.
- **No secure machine runs now.** We rented one on December 23, settled two rounds on it with our own test accounts and deleted it after about 70 minutes. Its key is revoked.
- **Payouts are public**, and in a round of two the other side can work out your trade.
- Testnet only. No audit.

## How it is tested

250 tests pass, 23 of them on Stellar testnet. `pnpm verify` asks the live contracts and looks up every transaction in the README and in `docs/PROOF.md`. It needs no key.

## Who it is for, and who else is there

For somebody whose position is large enough to be worth trading against: a market maker, or a company that hedges the XLM it holds. In March 2025 a trader on Hyperliquid, where positions are public, called on others to push the price until a $450 million position was liquidated ([crypto.news](https://crypto.news/a-whale-is-being-hunted-down-for-short-positioning-over-5400-btc-with-40x-leverage/)). It failed, and it was only possible because everyone could see the position.

On Stellar, Zenex and Noether have public leverage trading; Noether has 14 markets, we have one. tenderbox hides bids without any operator, for one-time auctions. SDF's prototype matches spot orders on secure hardware, and the user's own program checks it. In Lathra the contract checks it. `docs/COMPARISON.md` says what each does better.

## Team

Nick: product, design and engineering.

## Links

- Repo: https://github.com/nickthelegend/lathra
- Web app: https://lathra-stellar.vercel.app
- Video: none
