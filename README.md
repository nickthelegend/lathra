# Lathra

**Random numbers and secrets for any Stellar app.** *Lathra* is Greek for "in secret".

A contract can't roll dice, and it can't keep a secret: whatever it can see, everybody can see. So fair raffles, sealed bids and private positions don't work on Stellar by themselves. Lathra gives an app both. Stellar checks every random number, and pays out every session.

**On testnet: https://lathra-stellar.vercel.app** · **[Watch the film](https://lathra-stellar-film.vercel.app)** (5 min) · [Get a random number](docs/VRF.md) · [Build a private app in five minutes](docs/BUILD.md)

<img src="docs/shots/random.webp" width="800" alt="A finished draw on Lathra's page: the number, and the three transactions that made it">

## 1. Random numbers, with a proof

```ts
const lathra = await connect(wallet);
const { number, id, txs } = await lathra.random({ min: 1, max: 100 });    // about half a minute
```

From a contract it is two calls, `draw` and `number`. [`examples/raffle`](examples/raffle) is a whole app on them: tickets, a pot, and everybody's money back if no number comes.

**We can't hide a number we don't like. We don't know it either.** Our half is a signature over your request, and it is on Stellar before the other half exists: a [drand](https://drand.love) round that is still to come. From then on anybody can finish the draw. To know a number early or to steer it, somebody needs our key and most of drand's operators, or Stellar validators who hold the ledger's clock back several ledgers in a row.

The contract has no admin, holds no money, and nobody can replace its code or its key. [How it works, what it can't do, and others who do it](docs/VRF.md)

## 2. Private sessions

Two to six players, one stake each, and your own rules. What one of them sends, the others never see, and neither does anybody who reads Stellar. **Your app is three functions in Rust; your page needs five calls:**

```ts
const s = await lathra.open("auction", { players: ["bot", lathra.address, "bot"], stake: 20, params: { item: "One night in the lighthouse" } });
s.on("message", (m) => console.log(m));      // only what your app tells this player
await s.deposit({ bid: "7.5" });             // the stake, and a lock on your bid that can't be changed
const { you, txHash } = await s.settle();    // checked, then paid out on Stellar
```

That is an auction, where the bid goes in with the stake. Every other app talks with the fifth call, `s.send({ … })`.

Three things stand behind a session, each for another part of it:

| | What it does | What it doesn't |
|---|---|---|
| **FHE** [more](docs/FHE.md) | In private perps each trader's position, cost and cash are encrypted numbers. The margin check, the fill, the funding and the liquidation check are calculated on them without opening them | Your order arrives sealed and is opened inside the server to be matched. The key is in the same program: a second lock behind the secure machine, not in place of it. And it is slow |
| **A secure machine** [more](docs/ARCHITECTURE.md) | In Intel TDX not even who runs the program can read the messages. The contract checks Intel's proof of the exact program itself, before it takes that machine's key | Our public server is not one |
| **A zero-knowledge proof** [more](docs/ZK.md) | In the auction the contract pays only on a proof that the highest bid won and the price is the second highest. The other bids stay hidden, and nobody's signature stands in for the proof | It covers the auction only, and who makes the proof still sees the bids |

On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. The auction with a proof was not in it.

## What else your app gets

- **Sealed messages.** What a player sends is encrypted in their browser and filled up to one size, so that its length tells nothing (over 1,792 bytes it takes two or three pieces of that size). What your app answers comes back [the same way](docs/SECURITY.md#what-stays-public).
- **No server of yours.** Hand in one wasm file and it is live. Its address is its sha256, so everybody knows which code was agreed on. That our server runs it is our word: it is not attested.
- **Your rules decide who sees what.** Only what your code names goes out, and only to whom it names. It has no other way out: no network, no disk, no clock.
- **Luck nobody can choose,** inside a session: a secret committed on Stellar before the start, hashed with a drand number that did not exist yet. Your SDK checks both with every result. That the app then kept to it, only a secure machine proves: a server without one could still sign another winner.
- **One settlement, signed twice:** ed25519 and the post-quantum ML-DSA-65. The contract checks both, and that the payouts are exactly the pot.
- **You get paid with the laptop closed,** if somebody hands in the result in time. Anybody can, and it pays everybody. If nobody does, anybody can send every stake back. Our practice server saves the signed result or proof for auctions, sealed tenders and rock paper scissors. It retries payment after a restart while the contract still accepts it. The SDK can also send stakes back without the server.
- **You pay only what you agreed to.** Before a deposit the SDK compares the app, the stake, the players, the time and the price feed with what you asked for, and with the session on Stellar.
- **Prices from the Reflector oracle,** which the contract reads again itself.
- **Nobody can change the contracts' code,** not even we: they have no function for it. In the one for secure machines our key decides which program counts as ours; it can't move money. The random numbers, drand's rounds, the proven auction and the open tender have no admin at all.

## Built on Lathra

<img src="docs/shots/auction.webp" width="800" alt="The sealed auction while it waits for the draw: your own bid of 12 XLM, and the two bots' bids behind a curtain">

| | What it needs from Lathra | The code |
|---|---|---|
| [**Raffle**](https://lathra-stellar.vercel.app/random) | One random number | [`examples/raffle`](examples/raffle) |
| [**Bots bid for a job**](https://lathra-stellar.vercel.app/demos/agents) | Three simple bots of ours, not AI, offer random prices in secret, the lowest is paid, and the two losing offers are told to nobody. A random number picks who checks the work. Pull the curtain at any step to see its data | [`Agents.tsx`](apps/web/src/pages/Agents.tsx), and [the test that looks for the losing offers](packages/sdk/test/testnet/agents.testnet.test.ts) |
| [**Sealed auction**](https://lathra-stellar.vercel.app/demos/auction) | Bids stay sealed. The price is the second highest bid; the winner's and the lower ones are never told. We don't say whose the price was, but with two or three bidders somebody can work it out | [`auction.rs`](crates/sequencer/src/apps/auction.rs) and [its contract](contracts/proven-auction/src/lib.rs) |
| [**Private perps**](https://lathra-stellar.vercel.app/trade) | Each order stays secret until it is matched: XLM with up to 10x, against the Reflector price. In an encrypted round you see what the server holds next to what you see | [`perps.rs`](crates/sequencer/src/apps/perps.rs) |
| [**Sealed tender**](https://lathra-stellar.vercel.app/demos/tender) | A school needs 200 chairs. The lowest offer wins, and the others are never told. Our server signs who was lowest; no proof shows it | [`examples/tender`](examples/tender), handed in like yours |
| [**Open tender**](docs/OPEN-TENDER.md) | Prices stay sealed until a drand round. Then everyone can read them. Stellar checks each opening and pays the lowest eligible price | [Contract](contracts/open-tender) · [Demo](https://lathra-stellar.vercel.app/demos/open-tender) |
| [**Rock paper scissors**](https://lathra-stellar.vercel.app/demos/rps) | Both hands stay secret until both are in | [`rps.rs`](crates/sequencer/src/apps/rps.rs) |

## Try it

**In your browser: https://lathra-stellar.vercel.app.** Nothing to install, no account, only test money. Bots or test wallets of ours take the other seats, and they are labelled.

**Open tender: https://lathra-stellar.vercel.app/demos/open-tender.** Takes about three minutes: the bids open with a public drand round, not when we say so. It sends no bids to our server. In a clone, after `pnpm install`, `pnpm exec tsx scripts/open-tender.ts` runs the same contract on Stellar testnet. [Rules, assumptions and receipts](docs/OPEN-TENDER.md)

[Explorer](https://lathra-stellar.vercel.app/explorer?tab=txs) combines the dated runs saved in this repository with recent events from the session, auction, beacon and draw contracts. Search by transaction hash or draw id. The RPC keeps a limited history, and some contracts, including the open tender, publish no events.

**Or try to cheat: https://lathra-stellar.vercel.app/cheat.** Name another winner, change a price, flip a bit of a random number's proof, take the pot. Stellar refuses each while you watch, and you get the failed transaction.

**Or on your own computer.** Every session then runs on it. Only random numbers still come from our server, because the contract takes the proofs of one key, ours. You need [Node 22 or newer](https://nodejs.org) and git.

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm start
```

When it says "Lathra is running" (10 to 25 seconds on our machines), open the link it prints. `pnpm start:encrypted` does the same with encrypted accounts.

> **Neither is attested.** Whoever runs the server can read what the players send, and could run other code than the app it was handed: on our page that is us, on your computer it is you. The SDK only makes them put the app's sha256 into the session's hash on Stellar. Only a secure machine rules out both, and none runs now. [What is real, and what is not](docs/WHAT-IS-REAL.md).

## Proof

Each claim with its transaction on Stellar testnet, all on the contracts that are live now.

| Claim | Transaction |
|---|---|
| **A raffle's number, in three steps**: the draw, our proof, drand's half | [`4a8c8d41…7e7d`](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d) · [`28d206b6…3e41`](https://stellar.expert/explorer/testnet/tx/28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41) · [`da29fa22…9cb5`](https://stellar.expert/explorer/testnet/tx/da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5) |
| **It pays its winner**: 50 XLM | [`73600d36…fba0`](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0) |
| **The contract took our secure machine's keys**, after it checked Intel's proof of that machine itself | [`a18e84ea…8c21`](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) |
| **It paid a round of private perps from that machine, calculated on encrypted accounts**: 98.57 / 101.43 test USDC | [`f669a34a…d4ad`](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad) |
| **And an app somebody hands in**, our tender | [`b4be45f0…b3e2`](https://stellar.expert/explorer/testnet/tx/b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2) |
| **A result signed without such a proof is refused** (`UnknownEnclave`) | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) |
| **An auction pays on its zero-knowledge proof**: bidder 2 of 5 won and paid 8.1 XLM, the second highest bid | [`3c0cd247…f2b0`](https://stellar.expert/explorer/testnet/tx/3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0) |
| **The same proof with another winner is refused** (`ProofRefused`) | [`43a11348…9011`](https://stellar.expert/explorer/testnet/tx/43a11348fdd1dc20556ca557b88a40d3d6b996b28a0a9f97229382058ac89011) (failed) |
| **A payout with 0.0000001 XLM too much is refused** (`BadPayouts`) | [`0f333bf3…f6db`](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db) (failed) |
| **And so is one without the post-quantum signature** (`PqSignatureMissing`) | [`6efe51a5…6cc5`](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5) (failed) |

All players in them are wallets of ours, made for these tests. [All transactions, with the code behind each](docs/PROOF.md).

**Check it yourself.** `pnpm verify` asks the live contracts, looks up these transactions and runs the unit and contract tests. It sends nothing and needs no keys. The first time it takes a few minutes, because the contract tests need [Rust](https://rustup.rs); without Rust the rest still runs, and it says what it left out. `pnpm proof` checks what the first secure machine left behind.

`pnpm promises` tries what we promise, on our public server and Stellar testnet, with wallets it makes and throws away: one line for each promise with its transaction.

## More

| | |
|---|---|
| [Random numbers](docs/VRF.md) | The VRF from a page and from a contract, its limits and its rivals |
| [Encrypted accounts](docs/FHE.md) | What is calculated under FHE, what is opened, how long it takes |
| [The auction's proof](docs/ZK.md) | What it shows, what it hides, and how its key was made |
| [Build](docs/BUILD.md) | Your own private app from an empty folder |
| [SDK](docs/SDK.md) | Every call, each app's messages, the parts underneath |
| [AI agents](docs/MCP.md) | An MCP server with a throwaway wallet: draw and check a number, bid, open a tender, get paid |
| [Architecture](docs/ARCHITECTURE.md) | A session step by step, and what the contract checks |
| [Security](docs/SECURITY.md) | What the operator, the other players and the public can see |
| [What is real, and what is not](docs/WHAT-IS-REAL.md) | Each part with its state, and who checks what |
| [Comparison](docs/COMPARISON.md) | Stellar VRF, MagicBlock, SDF's dark pool and others, and what each does better |
| [Built during the hackathon](docs/HISTORY.md) | What was made when, what is shared with our other entries, what is not ours |
| [Contracts and code](docs/CONTRACTS.md) | Addresses, retired versions, the folders of this repository |
| [Run it](docs/RUN.md) · [a secure machine](docs/PHALA.md) | Settings, Docker, a friend, renting an Intel TDX machine |
| [Tests](TESTING.md) | What they show, costs and times |

No audit. Test money only. MIT, Copyright (c) 2026 Nivesh Gajengi.
