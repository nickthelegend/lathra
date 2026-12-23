# Lathra

**Trade perps on Stellar without showing the market your order.** *Lathra* is Greek for "in secret".

Traders put USDC into a Soroban contract. Orders are sealed in the browser, matched off chain in batches at one price, and paid out in one transaction. Before it pays, the contract checks two signatures (one of them post-quantum) and the oracle price.

![The trade page: the order book is a curtain, and your order sits behind it as ciphertext](docs/shots/trade.webp)

## Try it

**In your browser: https://lathra-stellar.vercel.app/trade.** Nothing to install, no account, only test money. We run that server, so we can read the orders in it: it is the practice venue, [not attested](docs/WHAT-IS-REAL.md).

**Or on your own computer**, where nothing goes through us. You need [Node 22 or newer](https://nodejs.org) and git. No keys, no account, only test money.

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm start
```

When it says "Lathra is running" (10 to 25 seconds on our machines), open the link it prints and press the buttons. It is http://localhost:5180/trade, or the next port if another app has that one:

1. **Start a round.** Your browser makes a test wallet, gets test USDC and deposits 100 of it on Stellar testnet. The bot does the same. This takes about a minute.
2. **Long** or **Short**, then the big button. Your order leaves the browser as ciphertext and goes behind the curtain. A match runs every 6 seconds.
3. **Peek** to see what the operator can read of you and the bot, and what the network sees instead.
4. **Cash out.** The contract pays you, and **On chain** shows the round.

Then look at [our secure machine's proof](http://localhost:5180/explorer/verify), kept from December 23: press **Ask the contract**, then **Break one bit**. And at [a past round](http://localhost:5180/explorer/session/15896274022484011017): somebody was liquidated, and both were still paid.

> **This is the practice venue, and it is not attested.** Whoever runs the sequencer can read the orders: on your computer that is you, on our page it is us. Your opponent is a bot, and it is labelled as one. The attested venue uses a different contract and needs an Intel TDX machine. We rented one on December 23, [played on it](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) and deleted it again: none runs now. More: [what is real, and what is not](docs/WHAT-IS-REAL.md).

## Proof

Six claims, each with its transaction on Stellar testnet, all on the contracts that are live now.

| Claim | Transaction |
|---|---|
| **The contract took our own secure machine's key**, after it checked Intel's proof of that machine itself. We rented the machine on December 23 and deleted it after 70 minutes | [`459f02ac…8199`](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199) |
| **It paid a round on that machine's signature**: 98.80 / 101.20 of 200 test USDC. `pnpm proof` checks both rows without the machine | [`70d42d63…c72a`](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) |
| **A trader at 10x was liquidated, and both were still paid**: 162.23 / 37.77. Practice venue, not attested. We played both sides, and the loser overpaid on purpose | [`3e1d4a68…5fc7`](https://stellar.expert/explorer/testnet/tx/3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7) |
| **A result signed without such a proof is refused** | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) |
| **Two signatures are checked in one call**: ed25519 and the post-quantum ML-DSA-65 | [`9b7ec375…b7e4`](https://stellar.expert/explorer/testnet/tx/9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4) |
| **The contract reads Reflector itself** and compares the signed price with it | [`dfb7e162…8434`](https://stellar.expert/explorer/testnet/tx/dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434) |

**Check it yourself.** `pnpm verify` asks the live contracts, looks up these transactions and runs the unit and contract tests. It sends nothing and needs no keys. The first time it takes a few minutes, because the contract tests need [Rust](https://rustup.rs); without Rust the rest still runs. `pnpm proof` checks what the secure machine left behind.

## More

| | |
|---|---|
| [What is real, and what is not](docs/WHAT-IS-REAL.md) | Each part with its state, and who checks what |
| [All transactions](docs/PROOF.md) | The longer list, with the code behind each |
| [Security](docs/SECURITY.md) | What the operator, the other trader and the public can see |
| [Architecture](docs/ARCHITECTURE.md) | A round step by step, and what the contract checks |
| [Comparison](docs/COMPARISON.md) | The other projects, and what each does better |
| [Built during the hackathon](docs/HISTORY.md) | What was made when, what is shared with our other entries, what is not ours |
| [Contracts and code](docs/CONTRACTS.md) | Addresses, retired versions, the folders of this repository |
| [Run it](docs/RUN.md) · [a secure machine](docs/PHALA.md) | Two players, settings, Docker, renting an Intel TDX machine |
| [Tests](TESTING.md) | 250 tests, what they show, costs and times |
| [SDK](docs/SDK.md) | `@lathra/sdk`, to build your own private round |

MIT, Copyright (c) 2026 Nivesh Gajengi.
