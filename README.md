# Lathra

**Private sessions for any Stellar app.** *Lathra* is Greek for "in secret".

A smart contract can't keep a secret: whatever it reads, everybody reads. So sealed bids, hidden orders and secret hands don't work on Stellar by themselves. Lathra runs that part of your app off chain, in a session of two to six players. A Soroban contract holds their stakes, checks the signed result and pays everybody in one transaction.

<img src="docs/shots/landing.webp" width="800" alt="Lathra's page: the code you write, the bid the player sees, and the sealed bytes the network sees">

**Your app is three functions in Rust. Your page needs five calls:**

```ts
const lathra = await connect(wallet);
const s = await lathra.open("auction", { players: ["bot", lathra.address, "bot"], stake: 20, params: { item: "One night in the lighthouse" } });
s.on("message", (m) => console.log(m));      // only what your app tells this player
await s.deposit();                           // the stake, into the contract
await s.send({ bid: "7.5" });                // sealed in the browser
const { you, txHash } = await s.settle();    // checked, then paid out on Stellar
```

Everything here is on testnet. The [public server](https://lathra-stellar.vercel.app) runs our three apps and those people hand in, for test money.

**[Build your own private app in five minutes](docs/BUILD.md)** · [The five calls](docs/SDK.md) · [How it works](docs/ARCHITECTURE.md)

## What your app gets

- **Sealed messages.** What a player sends is encrypted in their browser and filled up to one size, so that its length tells nothing (over 1,792 bytes it takes two or three pieces of that size). What your app answers comes back [the same way](docs/SECURITY.md#what-stays-public).
- **No server of yours.** Hand in one wasm file and it is live. Its address is its sha256, so everybody knows which code was agreed on. That our server runs it is our word: it is not attested.
- **Your rules decide who sees what.** Only what your code names goes out, and only to whom it names. It has no other way out: no network, no disk, no clock.
- **Luck nobody can choose.** A secret committed on Stellar before the start, hashed with a drand number that did not exist yet. Your SDK checks both with every result. That the app then kept to it, only a secure machine proves: a server without one could still sign another winner.
- **One settlement, signed twice:** ed25519 and the post-quantum ML-DSA-65. The contract checks both, and that the payouts are exactly the pot.
- **You get paid with the laptop closed,** if somebody hands in the signed result in time. Anybody can, and it pays everybody. If nobody does, anybody can send every stake back. The SDK does both by itself, and needs no server for the second.
- **You pay only what you agreed to.** Before a deposit the SDK compares the app, the stake, the players, the time and the price feed with what you asked for, and with the session on Stellar.
- **Nobody can change the contracts,** not even we: they have no function for it.
- **Made for a secure machine.** In Intel TDX not even who runs the program can read the messages, and the contract itself checks Intel's proof. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. Stellar checked Intel's proof of it: [its program allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [its key registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). Our public server has never run in one.

## Built on Lathra

<img src="docs/shots/auction.webp" width="800" alt="The sealed auction while it waits for the draw: your own bid of 12 XLM, and the two bots' bids behind a curtain">

| | What stays secret | The rules |
|---|---|---|
| [**Sealed auction**](https://lathra-stellar.vercel.app/demos/auction) | Who bid what. The price is the second highest bid: whose it was, and every other bid, is never told | [`auction.rs`](crates/sequencer/src/apps/auction.rs) |
| [**Private perps**](https://lathra-stellar.vercel.app/trade) | Each order until it is matched: XLM with up to 10x, against the Reflector price | [`perps.rs`](crates/sequencer/src/apps/perps.rs) |
| [**Rock paper scissors**](https://lathra-stellar.vercel.app/demos/rps) | Both hands, until both are in | [`rps.rs`](crates/sequencer/src/apps/rps.rs) |

## Try it

**In your browser: https://lathra-stellar.vercel.app.** Nothing to install, no account, only test money. Bots take the other seats, and they are labelled as bots.

**Or on your own computer**, where nothing goes through us. You need [Node 22 or newer](https://nodejs.org) and git.

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm start
```

When it says "Lathra is running" (10 to 25 seconds on our machines), open the link it prints.

> **Neither is attested.** Whoever runs the server can read what the players send, and could run other code than the app it was handed: on our page that is us, on your computer it is you. The SDK only makes them put the app's sha256 into the session's hash on Stellar. Only a secure machine rules out both, and none runs now. [What is real, and what is not](docs/WHAT-IS-REAL.md).

## Proof

Each claim with its transaction on Stellar testnet, all on the contracts that are live now.

| Claim | Transaction |
|---|---|
| **An auction with four wallets, paid in one transaction**: 27.12 / 20 / 12.88 / 20 XLM. The highest and the lowest bid were told to nobody but their bidders | [`fb0a28cc…8e56`](https://stellar.expert/explorer/testnet/tx/fb0a28cc6f773902cc8e8463b4d8ae4a241238ed9c75f27dcaa2982160608e56) |
| **Its result with 0.0000001 XLM too much is refused** (`BadPayouts`) | [`0f333bf3…f6db`](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db) (failed) |
| **And so it is without the post-quantum signature** (`PqSignatureMissing`) | [`6efe51a5…6cc5`](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5) (failed) |
| **The contract took our own secure machine's key**, after it checked Intel's proof of that machine itself | [`459f02ac…8199`](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199) |
| **It paid a round of private perps on that machine's signature**: 98.80 / 101.20 test USDC | [`70d42d63…c72a`](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) |
| **A result signed without such a proof is refused** (`UnknownEnclave`) | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) |

The first three come from our test, with wallets made for it, on a server that is **not attested**. The next two are from our first secure machine, on December 23, which ran private perps only. The second one, on December 25, ran the apps too: [its proof and five payouts](docs/PROOF.md#the-secure-machine-december-25).

**Check it yourself.** `pnpm verify` asks the live contracts, looks up these transactions and runs the unit and contract tests. It sends nothing and needs no keys. The first time it takes a few minutes, because the contract tests need [Rust](https://rustup.rs); without Rust the rest still runs, and it says what it left out. `pnpm proof` checks what the first secure machine left behind.

`pnpm promises` tries what we promise, on our public server and Stellar testnet, with wallets it makes and throws away: one line for each promise with its transaction, in about four minutes.

## More

| | |
|---|---|
| [Build](docs/BUILD.md) | Your own app from an empty folder |
| [SDK](docs/SDK.md) | The five calls, each app's messages, the parts underneath |
| [Architecture](docs/ARCHITECTURE.md) | A session step by step, and what the contract checks |
| [Security](docs/SECURITY.md) | What the operator, the other players and the public can see |
| [What is real, and what is not](docs/WHAT-IS-REAL.md) | Each part with its state, and who checks what |
| [All transactions](docs/PROOF.md) | The longer list, with the code behind each |
| [Comparison](docs/COMPARISON.md) | MagicBlock, SDF's dark pool and others, and what each does better |
| [Built during the hackathon](docs/HISTORY.md) | What was made when, what is shared with our other entries, what is not ours |
| [Contracts and code](docs/CONTRACTS.md) | Addresses, retired versions, the folders of this repository |
| [Run it](docs/RUN.md) · [a secure machine](docs/PHALA.md) | Settings, Docker, a friend, renting an Intel TDX machine |
| [Tests](TESTING.md) | What they show, costs and times |

MIT, Copyright (c) 2026 Nivesh Gajengi.
