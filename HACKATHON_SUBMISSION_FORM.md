# Lathra: Stellar Hacks: Full Orbit submission

## Project name

Lathra

## One line

Private sessions for any Stellar app.

## Summary

A smart contract can't keep a secret: whatever it reads, everybody reads. So sealed bids, hidden orders and secret hands don't work on Stellar by themselves. Lathra (Greek for "in secret") is infrastructure for them. It runs the secret part of an app off chain, in a session of two to six players, and settles on Stellar.

- **For developers:** an app is three functions in Rust, its page needs five calls: `open`, `deposit`, `send`, `on`, `settle`. Hand in the app as one wasm file and it is live on our server, under its own sha256. `docs/BUILD.md` goes from an empty folder to a private app on testnet in about five minutes, and CI follows it, with its own copy of Lathra in place of the release and the public server.
- **What an app gets:** messages sealed in the browser, rules that decide who sees what, luck nobody can choose, one payout signed twice, and every stake back if nobody settles.
- **Three apps run on it:** a sealed auction (the price is the second highest bid; whose it was, and every other bid, is never told), private perps on XLM with up to 10x, and rock paper scissors.

## How it uses Stellar

One Soroban contract holds the stakes for every app; a new app needs no new contract. Before it pays, it checks two signatures over the same result (ed25519 and the post-quantum ML-DSA-65 of Protocol 30), the session's drand number, the Reflector price if the app has one, and that the payouts add up to exactly what was deposited. A second contract checks drand's numbers with a BLS12-381 pairing.

A stricter version of the contract takes a signing key only with a proof from Intel TDX hardware, and checks that proof itself, inside Soroban. On December 23 our program ran in such a machine and Stellar checked its proof (commit ec37a2b, private perps only): 22.0 million instructions, 5.5% of a transaction's limit. The version with apps has not run in one yet.

## Transactions

- [An auction with four wallets, paid in one transaction: 27.12 / 20 / 12.88 / 20 XLM](https://stellar.expert/explorer/testnet/tx/fb0a28cc6f773902cc8e8463b4d8ae4a241238ed9c75f27dcaa2982160608e56). Our test's wallets, on a server that is not attested.
- [Its result with 0.0000001 XLM too much is refused](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db). Failed on purpose.
- [And so it is without the post-quantum signature](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5). Failed on purpose.
- [The contract took our own secure machine's key on Intel's proof](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199). December 23. The machine is deleted since.
- [It paid a round of private perps on that machine's signature: 98.80 and 101.20 USDC](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a). `pnpm proof` checks it without the machine.
- [A result signed without such a proof is refused](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670). Failed on purpose.

Every one is on the contracts that are live now. More, with the code behind each: `docs/PROOF.md`.

## What is live, and what is not

- **The engine and its three apps are live** at https://lathra-stellar.vercel.app, against bots that are labelled as bots, or against a friend. Other people's pages can use these three on the same server. An app of your own runs there too, without bots.
- **That server is not attested, and never was.** Other players can't see what you send. We run the server, so we could. The page says so.
- **No secure machine runs now.** The one of December 23 settled two rounds of private perps with our own test accounts and was deleted after about 70 minutes. The auction and rock paper scissors have never run in one.
- **What the app answers is sealed too**: the network sees only when something is said.
- **Without a secure machine you trust whoever runs the server** to run the app it was handed, and to keep to its rules: the contract checks that the payouts are the pot, not that the right player won.
- **Payouts are public.** In an auction they show the winner and the price.
- Testnet only. No audit.

## How it is tested

372 tests pass, 52 of them on Stellar testnet. One of those searches everything the server said to four players for somebody else's bid. `pnpm verify` asks the live contracts and looks up every transaction in the README and in `docs/PROOF.md`; one that was refused must have been refused for the reason we give. It needs no key.

## Who it is for, and who else is there

For anybody who builds on Stellar and needs something to stay hidden until the end: auctions, trading, games, votes on a price.

MagicBlock does this on Solana, in production, for programs of any size; Lathra is much narrower. What it adds is where the machine's proof is checked: in the contract, not in the user's program. SDF's prototype of a private exchange on Stellar named that as remaining work. tenderbox hides bids with no operator at all, for auctions only. `docs/COMPARISON.md` says what each does better.

## Team

Nick: product, design and engineering.

## Links

- Repo: https://github.com/nickthelegend/lathra
- Web app: https://lathra-stellar.vercel.app
- SDK: https://github.com/nickthelegend/lathra/releases/tag/v0.4.0
- Video: none
