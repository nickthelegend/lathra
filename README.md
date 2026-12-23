# Lathra

**Trade perps on Stellar without showing the market your order.** *Lathra* is Greek for "in secret".

Traders put USDC into a Soroban contract. Orders are sealed in the browser, matched off chain in batches at one price, and paid out in one transaction. Before it pays, the contract checks two signatures (one of them post-quantum) and the oracle price.

![The trade page: the order book is a curtain, and your order sits behind it as ciphertext](docs/shots/trade.webp)

## Try it

**In your browser: https://lathra-stellar.vercel.app/trade.** Nothing to install, no account, only test money. We run that server, so we can read the orders in it: it is the practice venue, [not attested](#what-is-real-and-what-is-not).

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

Then look at [a quote the contract checks](http://localhost:5180/explorer/verify): press **Ask the contract**, then **Break one bit**. And at [a past round](http://localhost:5180/explorer/session/15896274022484011017): somebody was liquidated, and both were still paid.

> **This is the practice venue, and it is not attested.** Whoever runs the sequencer can read the orders: on your computer that is you, on our page it is us. Your opponent is a bot, and it is labelled as one. The attested venue uses a different contract and needs an Intel TDX machine. We rented one on December 23, [played on it](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) and deleted it again: none runs now. Matching on orders that stay encrypted, so that nobody can read them, is **not in this version**: see [what is real](#what-is-real-and-what-is-not).

**Check it yourself:** `pnpm verify` asks the live contracts, looks up every transaction in the proof table below and runs the unit and contract tests. It sends nothing and needs no keys. It takes about 15 seconds. The contract tests need [Rust](https://rustup.rs) and add a few minutes the first time; without Rust the rest still runs. [A clean Linux machine on GitHub](.github/workflows/fresh-clone.yml) follows these steps, plays the round in Chrome and times each one: [the times](TESTING.md#from-a-fresh-clone).

**The sequencer is a ready-made program** that GitHub Actions built from this source, for Macs with Apple silicon and for x64 Linux. `pnpm start` checks its sha256 and the hash of the source before it runs it. On any other computer, or if you change the source, it is compiled on yours, which needs Rust and a few minutes. `LATHRA_BUILD=source pnpm start` always compiles. Docker works too: `docker compose up --build`. We have not tried Windows.

Two people can play each other: [docs/RUN.md](docs/RUN.md).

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

More transactions, and the code behind each: [docs/PROOF.md](docs/PROOF.md). `deployments/testnet-runs.jsonl` logs every transaction the tests and scripts sent, plus the browser rounds above, with a label for each. The app shows the same list under Explorer and Proof.

| | |
|---|---|
| ![The explorer: a list of rounds, each with its orders behind the curtain](docs/shots/explorer.webp) | ![A quote drawn byte by byte, refused after one bit changed](docs/shots/verify.webp) |
| ![A settled round as a ticket](docs/shots/round.webp) | ![Proof: twelve claims, each with its transaction](docs/shots/proof.webp) |

## What is real, and what is not

| Part | State |
|---|---|
| Matching, deposits, settlement and refunds on the practice venue | **Real**, on testnet with test USDC |
| Privacy from the network and from everybody reading Stellar | **Real**: they see ciphertext and batch results |
| Privacy from the other trader | **Yes, but it rests on the operator**: Peek asks for your signature and shows you your own orders and the bot's, never another person's. The sequencer has them all, so nothing proves this to you |
| Privacy from the operator | **Not on the practice venue**: the sequencer opens each order to match it. Only the attested venue hides orders from its operator |
| Matching on orders that stay encrypted, so that nobody can open them | **Not in this version** |
| The attested venue | **Ran on December 23, not running now.** See [below](#the-attested-venue-ran-on-december-23) |
| The TDX quote check | **Real**, run on Intel's sample quote and on [our own machine's](docs/proof/2026-12-23/README.md) |
| Accounts as encrypted numbers (FHE) | **Used on December 23, nowhere today.** Only the attested build has it. One match took 266 to 290 seconds on one core. The practice venue keeps plain numbers |
| Your opponent when you play alone | **A bot**, labelled in the app. It deposits real test USDC and can lose |
| Session numbers | Random 64-bit ids since v3. Older contracts counted 1, 2, 3 |
| Audit | None |

The full comparison of what the operator can see in each venue is in [docs/SECURITY.md](docs/SECURITY.md#what-can-the-operator-see).

### The attested venue ran on December 23

<img src="docs/shots/attested-join.webp" align="right" width="230" alt="The join screen on a phone on December 23, connected to the secure machine: Attested, only the machine reads your orders">

**The machine is deleted, and no attested venue runs now.** The [public page](https://lathra-stellar.vercel.app) runs on an ordinary server and is **not attested**: we can read the orders there.

| | Round 1 | Round 2 |
|---|---|---|
| Who played | two throwaway accounts, by script | two browsers, by invite link, at 1440 and 390 px |
| Machine | Intel TDX, Phala's `tdx.small`: 1 CPU, 2 GB | the same |
| One match on encrypted accounts | 266 s | about 290 s |
| From opening to payout | 8.5 min | 9.5 min |
| Paid out of 200 USDC | [98.80 / 101.20](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) | [100.02 / 99.98](https://stellar.expert/explorer/testnet/tx/22ccdf3fbb7c1af2466e2ed4f143920e493e91566a0f65c51f4d29b48a8b6607) |

The machine made its keys inside and showed Intel's proof. The contract checked that proof in [a transaction](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199), took the keys, and paid both rounds on their signature. The page checked the proof too before it said "Attested".

A machine costs money while it runs, so we deleted it after 70 minutes and [revoked its key](https://stellar.expert/explorer/testnet/tx/0a4a12ef010506e5596e8cb679af07b9d9a5288ea7d4f654abf2a01443394eba).

You can check all this without the machine and without us: `pnpm proof` ([what it checks](docs/proof/2026-12-23/README.md)). To run one yourself, follow [docs/PHALA.md](docs/PHALA.md). Without a TDX machine the attested sequencer refuses to start rounds, and nothing here fakes one.

## How it works

| Rail | What it does | Checked by |
|---|---|---|
| **Practice venue (what you run today)** | A sequencer on your computer opens the sealed orders, matches them and signs the result with an ed25519 and an ML-DSA-65 key. | **The Soroban contract**: both signatures, the deadline, the oracle price, and that the payouts are the pot. Nobody checks what the sequencer reads. |
| **TEE sessions (ran on December 23, not running now)** | An Intel TDX sequencer holds orders and positions. Its quote binds an ed25519 key, an ML-DSA-65 key and an X25519 order key. | **The Soroban contract**: quote signature, QE report, PCK chain to the pinned Intel root, QE identity, debug bit, measurement allowlist, key binding. TCB, CRLs and the event log are checked off chain by `lathra-verifier` (dcap-qvl). |
| **Beacon randomness** | drand quicknet rounds order fills inside each batch and are signed into the settlement. This is beacon randomness, **not a VRF**. | **The beacon contract**: BLS12-381 pairing plus a G1 subgroup check. |
| **FHE rail (experimental, ran on December 23, not running now)** | In the attested build, positions and margin are tfhe-rs `FheInt64` ciphertexts inside the enclave. Orders are not: the enclave opens them to match them. | Nobody on chain. Trust equals the TEE's; see [SECURITY.md](docs/SECURITY.md). |

The market is XLM-PERP: test USDC margin, up to 10x, long or short, market or limit, funding toward the Reflector mark, liquidations against it, and every batch cleared at one price.

**Testnet's fees can jump.** On Dec 22, 2026 Stellar's testnet held more data than its settings aim for, and opening a round went from about 1 XLM in the morning to 239 XLM in the afternoon. At 18:40 UTC the network raised that limit from 7 to 9 GB, and a first round cost 1.4 XLM again. It can come back when testnet passes 9 GB. The Trade page shows the live fee before you start. A big fee goes inside a fee bump, and if the wallet runs short the app gets more free test XLM by itself. Our contracts and past rounds are paid until June 20, 2027. Numbers: [TESTING.md](TESTING.md#storage-rent-on-testnet-dec-22-2026).

## Built during the hackathon

Nothing of Lathra existed before the hackathon opened on Dec 14, 2026: no code, no contract, no design, no art. The first commit is [`c582bec`](https://github.com/nickthelegend/lathra/commit/c582bec) of Dec 17, 11:33 UTC, and our first transaction on testnet is [`9c178dcf…b978`](https://stellar.expert/explorer/testnet/tx/9c178dcf72e4888dac2e6f24dab9cada28134d34ddd389f62ea51b8b3310b978), six minutes later. The whole history is here:

| When | Commits | What was built |
|---|---|---|
| Before Dec 14 | none | Nothing |
| Dec 17 | [`c582bec`](https://github.com/nickthelegend/lathra/commit/c582bec) to [`8f16b84`](https://github.com/nickthelegend/lathra/commit/8f16b84), 31 commits | The beacon and SessionHub contracts, the TDX quote check in Soroban, post-quantum signatures, the SDK, the sequencer (first a dice game, then the XLM-PERP engine), the first web app |
| Dec 18 and 19 | [`b503b57`](https://github.com/nickthelegend/lathra/commit/b503b57) to [`6ccf915`](https://github.com/nickthelegend/lathra/commit/6ccf915), 11 commits | Motion, art, the second version of every screen, a first run from a fresh clone |
| Dec 22 on | [`ab8e3c5`](https://github.com/nickthelegend/lathra/commit/ab8e3c5) to the latest | SessionHub v3 and the practice venue, the bot, `pnpm start`, rounds between two browsers, every screen redrawn, fees at any storage price, the steps for a TDX machine, CI, `pnpm verify` |

**Shared with our other Stellar projects of the same days.** The motion helpers (`apps/web/src/motion/kit.tsx`) started in Daka on Dec 18. The fee bump and the top-up (`packages/sdk/src/fee-bump.ts`, `top-up.ts`) started in Orak on Dec 22. The other way round, the drand client (`packages/sdk/src/beacon.ts`) and a deploy helper (`scripts/lib/tx.sh`) started here on Dec 17 and went to Dohyo and Juno.

**From our older projects: nothing.** We also have an FHE engine of our own, Fhish, from before the hackathon. None of its code is in this version. The FHE accounts here use Zama's tfhe-rs directly.

**Not ours.** Intel's sample quotes and the off-chain quote checker ([dcap-qvl](https://github.com/Phala-Network/dcap-qvl), in `fixtures/dcap`), dstack's sample answers (`fixtures/dstack`), drand's numbers, Reflector's prices, Circle's test USDC, the packages in `package.json` and `Cargo.toml`, and the fonts (Inclusive Sans, Maple Mono).

## Contracts on Stellar testnet

| Contract | Address | Deploy |
|---|---|---|
| SessionHub v3, **attested** | [`CDM23U…PQ2P`](https://stellar.expert/explorer/testnet/contract/CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P) | [`576c3f5c…88c0`](https://stellar.expert/explorer/testnet/tx/576c3f5cf16a4fd3a15a0110f4089b8a9433b0e1c85c5cdc729a71155df188c0) |
| SessionHub v3, **practice (not attested)** | [`CAVM2K…GR3O`](https://stellar.expert/explorer/testnet/contract/CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O) | [`08540d6a…5dde`](https://stellar.expert/explorer/testnet/tx/08540d6a171c6c9e4030d0c5ddf53e004687915a9f7273b6276eee79305a5dde) |
| Beacon v2 (drand quicknet) | [`CD76AD…FE3G`](https://stellar.expert/explorer/testnet/contract/CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G) | [`8f5f2557…97ae`](https://stellar.expert/explorer/testnet/tx/8f5f2557b78a8ce0994d69a55e0a66865f6b476c511f06198a4aa0b707c097ae) |
| Oracle: Reflector XLM/USD (not ours) | [`CCYOZJ…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | |
| Margin: Circle testnet USDC (not ours) | [`CBIELT…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | |

<details><summary>Retired contracts and their transactions (still readable in the explorer)</summary>

| Contract | Address | Why it was replaced |
|---|---|---|
| SessionHub v2 | [`CDX2GD…ZBIF`](https://stellar.expert/explorer/testnet/contract/CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF) · upload [`cf5aa885…8435`](https://stellar.expert/explorer/testnet/tx/cf5aa885e62afe8d8689680e05b32c85b6c3d0f6af6af1b1873934f7a70e8435) · deploy [`33c8b5de…5468`](https://stellar.expert/explorer/testnet/tx/33c8b5de14697aded9691359a97d1a8cd0a9da0ee5ce031549f618316c125468) | Counted ids: two people opening at once could race for one |
| SessionHub v1 | [`CBK7S5…PG6L`](https://stellar.expert/explorer/testnet/contract/CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L) | ed25519 only, no oracle |
| Beacon v1 | [`CDZBPW…3ZD7`](https://stellar.expert/explorer/testnet/contract/CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7) | Counted ids |

Two more short-lived v3 deployments are listed in `deployments/testnet.json`: their shared lists grew with every session, so opens in the same ledger ran out of resources.

What they did: [docs/PROOF.md](docs/PROOF.md#on-contracts-since-replaced).

</details>

## Tests

```bash
pnpm verify               # everything that needs no keys, but not the matching engine
pnpm verify --all         # the matching engine and the quote checker too
pnpm test:start           # the whole start next to other apps that hold its ports, and the gate; sends nothing
pnpm test:pages --round   # the main pages in Chrome, and a real round; needs `pnpm start` in another terminal
pnpm test:testnet         # real testnet transactions; needs `pnpm start` too, and the deployer's key for one test
```

245 tests pass. Counts, commands for the Rust suites, on-chain costs and FHE timings: [TESTING.md](TESTING.md). CI runs the contracts in both builds, the sequencer, the SDK and the web build on every push.

The testnet suite's admin steps sign with the stellar CLI identity named in `LATHRA_ADMIN` (default `lathra-deployer`). Its key lives in the stellar CLI's config, never in this repo.

## Layout

| Path | What |
|---|---|
| `contracts/session-hub` | Escrow: TDX quote, hybrid signatures, oracle check, settle, refund. The `practice` feature builds the unattested version |
| `contracts/beacon` | drand quicknet verification, future-round commit and reveal |
| `crates/sequencer` | Sealed orders, the batch engine, FHE or plain accounts, HTTP and WebSocket |
| `crates/verifier` | `lathra-verifier`: dcap-qvl TCB and CRL checks, key binding, RTMR3 replay |
| `packages/sdk` | `@lathra/sdk` ([docs](docs/SDK.md)) |
| `apps/web` | Landing, trade, explorer, proof, docs |
| `apps/house` | The bot of the practice venue, and the gate in front of its sequencer |
| `deploy/phala` | The attested sequencer's image and the steps behind `scripts/phala.sh` ([guide](docs/PHALA.md)) |
| `deploy/practice` | The practice venue on a public server ([how](deploy/practice/README.md)) |
| `scripts` | `pnpm start`, `pnpm verify`, testnet deploy, storage rent (`pnpm extend:storage`), beacon relayer (`pnpm relayer`), refunds, cost reader |

More: [Run it](docs/RUN.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [SDK](docs/SDK.md) · [Comparison](docs/COMPARISON.md) · [Testing](TESTING.md)

## Credits

- **SDF's stellar-dark-pool** put a TEE matching engine on Stellar and named contract-level attestation as the remaining work; Lathra does that part.
- **Renegade** set the bar for dark-pool privacy without hardware.
- **Zenex** is the live perps venue on Stellar.
- **Drand-Relay, NebulaVRF and VRF-Soroban** showed BLS12-381 randomness on Soroban.
- **Phala's dcap-qvl** supplies the TDX sample quotes and the off-chain checks.
- **Reflector** supplies the price feed.
- **Art generated with ChatGPT** (OpenAI's image model). The v3 set (8 images in `apps/web/public/art/v3/`) and the v2 set (35 images in `apps/web/public/art/v2/`) were made in ChatGPT itself; the first set came through the Codex CLI. Prompts: `docs/ART.md` and `apps/web/public/art/PROMPTS.md`.

## License

MIT, Copyright (c) 2026 Nivesh Gajengi.
