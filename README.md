# Lathra
[![CI](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml) [![Security scan](https://github.com/nickthelegend/lathra/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/nickthelegend/lathra/actions/workflows/codeql.yml) [![591 tests](https://img.shields.io/badge/tests-591-blue)](#tests) [![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-5746ad)](docs/CONTRACTS.md) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Privacy infrastructure for Stellar.** *Lathra* is Greek for "in secret".

Everything on Stellar is public. Lathra gives Stellar apps encrypted accounts, sealed inputs, a secure machine, zero-knowledge proofs and random numbers that Stellar checks, through one SDK.

**New here:** a server that calculates on encrypted accounts, and Soroban contracts that check Intel's proof of a secure machine and pay an auction only on a zero-knowledge proof. [The transactions](#proof) · [What is not real yet](#what-isnt-real-yet)

**[Open it on testnet](https://lathra-stellar.vercel.app)** · **[Run code on encrypted numbers](https://lathra-stellar.vercel.app/fhe)** · [See an encrypted round](https://lathra-stellar.vercel.app/trade/encrypted/last) · [Watch the film](https://lathra-stellar-film.vercel.app) · [Build on it](docs/BUILD.md) · [npm](https://www.npmjs.com/package/@lathra/sdk)

## What it is

Lathra is infrastructure: other apps are built on it. Your app calls the SDK, Lathra does the private part, and contracts on Stellar hold the money, check the result and pay.

```mermaid
flowchart LR
  app["Your app"] --> sdk["Lathra SDK<br/>seals every message"]
  subgraph lathra["Lathra"]
    fhe["FHE<br/>code on encrypted numbers"]
    tee["Secure machine<br/>Intel TDX"]
    zk["Zero-knowledge<br/>the auction's winner is proven"]
    rnd["Random numbers<br/>with a proof"]
  end
  sdk --> lathra
  lathra --> stellar["Contracts on Stellar<br/>check the result and pay"]
```

| Block | What your app gets | More |
|---|---|---|
| **FHE** | Code that runs on encrypted numbers, and accounts that stay encrypted while the server calculates on them | [1](#1-accounts-that-stay-encrypted-fhe) |
| **Secure machine** | A machine built to keep out even whoever rents it. A contract on Stellar checks Intel's proof of it. It ran on December 25, and none runs now | [2](#2-a-secure-machine-that-stellar-checks-tee) |
| **Zero-knowledge** | An auction whose winner and price the contract accepts only with a proof. The list of bids is never published | [3](#3-a-winner-that-is-proven-zero-knowledge) |
| **Random numbers** | A number nobody chose, with a proof that Stellar checks | [5](#5-random-numbers) |

Under them, the SDK encrypts every message of a session before it leaves the browser ([4](#4-sealed-inputs-and-a-time-lock)).

## For judges

| | |
|---|---|
| Try it | Open [the FHE editor](https://lathra-stellar.vercel.app/fhe) and press **Run**. Your browser encrypts 4,200 and 900, the engine adds them without opening them, and opens the answer for your signature: 5,100. A few seconds. Change the numbers and run it again. |
| Then play | Play [an encrypted round](https://lathra-stellar.vercel.app/trade/encrypted): press **Start a round**. It takes about four minutes and needs no wallet of your own and no real money. Less time? [The last one is recorded](https://lathra-stellar.vercel.app/trade/encrypted/last). Left is what the trader saw, right is what the server held. |
| Watch it | [The film](https://lathra-stellar-film.vercel.app) |
| What is new here | The server checks margin, fills orders and looks for liquidations [on encrypted accounts](docs/FHE.md). A Soroban contract [checks Intel's proof of a secure machine itself](docs/ARCHITECTURE.md#the-attestation-check-what-runs-on-chain-what-runs-off-chain). The [auction contract](docs/ZK.md) pays only on a proof of the winner and the price. [How it compares with others](docs/COMPARISON.md). |
| What runs on Stellar | [Seven testnet contracts](docs/CONTRACTS.md#contracts-on-stellar-testnet) of ours. Start with the one that pays [the encrypted rounds](https://stellar.expert/explorer/testnet/contract/CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O). |
| Build on it | `npm install @lathra/sdk @stellar/stellar-sdk`, then [your own private app in five minutes](docs/BUILD.md). |
| Working tests | [591 tests](#tests) across Rust, circuit, TypeScript and testnet runs, [81 of them on testnet](TESTING.md#counts-updated-jan-1-2027). [CI](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml) on every push to main, and a [CodeQL scan](.github/workflows/codeql.yml). |
| Proof | `pnpm verify --live` looks up every transaction in the [proof table](#proof) and the [full list](docs/PROOF.md), also those that were sent to fail. |
| Who needs it | Apps on Stellar with [something to hide until it is settled](#who-needs-it): a position, a bid, a price. |
| Not real yet | Testnet, test money, no audit. [What that means, part by part](#what-isnt-real-yet). |
| Built since December 14 | Nothing of Lathra existed before December 14. The history starts on [December 17, 2026](https://github.com/nickthelegend/lathra/commit/c582bec) and has about 600 commits up to December 31. We [reused](docs/HISTORY.md) motion helpers from Daka, fee and top-up code from Orak, and third-party libraries and samples. |

<img src="docs/shots/encrypted.webp" width="800" alt="A recorded encrypted round. Left, what the trader saw: position 2,000 XLM long, cost 215.91 USDC, cash 99.99 USDC. Right, what the server held for the same three numbers: ciphertexts of 526,872 bytes each">

A round we played against our own bot on December 30, as the page recorded it. [Stellar paid it out](https://stellar.expert/explorer/testnet/tx/05a959d9f88a40066dc24868eb4755f0fb069f60475abc846d3fe05b6fcd3623).

## 1. Accounts that stay encrypted (FHE)

### Your own code on encrypted numbers

```ts
const salary = await fhe.encrypt(4200);          // in your browser
const bonus  = await fhe.encrypt(900);
const total  = await fhe.add(salary, bonus);     // at the engine, still encrypted
await fhe.decrypt(total);                        // you sign, and read 5100
```

| | What it does | Its key |
|---|---|---|
| **You** | Encrypt in your browser, and sign to see one result | The engine's public key, which only encrypts |
| **The relayer** | Carries sealed bytes | None |
| **The engine** | Adds, subtracts, multiplies and compares the ciphertexts. Opens one result, for your signature, and seals it to your browser | The decryption key |

[<img src="docs/shots/fhe.webp" width="800" alt="The FHE editor after a run on January 1. Left, twelve lines of code with the time each took and the answer 5100. Right, three columns: you with 4,200, 900 and 5,100, the relayer and the engine with encrypted bytes only">](https://lathra-stellar.vercel.app/fhe)

On our public server the engine is ours, so we hold that key. [A secure machine](#2-a-secure-machine-that-stellar-checks-tee) is built to keep it from us too. From your own code: `@lathra/sdk/fhe`, in the package from 0.5.1 on, and [an example](examples/fhe/README.md) that runs from this repository. [What each of the three knows](docs/FHE.md#fhe-in-code)

### Private perps on encrypted accounts

In private perps each trader has an account of three numbers: position, cost and cash. In an encrypted round each of them is a ciphertext. The server calculates on the ciphertexts without opening them. That is fully homomorphic encryption, FHE, with [Zama's library](https://github.com/zama-ai/tfhe-rs).

| On encrypted numbers | What is opened |
|---|---|
| The margin check: may this order be placed? | The yes or no |
| The fill, and the funding | Nothing |
| The liquidation check | The yes or no. If it is yes, all positions, to find who takes it over |
| After a match, and at the end | Your own account for you, then both final amounts, which Stellar pays |

- **Your order is not under FHE.** It arrives sealed and is opened inside the server to be matched. What stays encrypted is the account it changes.
- **What you win in any session** can be added to an encrypted total of yours. Only you can have it opened. The payout itself stays public. [How](docs/FHE.md#what-a-player-has-won)
- **It is slow.** A match takes about one and a half to two and a half minutes on our public server. [Measured](docs/FHE.md#how-long-a-match-takes)

**Proof:** [a round played on the live page on December 31, and paid](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f). [The code](crates/sequencer/src/fhe.rs) · [How it works](docs/FHE.md)

## 2. A secure machine that Stellar checks (TEE)

Lathra's engine can run in an Intel TDX machine. It is built to keep the messages and the keys from everybody outside, also from whoever rents it. That rests on Intel's hardware. Before the strict contract takes that machine's signing key, it checks Intel's proof of the exact program that runs there. It does that itself, in Soroban.

On December 25 Lathra ran in a real one for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted, and none runs now.

**Proof:** [the contract takes its keys](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) · [the encrypted round it paid](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad). [The code](contracts/session-hub/src/dcap.rs) · [What is checked where](docs/ARCHITECTURE.md#the-attestation-check-what-runs-on-chain-what-runs-off-chain) · [Rent one yourself](docs/PHALA.md)

## 3. A winner that is proven (zero-knowledge)

In the sealed auction every bidder locks a bid on Stellar. The contract pays only on a Groth16 proof that the winner and the price follow from those locked bids and the reserve. No signature stands in for that proof, ours included. The list of bids is never published. The price is the second highest bid or the reserve, and with two or three bidders somebody can work out whose bid it was.

**Proof:** [an auction paid on its proof](https://stellar.expert/explorer/testnet/tx/3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0). [The circuit](circuits/auction.circom) · [The contract](contracts/proven-auction/src/lib.rs) · [How it works](docs/ZK.md)

## 4. Sealed inputs and a time lock

**Every message is sealed in the browser,** in pieces of one size. Your app's rules decide who is told what. On Stellar it is never readable. [What stays public](docs/SECURITY.md#what-stays-public)

**The open tender seals offers to the future.** Each offer is encrypted to a [drand](https://drand.love) round that is still to come. Until then no key exists, so we can't open it early either. No server of ours is involved. That rests on drand's network. After the round everybody can read every price, and the contract checks each opening and pays the lowest one within the budget.

**Proof:** [an offer is sealed](https://stellar.expert/explorer/testnet/tx/376165ceff7b1f8d42264a593a00e29fc70864d6fd08af38b971ca6172c77321) · [the lowest one is paid](https://stellar.expert/explorer/testnet/tx/0cea7fc141de029ae201b974f8ef4263a4a38ca4614f551615f3ea5f6cf306f6). [The contract](contracts/open-tender/src/lib.rs) · [Rules and assumptions](docs/OPEN-TENDER.md)

## 5. Random numbers

```ts
const { number } = await lathra.random({ min: 1, max: 100 });    // about half a minute
```

From a contract it is two calls, `draw` and `number`. Our half is a signature over your request, and the contract checks it before the other half exists: a drand round that is still to come. So we don't know the number when we sign, and after that we can't hold it back. To know it early or to steer it, somebody needs our key and most of drand's operators, or a ledger clock that [runs late](docs/VRF.md#what-it-does-not-do).

The contract has no admin, holds no money, and nobody can replace its code or its key.

**Proof:** [a raffle pays 50 XLM on such a number](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0). [The raffle](examples/raffle) · [The contract](contracts/vrf/src/lib.rs) · [How it works, and others who do it](docs/VRF.md)

## 6. Build your own app

```sh
npm install @lathra/sdk @stellar/stellar-sdk
```

**Your page needs five calls:** `open`, `on`, `deposit`, `send`, `settle`. This is a sealed auction, where the bid goes in with the stake:

```ts
const lathra = await connect(wallet);
const s = await lathra.open("auction", { players: ["bot", lathra.address, "bot"], stake: 20, params: { item: "One night in the lighthouse" } });
s.on("message", (m) => console.log(m));      // only what the app tells this player
await s.deposit({ bid: "7.5" });             // the stake, and a lock on your bid that can't be changed
const { you, txHash } = await s.settle();    // checked, then paid out on Stellar
```

**Your own app is three functions in Rust:** how it opens, what a message does, how it ends. Hand it in as one wasm file and it is live. Its address carries the file's sha256, so everybody knows which code was agreed on. You run no server and write no contract. [Five minutes, from an empty folder](docs/BUILD.md)

What every app gets with it:

- **Two to six players,** one stake each, held by a contract. Payouts go only to them and have to add up to the pot.
- **Two signatures on every signed result,** ed25519 and the post-quantum ML-DSA-65. The contract checks both.
- **Settlement with the laptop closed.** Anybody can send a finished result. If none comes in time, anybody can send every stake back. [When a result can be lost](docs/SDK.md#5-settle)
- **You pay only what you agreed to.** Before a deposit the SDK compares the app, the stake, the players and the time with what you asked for, and with the session on Stellar.
- **No way out for an app.** It has no network, no disk and no clock. What its rules name is all that leaves it.
- **Tools for AI agents.** [An MCP server](docs/MCP.md) gives an agent a throwaway wallet and twelve tools: bid, open a tender, get paid, draw a number.

## Built on Lathra

These are our demos. They show what the blocks are for. Bots and test wallets of ours take the other seats, and they are labelled.

<img src="docs/shots/auction.webp" width="800" alt="The sealed auction while it waits for the draw: your own bid of 12 XLM, and the two bots' bids behind a curtain">

| | What it needs from Lathra | The code |
|---|---|---|
| [**Encrypted perps**](https://lathra-stellar.vercel.app/trade/encrypted) | Accounts under FHE, sealed orders. XLM with up to 10x, against the Reflector price. A quick round keeps the accounts as plain numbers and matches at once | [`perps.rs`](crates/sequencer/src/apps/perps.rs), [`fhe.rs`](crates/sequencer/src/fhe.rs) |
| [**Sealed auction**](https://lathra-stellar.vercel.app/demos/auction) | Sealed bids and a zero-knowledge proof of the winner and the price | [`auction.circom`](circuits/auction.circom) and [its contract](contracts/proven-auction/src/lib.rs) |
| [**Open tender**](https://lathra-stellar.vercel.app/demos/open-tender) | The time lock. Nobody reads a price before the drand round, then everybody does | [Contract](contracts/open-tender) and [rules](docs/OPEN-TENDER.md) |
| [**Bots bid for a job**](https://lathra-stellar.vercel.app/demos/agents) | Sealed offers. Three simple bots, not AI, offer random prices, the lowest is paid, and the page gets neither losing offer | [`Agents.tsx`](apps/web/src/pages/Agents.tsx), and [the test that looks for the losing offers](packages/sdk/test/testnet/agents.testnet.test.ts) |
| [**Sealed tender**](https://lathra-stellar.vercel.app/demos/tender) | An app handed in as a file, like yours. The lowest offer wins, no losing price is published, and our server signs who was lowest | [`examples/tender`](examples/tender) |
| [**Rock paper scissors**](https://lathra-stellar.vercel.app/demos/rps) | Both hands stay sealed until both are in | [`rps.rs`](crates/sequencer/src/apps/rps.rs) |
| [**Raffle**](https://lathra-stellar.vercel.app/random) | One random number. The page shows a recorded raffle beside the live draw | [`examples/raffle`](examples/raffle) |

## Who needs it

- **The gap.** Everybody can read what a contract stores. So a position, a bid or a price is public while others can still act on it. In March 2025 a trader had a short of about $450 million on Hyperliquid. Everybody could see it, and somebody called on others to [push the price until it was liquidated](docs/COMPARISON.md#who-needs-a-hidden-order).
- **Who feels it.** A team that builds trading, an auction, a tender, a game or a raffle. Today it asks people to trust its server, or builds the cryptography itself.
- **That it is wanted elsewhere.** MagicBlock runs private sessions on Solana, in production and for programs of any size. Lathra is much smaller, and it is for Stellar. [Comparison](docs/COMPARISON.md)
- **How it could earn.** A small fee for each private session and each draw. Today Lathra takes none.
- **Where it stands.** On testnet, with our own demos and test wallets. We know of no outside project that uses it yet.

## Run it yourself

The session server runs on your computer. Draws still use our signing service. You need network access to testnet and drand, [Node 22 or newer](https://nodejs.org) and git.

```bash
npm install -g pnpm@10     # if you don't have pnpm
git clone https://github.com/nickthelegend/lathra && cd lathra
pnpm start                 # or pnpm start:encrypted, with encrypted accounts
```

When it says "Lathra is running" (10 to 25 seconds on our machines), open the link it prints. [Settings, Docker, a friend](docs/RUN.md)

`pnpm exec tsx scripts/open-tender.ts` runs the open tender on testnet. The [explorer](https://lathra-stellar.vercel.app/explorer?tab=txs) shows the runs saved in this repository and recent events of the contracts.

## Tests

[TESTING.md](TESTING.md#counts-updated-jan-1-2027) records **591 tests** across separate runs. No single command runs them all.

On every push to main, and once a week, a [security scan](.github/workflows/codeql.yml) (GitHub's CodeQL) reads the TypeScript, the Rust and the workflows. A serious finding fails it until somebody has read it and [written down why it is fine](.github/scan/reviewed.json). It is a scanner, not an audit.

| Suite | Tests | Command | What it checks |
|---|---:|---|---|
| Engine, prover, app library, verifier | 99 + 4 + 3 + 13 | `pnpm verify --all` with Rust | Session rules, proofs, app messages and quotes |
| Numbers encrypted outside, in the engine and with the SDK | 6 + 2 | [TESTING.md](TESTING.md#counts-updated-jan-1-2027) | Every step, owners, limits, and what the relayer carries |
| Open tender, beacon, attested hub, proven auction, VRF | 10 + 13 + 41 + 24 + 17 | `pnpm test:contracts` | Openings, rounds, quotes, payouts and draws |
| Practice hub and raffle | 5 + 27 | `pnpm verify` with Rust | Practice keys and ticket refunds |
| Sealed tender | 2 | `cd examples/tender && cargo test` | Offers and payouts |
| Auction circuit and key | 24 | `node --test circuits/test/circuit.test.mjs circuits/test/key.test.mjs` | Bid rules and key consistency |
| SDK, bots, MCP | 114 + 15 + 10 | `pnpm test` | Wallets, retries and agent tools |
| Visitor, ports, waits, page text, routing, code page | 4 + 5 + 3 + 17 + 10 + 4 | `pnpm test` | Links, timeouts and session state |
| Machine registration | 10 | `pnpm exec vitest run deploy/phala` | Boot records |
| Startup and gate | 4 + 24 | `pnpm test:start` | Port conflicts and access controls |
| SDK on testnet | 65 + 3 + 3 + 2 + 1 | `pnpm test:testnet` | Sessions, draws, refusals, bots and encrypted totals |
| MCP on testnet | 5 | `pnpm --filter @lathra/mcp test:testnet` | Agent transactions |
| Recovery on testnet | 1 + 1 | `pnpm exec vitest run scripts/test/payout.testnet.test.ts scripts/test/open-reload.testnet.test.ts` | Server restart and tab reload |

The engine's tests also run with the encrypted accounts compiled in. That takes long, so it is started by hand: [it passed on December 31](https://github.com/nickthelegend/lathra/actions/runs/52933377704).

[CI](.github/workflows/ci.yml) runs contract, raffle, engine, verifier, example, circuit, registration and TypeScript checks on each push to `main`. Live suites send testnet transactions and need [different server settings](TESTING.md). One case needs the deployer's identity.

## Proof

These testnet transactions are on the [contracts that are live now](docs/CONTRACTS.md), in the order of [the page's own list](https://lathra-stellar.vercel.app/proof). The ledger records payouts. The [run log](deployments/testnet-runs.jsonl) describes the calculations off chain.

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

We controlled all the test wallets in these runs. [More transactions and the code behind them](docs/PROOF.md), also of the encrypted rounds on our public server. [The open tender's own list](docs/OPEN-TENDER.md#testnet-evidence-december-30).

**Check it yourself.** `pnpm verify` asks the live contracts, looks up these transactions and runs the unit and contract tests. It sends nothing and needs no keys. The first time it takes a few minutes, because the contract tests need [Rust](https://rustup.rs); without Rust the rest still runs, and it says what it left out. `pnpm proof` checks what the first secure machine left behind.

`pnpm promises` tries 21 of our promises live, on the public server and testnet, with wallets it makes and throws away: one line for each, with its transaction. On December 31 it kept 20 in 223 seconds. The other one needs a secure machine, and none runs now.

## What isn't real yet

Testnet, test money, no audit. And:

- **The FHE key is on the same server that calculates.** So today encryption guards against memory dumps, logs and mistakes, not against us. A secure machine is built to keep the key from us too. Stellar doesn't check the FHE calculation itself.
- **Our public server is not attested.** No secure machine runs now. We run that server, so we could read what players send or run other code than the app it was handed. Other players and Stellar can't read it.
- **We made the auction's zero-knowledge key ourselves.** On that step you trust that we threw its secret away. The server that makes the proof reads the bids, and it has never done that in a secure machine.
- **FHE is in the SDK, in our perps and in the encrypted total.** An app you hand in gets sealed messages, stakes and payouts, but its rules can't calculate on encrypted numbers yet.
- **Only the auction and the open tender have their winner checked by a contract.** In every other app you trust the program, and whoever runs the server, to name the right one.
- **We can refuse to prove a random number, or be slow.** We would do it without knowing the number. With real money it needs [a longer lead](docs/VRF.md#what-it-does-not-do).
- **Payouts are public.** In an auction they show the winner and the price.

Part by part: [what is real, and what is not](docs/WHAT-IS-REAL.md).

## Security

[Who can see what, and who is trusted for what](docs/SECURITY.md). Nobody can change the contracts' code, not even we: they have no function for it. The random numbers, drand's rounds, the proven auction and the open tender have no admin at all. The admin of the contract for secure machines approves programs and revokes keys. It can't withdraw a stake, but a program it approved could sign an unfair payout among the players.

You can send five false results to the live contracts yourself and read why each is refused: [lathra-stellar.vercel.app/cheat](https://lathra-stellar.vercel.app/cheat).

## More

| | |
|---|---|
| [Encrypted accounts](docs/FHE.md) | What is calculated under FHE, what is opened, how long it takes |
| [Architecture](docs/ARCHITECTURE.md) | A session step by step, and what the contract checks of a secure machine |
| [A secure machine](docs/PHALA.md) | How to rent an Intel TDX machine and run Lathra in it |
| [The auction's proof](docs/ZK.md) | What it shows, what it hides, and how its key was made |
| [The open tender](docs/OPEN-TENDER.md) | The time lock, its rules and its assumptions |
| [Random numbers](docs/VRF.md) | The VRF from a page and from a contract, its limits and its rivals |
| [Build](docs/BUILD.md) | Your own private app from an empty folder |
| [SDK](docs/SDK.md) | Every call, each app's messages, the parts underneath |
| [AI agents](docs/MCP.md) | An MCP server with a throwaway wallet |
| [Security](docs/SECURITY.md) | What the operator, the other players and the public can see |
| [What is real, and what is not](docs/WHAT-IS-REAL.md) | Each part with its state, and who checks what |
| [Comparison](docs/COMPARISON.md) | MagicBlock, SDF's dark pool, Stellar VRF and others, and what each does better |
| [Built during the hackathon](docs/HISTORY.md) | What was made when, what is shared with our other entries, what is not ours |
| [Contracts and code](docs/CONTRACTS.md) | Addresses, retired versions, the folders of this repository |
| [Run it](docs/RUN.md) · [Tests](TESTING.md) | Settings, Docker, a friend. What the tests show, costs and times |

MIT, Copyright (c) 2026 Nivesh Gajengi.
