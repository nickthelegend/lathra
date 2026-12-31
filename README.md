# Lathra
[![CI](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml) [![Security scan](https://github.com/nickthelegend/lathra/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/nickthelegend/lathra/actions/workflows/codeql.yml) [![573 tests](https://img.shields.io/badge/tests-573-blue)](#tests) [![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-5746ad)](docs/CONTRACTS.md) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Random numbers and secrets for any Stellar app.** *Lathra* is Greek for "in secret".

A contract can't roll dice, and it can't keep a secret: whatever it can see, everybody can see. So fair raffles, sealed bids and private positions don't work on Stellar by themselves. Lathra gives an app both. Stellar checks every random number, and pays out or refunds every session.

**On testnet: https://lathra-stellar.vercel.app** · **[Watch the film](https://lathra-stellar-film.vercel.app)** (5 min) · [Get a random number](docs/VRF.md) · [Build a private app in five minutes](docs/BUILD.md)

## For judges

| | |
|---|---|
| Try it | Open [Random](https://lathra-stellar.vercel.app/random) and press **Draw 1 to 100**. It takes about half a minute and needs no wallet of your own or real money. Then [an encrypted round](https://lathra-stellar.vercel.app/trade/encrypted), about four minutes: the page shows the ciphertexts that the server calculates on. |
| Watch it | [Watch the five-minute film](https://lathra-stellar-film.vercel.app). |
| What runs on Stellar | We deployed [seven testnet contracts](docs/CONTRACTS.md#contracts-on-stellar-testnet), counting both hubs and the raffle. Start with the [VRF](https://stellar.expert/explorer/testnet/contract/CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ). |
| Working tests | [573 tests](#tests) across Rust, circuit, TypeScript and testnet runs, including [81 on testnet](TESTING.md#counts-updated-dec-31-2026). Run `pnpm verify --all` for the core suites with Rust, then see [CI](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml) and [TESTING.md](TESTING.md) for the rest. |
| Proof | Run `pnpm verify --live` to check every transaction in the [proof table](#proof) and [full list](docs/PROOF.md), including expected failures. |
| Innovation | The [draw contract](docs/VRF.md) checks our signature before choosing a future drand round. The [auction contract](docs/ZK.md) checks a proof of the winner and price without publishing the bid list. |
| Who needs it | Teams on Stellar who build a [raffle](examples/raffle), a [sealed tender](examples/tender) or a [private trading session](docs/FHE.md). [Why they can't do it with Stellar alone](#who-needs-it). |
| Not real yet | Test money, no audit. The [unattested public server](docs/WHAT-IS-REAL.md) can read inputs, and the [auction setup](docs/ZK.md#the-proofs-key) depends on us discarding secret material. |
| Built since December 14 | History starts on [December 17, 2026](https://github.com/nickthelegend/lathra/commit/c582bec) with about 590 commits up to December 31. We [reused](docs/HISTORY.md) motion helpers from Daka, fee and top-up code from Orak, and third-party libraries and samples. |

<img src="docs/shots/random.webp" width="800" alt="A finished draw on Lathra's page: the number, and the three transactions that made it">

## Who needs it

- **The gap.** Stellar's contracts have a random number generator, and [its own documentation](https://docs.rs/soroban-sdk/latest/soroban_sdk/prng/index.html) warns about it: validators control the seed, and the seed is public as soon as a ledger is nominated. Secrets have no place at all, because everybody can read what a contract stores.
- **Who feels it.** A team that runs a raffle, a mint with rare pieces, a card game, an auction or a tender. Today they ask people to trust their server, or build the cryptography themselves.
- **What they get.** One SDK, [`npm install @lathra/sdk`](https://www.npmjs.com/package/@lathra/sdk). A number takes one call and half a minute, a private session takes five calls, and Stellar checks the result before money moves. An AI agent can use both through [MCP](docs/MCP.md).
- **How it could earn.** A small fee for each draw and each private session. Today Lathra takes none.
- **Where it stands.** On testnet, with our own demos and test wallets. We know of no outside project that uses it yet.

## 1. Random numbers, with a proof

```ts
const lathra = await connect(wallet);
const { number, id, txs } = await lathra.random({ min: 1, max: 100 });    // about half a minute
```

From a contract it is two calls, `draw` and `number`. [`examples/raffle`](examples/raffle) is a whole app on them: tickets, a pot, and per-ticket refunds after timeout if no number comes.

**We can't hide a number we don't like. We don't know it either.** Our half is a signature over your request, and Stellar checks it before the other half exists: a [drand](https://drand.love) round that is still to come. We can refuse to sign, but only while nobody knows the number. After that anybody can finish the draw. To know a number early or to steer it, somebody needs our key and most of drand's operators, or a ledger clock that runs late ([how late](docs/VRF.md)).

The contract has no admin, holds no money, and nobody can replace its code or its key. [How it works, what it can't do, and others who do it](docs/VRF.md)

## 2. Private sessions

Two to six players, one stake each, and your own rules. What one of them sends, the others see only if your rules say so, and nobody reads it on Stellar. Our public server is not attested, so it could. **Your app is three functions in Rust; your page needs five calls:**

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
| **FHE** [more](docs/FHE.md) | In encrypted perps rounds each trader's position, cost and cash are encrypted numbers. The margin check, the fill, the funding and the liquidation check are calculated on them without opening them. [Played on the live page on December 31, and paid](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f) | Your order arrives sealed and is opened inside the server to be matched. The key is in the same program: a second lock behind the secure machine, not in place of it. And it is slow |
| **A secure machine** [more](docs/ARCHITECTURE.md) | In Intel TDX not even who runs the program can read the messages. The contract checks Intel's proof of the program itself, before it takes that machine's key | Our public server is not attested. You still trust the allowed program, Intel and [off-chain checks](docs/SECURITY.md) |
| **A zero-knowledge proof** [more](docs/ZK.md) | In the default auction the contract verifies the winner and price against committed bids and the reserve | The prover sees the bids. We ran the setup ourselves. A [signed auction](docs/SDK.md#auction) has no such proof |

On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. The auction with a proof was not in it.

## What else your app gets

- **Sealed messages.** The browser encrypts messages in fixed-size pieces. A message over 1,792 bytes takes two or three pieces, so an observer can learn a size range. [What stays public](docs/SECURITY.md#what-stays-public)
- **No server of yours.** Hand in one wasm file and it is live. Its address includes its SHA-256 hash, so everybody knows which code was agreed on. That our server runs it is our word: it is not attested.
- **Your rules decide who sees what.** Only what your code names goes out, and only to whom it names. It has no other way out: no network, no disk, no clock.
- **Session randomness.** For signed sessions the server commits to a secret on Stellar, then hashes it with a drand number. The SDK checks the result before submitting it. An unattested server can ignore the draw and sign another winner.
- **SessionHub settlement, signed twice:** ed25519 and the post-quantum ML-DSA-65. The contract checks both, and that the payouts are exactly the pot.
- **Settlement with the laptop closed.** Anybody can submit the result in time or request refunds after timeout. A proven auction records unpaid amounts for [later claims](docs/SDK.md#auction). Our practice server saves the signed result or proof for auctions, our sealed tender and rock paper scissors. It retries payment after a restart while the contract still accepts it. A crash before the result is saved can still lead to a refund. The SDK can request it without the server.
- **You pay only what you agreed to.** Before a deposit the SDK compares the app, the stake, the players, the time and the price feed with what you asked for, and with the session on Stellar.
- **Reflector prices for perps.** The hub checks the signed price at its timestamp. It does not require the latest record.
- **Nobody can change the contracts' code,** not even we: they have no function for it. The attested hub admin can approve programs and revoke keys. It cannot withdraw stakes directly, but an approved program can sign unfair payouts. The random numbers, drand's rounds, the proven auction and the open tender have no admin at all.

## Built on Lathra

<img src="docs/shots/auction.webp" width="800" alt="The sealed auction while it waits for the draw: your own bid of 12 XLM, and the two bots' bids behind a curtain">

| | What it needs from Lathra | The code |
|---|---|---|
| [**Raffle**](https://lathra-stellar.vercel.app/random) | One random number. The page shows a recorded raffle alongside the live draw | [`examples/raffle`](examples/raffle) |
| [**Bots bid for a job**](https://lathra-stellar.vercel.app/demos/agents) | Three simple bots of ours, not AI, offer random prices in secret, the lowest is paid, and the page gets neither losing offer. A draw names a checker. It does not verify delivery. Pull the curtain at any step to see its data | [`Agents.tsx`](apps/web/src/pages/Agents.tsx), and [the test that looks for the losing offers](packages/sdk/test/testnet/agents.testnet.test.ts) |
| [**Sealed auction**](https://lathra-stellar.vercel.app/demos/auction) | Bids stay sealed from the other bidders and from everybody who reads Stellar. Our server can read them. The public price is the second highest bid or the reserve. With few bidders the price can identify a losing bid | [`auction.rs`](crates/sequencer/src/apps/auction.rs) and [its contract](contracts/proven-auction/src/lib.rs) |
| [**Private perps**](https://lathra-stellar.vercel.app/trade) | Other traders can't see an order before it is matched; the server opens it for that. XLM with up to 10x, against the Reflector price. In an encrypted round you see what the server holds next to what you see | [`perps.rs`](crates/sequencer/src/apps/perps.rs) |
| [**Sealed tender**](https://lathra-stellar.vercel.app/demos/tender) | A school needs 200 chairs. The lowest offer wins, and the server sees all offers but publishes no losing prices. Our server signs who was lowest; no proof shows it | [`examples/tender`](examples/tender), handed in like yours |
| [**Open tender**](docs/OPEN-TENDER.md) | Prices stay sealed until a drand round. Then everyone can read them. Stellar checks each opening and pays the lowest eligible price | [Contract](contracts/open-tender) · [Demo](https://lathra-stellar.vercel.app/demos/open-tender) |
| [**Rock paper scissors**](https://lathra-stellar.vercel.app/demos/rps) | Both hands stay secret until both are in | [`rps.rs`](crates/sequencer/src/apps/rps.rs) |

## Try it

**In your browser: https://lathra-stellar.vercel.app.** Nothing to install, no account, only test money. Bots or test wallets of ours take the other seats, and they are labelled.

**Open tender: https://lathra-stellar.vercel.app/demos/open-tender.** Takes about three minutes: the bids open with a public drand round, not when we say so. It sends no bids to our server. In a clone, after `pnpm install`, `pnpm exec tsx scripts/open-tender.ts` runs the same contract on Stellar testnet. [Rules, assumptions and receipts](docs/OPEN-TENDER.md)

[Explorer](https://lathra-stellar.vercel.app/explorer?tab=txs) combines the dated runs saved in this repository with recent events from the session, auction, beacon and draw contracts. Search by transaction hash or draw id. The RPC keeps a limited history, and some contracts, including the open tender, publish no events.

**Or try to cheat: https://lathra-stellar.vercel.app/cheat.** Name another winner, change a price, flip a proof bit, substitute a drand round or try to take the pot. Stellar refuses each while you watch, and you get the failed transaction.

**Or on your own computer.** The session server runs locally. Draws still use our signing service. You need network access to testnet and drand, [Node 22 or newer](https://nodejs.org) and git.

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm start
```

When it says "Lathra is running" (10 to 25 seconds on our machines), open the link it prints. `pnpm start:encrypted` does the same with encrypted accounts.

> **Neither is attested.** Whoever runs the server can read what the players send, and could run other code than the app it was handed: on our page that is us, on your computer it is you. The SDK only makes them put the app's sha256 into the session's hash on Stellar. No attested machine runs now. Even with one, you must trust the approved program. [What is real, and what is not](docs/WHAT-IS-REAL.md).

## Proof

These testnet transactions use the [current deployments](docs/CONTRACTS.md). The ledger records payouts. The [run log](deployments/testnet-runs.jsonl) describes the off-chain calculations.

| Claim | Transaction |
|---|---|
| **A raffle's number, in three steps**: the draw, our proof, drand's half | [`4a8c8d41…7e7d`](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d) · [`28d206b6…3e41`](https://stellar.expert/explorer/testnet/tx/28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41) · [`da29fa22…9cb5`](https://stellar.expert/explorer/testnet/tx/da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5) |
| **It pays its winner**: 50 XLM | [`73600d36…fba0`](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0) |
| **The contract took our secure machine's keys**, after it checked Intel's proof of that machine itself | [`a18e84ea…8c21`](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) |
| **It paid a round of private perps from that machine, calculated on encrypted accounts**: 98.573 / 101.427 test USDC | [`f669a34a…d4ad`](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad) |
| **And an app somebody hands in**, our tender | [`b4be45f0…b3e2`](https://stellar.expert/explorer/testnet/tx/b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2) |
| **The attested hub refuses an unregistered signing key** (`UnknownEnclave`) | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) |
| **An auction pays on its zero-knowledge proof**: bidder 2 of 5 won and paid 8.1 XLM, the second highest bid | [`3c0cd247…f2b0`](https://stellar.expert/explorer/testnet/tx/3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0) |
| **The same proof with another winner is refused** (`ProofRefused`) | [`43a11348…9011`](https://stellar.expert/explorer/testnet/tx/43a11348fdd1dc20556ca557b88a40d3d6b996b28a0a9f97229382058ac89011) (failed) |
| **A payout with 0.0000001 XLM too much is refused** (`BadPayouts`) | [`0f333bf3…f6db`](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db) (failed) |
| **And so is one without the post-quantum signature** (`PqSignatureMissing`) | [`6efe51a5…6cc5`](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5) (failed) |

We controlled all the test wallets in these runs. [More transactions and the code behind them](docs/PROOF.md).

**Check it yourself.** `pnpm verify` asks the live contracts, looks up these transactions and runs the unit and contract tests. It sends nothing and needs no keys. The first time it takes a few minutes, because the contract tests need [Rust](https://rustup.rs); without Rust the rest still runs, and it says what it left out. `pnpm proof` checks what the first secure machine left behind.

`pnpm promises` tries 21 of our promises live, on the public server and testnet, with wallets it makes and throws away: one line for each, with its transaction. On December 31 it kept 20 in 223 seconds. The other one needs a secure machine, and none runs now.

## Tests

[TESTING.md](TESTING.md#counts-updated-dec-31-2026) records **573 tests** across separate runs. No single command runs them all.

On every push to main, and once a week, a [security scan](.github/workflows/codeql.yml) (GitHub's CodeQL) reads the TypeScript, the Rust and the workflows. A serious finding fails it until somebody has read it and [written down why it is fine](.github/scan/reviewed.json). It is a scanner, not an audit.

| Suite | Tests | Command | What it checks |
|---|---:|---|---|
| Open tender, beacon, attested hub, proven auction, VRF | 10 + 13 + 41 + 24 + 17 | `pnpm test:contracts` | Openings, rounds, quotes, payouts and draws |
| Practice hub and raffle | 5 + 27 | `pnpm verify` with Rust | Practice keys and ticket refunds |
| Engine, prover, app library, verifier | 99 + 4 + 3 + 13 | `pnpm verify --all` with Rust | Session rules, proofs, app messages and quotes |
| Sealed tender | 2 | `cd examples/tender && cargo test` | Offers and payouts |
| Auction circuit and key | 24 | `node --test circuits/test/circuit.test.mjs circuits/test/key.test.mjs` | Bid rules and key consistency |
| SDK, bots, MCP | 109 + 15 + 10 | `pnpm test` | Wallets, retries and agent tools |
| Visitor, ports, waits, page text, routing | 4 + 5 + 3 + 17 + 10 | `pnpm test` | Links, timeouts and session state |
| Machine registration | 10 | `pnpm exec vitest run deploy/phala` | Boot records |
| Startup and gate | 4 + 23 | `pnpm test:start` | Port conflicts and access controls |
| SDK on testnet | 65 + 3 + 3 + 2 + 1 | `pnpm test:testnet` | Sessions, draws, refusals, bots and encrypted totals |
| MCP on testnet | 5 | `pnpm --filter @lathra/mcp test:testnet` | Agent transactions |
| Recovery on testnet | 1 + 1 | `pnpm exec vitest run scripts/test/payout.testnet.test.ts scripts/test/open-reload.testnet.test.ts` | Server restart and tab reload |

[CI](.github/workflows/ci.yml) runs contract, raffle, engine, verifier, example, circuit, registration and TypeScript checks on each push to `main`. Live suites send testnet transactions and need [different server settings](TESTING.md). One case needs the deployer's identity.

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
