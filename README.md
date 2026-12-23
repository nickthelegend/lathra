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

Every row is a real Stellar testnet transaction. Failed ones are failures on purpose.

| Claim | Transaction | Code |
|---|---|---|
| Two browsers opened a round, traded with each other and were paid (session 5060408499205126515) | open [`3db88fc1…deb7`](https://stellar.expert/explorer/testnet/tx/3db88fc10958f4edbe350ce3d8fc896f0a0ce817a679a3e2d4a874b5a12bdeb7), deposits [`b81a2063…6300`](https://stellar.expert/explorer/testnet/tx/b81a2063c69cdbdad4d76445a3bce1990857621b8bbe983e333552978c376300) [`000900d9…267b`](https://stellar.expert/explorer/testnet/tx/000900d99184540668a71c987465ce4ca5a6292d99c7bd683d176b11c9cb267b), settle [`7cfe852f…28a9`](https://stellar.expert/explorer/testnet/tx/7cfe852ff64d1bc6af1b6de6427540ea7d4e1faab2831df3c5a0b30b209228a9) | [`round.ts:277`](apps/web/src/lib/round.ts#L277) |
| **Our own TDX machine**, deleted since: the contract took its key on its Intel quote and paid a round on its signature, 98.80 / 101.20 USDC (session 15296474574864388843). `pnpm proof` checks it | register [`459f02ac…8199`](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199), settle [`70d42d63…c72a`](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) | [`lib.rs:1262`](contracts/session-hub/src/lib.rs#L1262) |
| A buyer at 10x paid 6.5% over the oracle price, was liquidated at Reflector's own price in the same batch, and the round still paid out: 162.23 / 37.77 USDC (session 15896274022484011017; two of our browsers, the overpaying was on purpose) | open [`d0298108…9669`](https://stellar.expert/explorer/testnet/tx/d02981086e8af28290bc912e190fa2da1dade0d40302e9bbe24eb27bd0d99669), settle [`3e1d4a68…5fc7`](https://stellar.expert/explorer/testnet/tx/3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7) | [`perps.rs:356`](crates/sequencer/src/perps.rs#L356) |
| A round was left open and the venue stopped; **Refund** in the app returned both 100 USDC stakes after the timeout. Anyone can send it: a third account refunded another expired round | open [`9e1406ad…79e4`](https://stellar.expert/explorer/testnet/tx/9e1406adf9e0c6899e8c6806dc35e95383ba9c739b08bc59b26b095544ab79e4), refund [`4c52b14f…47d5`](https://stellar.expert/explorer/testnet/tx/4c52b14f4cb29993f10d0d01fe97ccbfa7029fc4c91a6425983adef5b30647d5), by a third account [`5eb3df4f…112a`](https://stellar.expert/explorer/testnet/tx/5eb3df4f8bccd507ff11cd447e4ceb738f913bbcd5d185a7b67e56a4c65e112a) | [`lib.rs:1079`](contracts/session-hub/src/lib.rs#L1079) |
| A round against the bot settled at 99.88 / 100.12 USDC | open [`216674f1…ff42`](https://stellar.expert/explorer/testnet/tx/216674f1ad4c069ef5705e235534196225007d2ae714dfd816163ad867c0ff42), settle [`e36b642a…81f3`](https://stellar.expert/explorer/testnet/tx/e36b642a646a57649018bdf3d0ceb9848e71d419b0b868e0b191d46ec2d081f3) | [`practice.testnet.test.ts:113`](packages/sdk/test/testnet/practice.testnet.test.ts#L113) |
| **The attested contract refuses the practice venue's kind of key**: a valid settlement, signed by a key without attestation, fails with `UnknownEnclave` | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) | [`lib.rs:714`](contracts/session-hub/src/lib.rs#L714) |
| A genuine Intel quote of some other program cannot register (`MeasurementNotAllowed`) | [`d8c408d8…4c0a`](https://stellar.expert/explorer/testnet/tx/d8c408d8940d6606e0869ef848910358910df36979481bbe229df86b72c04c0a) (failed) | [`lib.rs:1262`](contracts/session-hub/src/lib.rs#L1262) |
| Four sessions opened at the same moment all succeed: ids cannot be raced | [`6d8c4911…c7ac`](https://stellar.expert/explorer/testnet/tx/6d8c4911c5781de711700e18f1bd198ae154ef4fecdd676d25913ab43c77c7ac) [`683aacae…cd5d`](https://stellar.expert/explorer/testnet/tx/683aacae9f338f84ae88e546f8afd773e4de21744ae3126c024337ab98f7cd5d) [`35dd7119…2f2e`](https://stellar.expert/explorer/testnet/tx/35dd711907be774397a75bc9ad88f0a3f73cf9dca309afc96a5f0fcaf1fe2f2e) [`08c28135…d2bf`](https://stellar.expert/explorer/testnet/tx/08c2813514ed42c4f054d421bb1584e339c896d974bfbbfe35eeeaf35a78d2bf) | [`lib.rs:784`](contracts/session-hub/src/lib.rs#L784) |
| ed25519 **and** ML-DSA-65 verified in one Soroban call | [`9b7ec375…b7e4`](https://stellar.expert/explorer/testnet/tx/9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4) | [`lib.rs:654`](contracts/session-hub/src/lib.rs#L654) |
| The contract reads Reflector and matches the signed price | [`dfb7e162…8434`](https://stellar.expert/explorer/testnet/tx/dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434) | [`lib.rs:670`](contracts/session-hub/src/lib.rs#L670) |
| Intel's **sample** TDX quote verified in Soroban (from dcap-qvl, not our enclave): 20.4M instructions, 5.1% of the limit | [`7b5712b3…8cd7`](https://stellar.expert/explorer/testnet/tx/7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7) | [`lib.rs:469`](contracts/session-hub/src/lib.rs#L469) |
| A drand round verified on chain by pairing check | [`3d3ef6af…f42e`](https://stellar.expert/explorer/testnet/tx/3d3ef6af6743838fa6fbcc8cfbe5ac489317a3e8b081cc7f982ab6fb7c00f42e) | [`lib.rs:138`](contracts/beacon/src/lib.rs#L138) |
| A result opened from randomness committed to in advance | [`8f9d2ce7…7b0f`](https://stellar.expert/explorer/testnet/tx/8f9d2ce7ff935fc30f6be8bfa62e2b0a9a3f60922bba76373f367f3d32f27b0f) | [`lib.rs:285`](contracts/beacon/src/lib.rs#L285) |
| Nobody settles: both traders get their 5 USDC back after the timeout | [`f1c07056…51c2`](https://stellar.expert/explorer/testnet/tx/f1c07056d586e34c2ec7542dd0474c1c977209da63267f31babec8ff83c351c2) | [`lib.rs:1079`](contracts/session-hub/src/lib.rs#L1079) |

`deployments/testnet-runs.jsonl` logs every transaction the tests and scripts sent, plus the browser rounds above, with a label for each. The app shows the same list under Explorer and Proof.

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

Earlier proof transactions:
- Hybrid signature on v2: [`8bcfcb7d…8ecf`](https://stellar.expert/explorer/testnet/tx/8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf), [`30348db6…c535`](https://stellar.expert/explorer/testnet/tx/30348db658472ca87ea686bc54f30400f4ac795b37078f5f06ac23500029c535)
- Oracle match on v2: [`3eb952d6…ee90`](https://stellar.expert/explorer/testnet/tx/3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90), [`e487ba7a…9c44`](https://stellar.expert/explorer/testnet/tx/e487ba7a08a0f021e8ca5064e1bfd1510e918cafb1da9f64bb7da249272e9c44)
- drand submit and reveal on beacon v1: [`bfafce34…424b`](https://stellar.expert/explorer/testnet/tx/bfafce346a7206074b9117e8654971b81dbe809d6315ecbb8e1492a1fd8b424b), [`c99b452b…cd84`](https://stellar.expert/explorer/testnet/tx/c99b452b24febbc85eeaba1620642e1835b093a4107e3f6148cbfa34bd95cd84)
- USDC margin path, v2 session #15: swaps [`5b914622…16f4`](https://stellar.expert/explorer/testnet/tx/5b914622f8eaf63771c8c61342465d7d3a041dda0c22c07d74cec94dabaf16f4) [`d958b63b…b852`](https://stellar.expert/explorer/testnet/tx/d958b63bfa2516e1b8e900b975d7639b5e78c0198b16f25ba258276e0a66b852), open [`a6a05223…84ab`](https://stellar.expert/explorer/testnet/tx/a6a05223b666935d6a9064e5aca4e01869166a53842624174aa330a53ab184ab), deposits [`d1c6ae88…18a0`](https://stellar.expert/explorer/testnet/tx/d1c6ae884392a3f878b4e91ef8e70a4a3c993524e157eb50ef6eb6bf353918a0) [`255f362a…0ceb`](https://stellar.expert/explorer/testnet/tx/255f362a043ac7b9fa51b1f3536f06f8f24847d7c03acfb7cfcab07f01fe0ceb), refund [`9fbb8c33…2149`](https://stellar.expert/explorer/testnet/tx/9fbb8c33c6e914edf0444dec895d42b280dd691842e2eec1d7afae2eb5552149)
- Native XLM path, v2 session #16: refund [`2be4e751…62d9`](https://stellar.expert/explorer/testnet/tx/2be4e751750d7c9f3eddfeeb045c1dad42327524f7e4185a75a8ad37d07462d9)

</details>

## Tests

```bash
pnpm verify               # everything that needs no keys, but not the matching engine
pnpm verify --all         # the matching engine and the quote checker too
pnpm test:start           # the whole start next to other apps that hold its ports, and the gate; sends nothing
pnpm test:pages --round   # the main pages in Chrome, and a real round; needs `pnpm start` in another terminal
pnpm test:testnet         # real testnet transactions; needs `pnpm start` too, and the deployer's key for one test
```

235 tests pass. Counts, commands for the Rust suites, on-chain costs and FHE timings: [TESTING.md](TESTING.md). CI runs the contracts in both builds, the sequencer, the SDK and the web build on every push.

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
