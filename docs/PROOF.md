# Proof, in full

Every row is a real transaction on Stellar testnet. Those marked as failed were sent to fail. `pnpm verify` looks each of them up, and compares why a failed one failed with the reason given here. Stellar's node keeps that reason for a week; ours are in [`refusals.json`](proof/refusals.json). Those that matter most are also in the [README](../README.md#proof).

## Private perps on encrypted accounts, our public server

Each trader's position, cost and cash are ciphertexts, and the checks and the fill are calculated on them ([FHE.md](FHE.md)). Stellar sees the payout, not the calculation. This server is not attested, and the key is on it too.

| Claim | Transaction | Code |
|---|---|---|
| Played on the live page on December 31, as a visitor would: 1,000 XLM long, then cashed out. Paid 99.937 / 100.063 USDC | [`39c8723c…903f`](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f) | [`fhe.rs`](../crates/sequencer/src/fhe.rs), [`perps.rs`](../crates/sequencer/src/apps/perps.rs) |
| Ours, against our own bot, December 30: 2,000 XLM long. Paid 99.518 / 100.482 USDC. This is the round in the README's picture | [`05a959d9…3623`](https://stellar.expert/explorer/testnet/tx/05a959d9f88a40066dc24868eb4755f0fb069f60475abc846d3fe05b6fcd3623) | [`record.ts`](../apps/house/src/record.ts) |
| Another one, December 26: 99.87 / 100.13 USDC | [`83519a07…a361`](https://stellar.expert/explorer/testnet/tx/83519a07a27c9b68be04e558b6e273ed62b302262f43d5968fad844cef31a361) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |

## The secure machine, December 25

On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. It was commit [`9574b42`](https://github.com/nickthelegend/lathra/tree/9574b42), played by throwaway accounts of ours, by script and from the page. No attested venue runs now. How long each step took: [PHALA.md](PHALA.md#what-the-real-machine-added).

| Claim | Transaction | Code |
|---|---|---|
| The hub's admin allowed its program, after [the check of its proof](https://github.com/nickthelegend/lathra/actions/runs/51757933973) | [`abf89dd2…6f94`](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94) | |
| The contract checked Intel's proof of the machine and took its key | [`a18e84ea…8c21`](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) | [`register_enclave`](../contracts/session-hub/src/lib.rs#L1262) |
| Private perps on encrypted accounts, by script: 98.573 / 101.427 USDC | [`f669a34a…d4ad`](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| The same from the trading page, against our bot: 99.99 USDC to the visitor | [`60871e8c…a8f9`](https://stellar.expert/explorer/testnet/tx/60871e8c4f68f6e1ea93c307e83398cb5b8b887e5cabb4a18b0dbfb4e7b5a8f9) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| Two auctions: 29 / 11 / 20 XLM by script, and one from the page | [`8d3fbad9…88f7`](https://stellar.expert/explorer/testnet/tx/8d3fbad9cc1c100745176323ed7fa01744d419a2be59786b5f115091a65c88f7) [`4ea96694…3316`](https://stellar.expert/explorer/testnet/tx/4ea96694af294aab4ec5944bccb18a4a0c57b0ef5aaa9bf53074482b9ed93316) | [`auction.rs`](../crates/sequencer/src/apps/auction.rs) |
| Rock paper scissors: 20 / 0 XLM | [`b0c73f86…c9b9`](https://stellar.expert/explorer/testnet/tx/b0c73f869a09685492b13a979a7f59a6b6bae0418d851dc29c1d4ec4556ac9b9) | [`rps.rs`](../crates/sequencer/src/apps/rps.rs) |
| Two apps handed in: [the guide's](BUILD.md), 20 / 0 XLM, and [the sealed tender](../examples/tender/README.md), 15.5 / 20 / 24.5 / 20 XLM | [`49c9c668…961f`](https://stellar.expert/explorer/testnet/tx/49c9c668839690fdc09bd139832728ef810f1d93a3da79a217066c904eda961f) [`b4be45f0…b3e2`](https://stellar.expert/explorer/testnet/tx/b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2) | [`apps/house`](../apps/house/src/plays.ts) |
| The machine is deleted, so its key was revoked. The seven rounds it signed stay paid | [`fb922d69…ff20`](https://stellar.expert/explorer/testnet/tx/fb922d6977daf19196feaa57b8863ce7a14fff25599cda0b3ff9f4b48722ff20) | [`revoke_enclave`](../contracts/session-hub/src/lib.rs#L1250) |

The auction with a proof has not run in a secure machine.

## Auctions whose end is proven, December 26

On the contract with the final key, [`CAWJJ6EO…DUSJC`](https://stellar.expert/explorer/testnet/contract/CAWJJ6EO25FDX7ZRIK5IUJBPQSAUENZYNUXWO5JTHMJF27HZ3JXDUSJC), by wallets of ours ([`proven-end.ts`](../scripts/proven-end.ts), [`proven.testnet.test.ts`](../packages/sdk/test/testnet/proven.testnet.test.ts)). The server that made the proofs was not attested.

| Claim | Transaction | Code |
|---|---|---|
| Five bids known to the prover, 10 XLM each at stake. The proof says that bidder 2 won and that the second highest bid is 8.1 XLM, and the contract pays on it (auction f7776d3aeed734b5) | [`3c0cd247…f2b0`](https://stellar.expert/explorer/testnet/tx/3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0) | [`settle`](../contracts/proven-auction/src/lib.rs#L361) |
| The same proof, a moment before, with bidder 1 as the winner: `ProofRefused` | [`43a11348…9011`](https://stellar.expert/explorer/testnet/tx/43a11348fdd1dc20556ca557b88a40d3d6b996b28a0a9f97229382058ac89011) (failed) | [`settle`](../contracts/proven-auction/src/lib.rs#L361) |
| A seller and three bidders, 27.1234567 / 20 / 12.8765433 / 20 XLM. The first stake with its commitment is the second link | [`31e0c6e8…0a7a`](https://stellar.expert/explorer/testnet/tx/31e0c6e867605e07be438c716a54afa7b838fddc8001940e876ba77735cf0a7a) [`425f4e42…621b`](https://stellar.expert/explorer/testnet/tx/425f4e4200870289465eafcbc93f483407394d214aaffa9f32e5d48f51c3621b) | [`settle`](../contracts/proven-auction/src/lib.rs#L361), [`join`](../contracts/proven-auction/src/lib.rs#L327) |
| One person against two bots | [`4f1c675d…5218`](https://stellar.expert/explorer/testnet/tx/4f1c675d4a8f8f2d6e503adf4f9c6834c5d3df4df906dd65d181c0e30ed05218) | [`settle`](../contracts/proven-auction/src/lib.rs#L361) |
| A winner closed their account before the payout. The others are paid all the same, and 0.5 XLM waits for them | [`db1933f7…aa59`](https://stellar.expert/explorer/testnet/tx/db1933f7f79f8b090e05d284af48e63597fd82d373fd956124e792ece030aa59) | [`settle`](../contracts/proven-auction/src/lib.rs#L361) |
| They open the account again and get it | [`f9483296…daf1`](https://stellar.expert/explorer/testnet/tx/f94832966a76ca029d96c52f5cd35d9c780f7d754fd7eb4bc0f5ab6945c9daf1) | [`claim`](../contracts/proven-auction/src/lib.rs#L405) |
| A bidder never opened their bid, so nobody could prove an end: every stake went back | [`b71d94da…a98a`](https://stellar.expert/explorer/testnet/tx/b71d94dadaa390549e0f79d3cfb3baae803de02b58206939e97d38fa6bbca98a) | [`refund`](../contracts/proven-auction/src/lib.rs#L387) |

What the proof covers, and what it does not: [An auction that proves its end](ZK.md).

## Two apps on the engine, December 23 and 24

Played by wallets the test made, with the SDK's five calls ([`apps.testnet.test.ts`](../packages/sdk/test/testnet/apps.testnet.test.ts)). The server was not attested.

| Claim | Transaction | Code |
|---|---|---|
| A sealed auction with four wallets, 20 XLM each. The highest of three bids won and paid the second highest, 7.1234567. The seller, the losers and the winner were paid in one transaction: 27.1234567 / 20 / 12.8765433 / 20 (session 7717505925089141477) | open [`638ef052…8476`](https://stellar.expert/explorer/testnet/tx/638ef0529d97d0d27a600b042052f27ddc1c109743a015f2cc903c9a806e8476), deposits [`e4a0b003…de22`](https://stellar.expert/explorer/testnet/tx/e4a0b003f1ee8b87831a37d7f704b42eb5cf6533f68539b3d95dfeb313cdde22) [`5b7f6679…7e9c`](https://stellar.expert/explorer/testnet/tx/5b7f66793c29505b071d3a1544e48ae98a78d478ffe475de7669524c531a7e9c) [`8479c2df…bf4d`](https://stellar.expert/explorer/testnet/tx/8479c2df13e73a6947c84059dd90ca627a13e099103a09dc8c02010bcb6bbf4d) [`4addb7a1…0846`](https://stellar.expert/explorer/testnet/tx/4addb7a1c62ac7c4e6fb72c42865acfd52362a395a69764ae1b27b8e70ed0846), settle [`fb0a28cc…8e56`](https://stellar.expert/explorer/testnet/tx/fb0a28cc6f773902cc8e8463b4d8ae4a241238ed9c75f27dcaa2982160608e56) | [`auction.rs`](../crates/sequencer/src/apps/auction.rs) |
| Its signed result with one stroop more for the seller: `BadPayouts` | [`0f333bf3…f6db`](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db) (failed) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| Its signed result without the ML-DSA-65 signature: `PqSignatureMissing` | [`6efe51a5…6cc5`](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5) (failed) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| One person bids against a bot, and a bot sells: 16.8 / 3.2 / 10 XLM, one minute from the first call to the payout | [`289d97fd…f081`](https://stellar.expert/explorer/testnet/tx/289d97fd14f58f7a7b43dbfc6b09851134d6ede4b41bc626553bda7507b3f081) | [`plays.ts`](../apps/house/src/plays.ts) |
| Rock paper scissors for 10 XLM each: paper beats rock, 0 / 20 | [`5ecf1a47…f741`](https://stellar.expert/explorer/testnet/tx/5ecf1a471e9a50eab879c064677a6f7b63ab81891cadbbaa9bdff1494eaff741) | [`rps.rs`](../crates/sequencer/src/apps/rps.rs) |
| The other player never paid in: after the timeout the stake came back | [`97cd6ea7…aa92`](https://stellar.expert/explorer/testnet/tx/97cd6ea79f4ec8f0e5f7339e6eec670ef20f0b03090cc847cd6717857f28aa92) | [`refund`](../contracts/session-hub/src/lib.rs#L1079) |

What is not a transaction: since version 0.3 the same test records everything on all four players' lines, in both directions, and every other question and answer. No bid is in any of it, and every piece has one size. Opened at each player's end, the highest and the lowest bid are with their own bidder only. Somebody else's signature does not open a player's line.

## The secure machine, December 23

The first one. It ran commit [`ec37a2b`](https://github.com/nickthelegend/lathra/tree/ec37a2b): private perps only, before the engine for apps existed. It is deleted too. What it left behind is in [docs/proof/2026-12-23](proof/2026-12-23/README.md), and `pnpm proof` checks it.

| Claim | Transaction | Code |
|---|---|---|
| The contract checked Intel's proof of our machine and took its key | [`459f02ac…8199`](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199) | [`register_enclave`](../contracts/session-hub/src/lib.rs#L1262) |
| Round 15296474574864388843: two throwaway accounts, by script. Paid 98.80 / 101.20 USDC on that key's signature | [`70d42d63…c72a`](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| Round 2: two browsers, by invite link. Paid 100.02 / 99.98 USDC | [`22ccdf3f…6607`](https://stellar.expert/explorer/testnet/tx/22ccdf3fbb7c1af2466e2ed4f143920e493e91566a0f65c51f4d29b48a8b6607) | [`settle`](../contracts/session-hub/src/lib.rs#L1001) |
| The key was revoked when the machine was gone | [`0a4a12ef…4eba`](https://stellar.expert/explorer/testnet/tx/0a4a12ef010506e5596e8cb679af07b9d9a5288ea7d4f654abf2a01443394eba) | |

## What the contracts refuse

| Claim | Transaction | Code |
|---|---|---|
| **The attested contract refuses the practice venue's kind of key**: a valid settlement, signed by a key without attestation, fails with `UnknownEnclave` | [`8cf4d9e6…f670`](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670) (failed) | [`lib.rs:714`](../contracts/session-hub/src/lib.rs#L714) |
| A genuine Intel quote of some other program cannot register (`MeasurementNotAllowed`) | [`d8c408d8…4c0a`](https://stellar.expert/explorer/testnet/tx/d8c408d8940d6606e0869ef848910358910df36979481bbe229df86b72c04c0a) (failed) | [`lib.rs:1262`](../contracts/session-hub/src/lib.rs#L1262) |

## Private perps on the practice venue (not attested)

| Claim | Transaction | Code |
|---|---|---|
| A buyer at 10x paid 6.5% over the oracle price, was liquidated at Reflector's own price in the same batch, and the round still paid out: 162.23 / 37.77 USDC (session 15896274022484011017; two of our browsers, the overpaying was on purpose) | open [`d0298108…9669`](https://stellar.expert/explorer/testnet/tx/d02981086e8af28290bc912e190fa2da1dade0d40302e9bbe24eb27bd0d99669), settle [`3e1d4a68…5fc7`](https://stellar.expert/explorer/testnet/tx/3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7) | [`perps.rs:367`](../crates/sequencer/src/perps.rs#L367) |
| Two browsers opened a round, traded with each other and were paid (session 5060408499205126515). Both got their 100 USDC back: the oracle price did not move in that minute, so nobody gained or lost | open [`3db88fc1…deb7`](https://stellar.expert/explorer/testnet/tx/3db88fc10958f4edbe350ce3d8fc896f0a0ce817a679a3e2d4a874b5a12bdeb7), deposits [`b81a2063…6300`](https://stellar.expert/explorer/testnet/tx/b81a2063c69cdbdad4d76445a3bce1990857621b8bbe983e333552978c376300) [`000900d9…267b`](https://stellar.expert/explorer/testnet/tx/000900d99184540668a71c987465ce4ca5a6292d99c7bd683d176b11c9cb267b), settle [`7cfe852f…28a9`](https://stellar.expert/explorer/testnet/tx/7cfe852ff64d1bc6af1b6de6427540ea7d4e1faab2831df3c5a0b30b209228a9) | `pay` in [`round.ts`](../apps/web/src/lib/round.ts) |
| A round against the bot settled at 99.88 / 100.12 USDC | open [`216674f1…ff42`](https://stellar.expert/explorer/testnet/tx/216674f1ad4c069ef5705e235534196225007d2ae714dfd816163ad867c0ff42), settle [`e36b642a…81f3`](https://stellar.expert/explorer/testnet/tx/e36b642a646a57649018bdf3d0ceb9848e71d419b0b868e0b191d46ec2d081f3) | [`practice.testnet.test.ts:129`](../packages/sdk/test/testnet/practice.testnet.test.ts#L129) |
| A round was left open and the venue stopped; **Refund** in the app returned both 100 USDC stakes after the timeout. Anyone can send it: a third account refunded another expired round | open [`9e1406ad…79e4`](https://stellar.expert/explorer/testnet/tx/9e1406adf9e0c6899e8c6806dc35e95383ba9c739b08bc59b26b095544ab79e4), refund [`4c52b14f…47d5`](https://stellar.expert/explorer/testnet/tx/4c52b14f4cb29993f10d0d01fe97ccbfa7029fc4c91a6425983adef5b30647d5), by a third account [`5eb3df4f…112a`](https://stellar.expert/explorer/testnet/tx/5eb3df4f8bccd507ff11cd447e4ceb738f913bbcd5d185a7b67e56a4c65e112a) | [`lib.rs:1079`](../contracts/session-hub/src/lib.rs#L1079) |
| Four sessions opened at the same moment all succeed: no shared counter was needed | [`6d8c4911…c7ac`](https://stellar.expert/explorer/testnet/tx/6d8c4911c5781de711700e18f1bd198ae154ef4fecdd676d25913ab43c77c7ac) [`683aacae…cd5d`](https://stellar.expert/explorer/testnet/tx/683aacae9f338f84ae88e546f8afd773e4de21744ae3126c024337ab98f7cd5d) [`35dd7119…2f2e`](https://stellar.expert/explorer/testnet/tx/35dd711907be774397a75bc9ad88f0a3f73cf9dca309afc96a5f0fcaf1fe2f2e) [`08c28135…d2bf`](https://stellar.expert/explorer/testnet/tx/08c2813514ed42c4f054d421bb1584e339c896d974bfbbfe35eeeaf35a78d2bf) | [`lib.rs:784`](../contracts/session-hub/src/lib.rs#L784) |

## A random number, December 25

A raffle on [`examples/raffle`](../examples/raffle), played by wallets of ours: ten tickets, 5 XLM each. From the draw to the payout it took 25 seconds.

| Claim | Transaction | Code |
|---|---|---|
| The raffle is opened: ten tickets at most, 5 XLM each | [`a08a5ae5…e403`](https://stellar.expert/explorer/testnet/tx/a08a5ae51be3bd849203b5ef0e74f05f0fe1fc025bc6c5448b46fb9a5c3ce403) | [`open`](../examples/raffle/src/lib.rs#L134) |
| The bets are closed, and the raffle asks for its number. The drand round has yet to be assigned | [`4a8c8d41…7e7d`](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d) | [`draw`](../contracts/vrf/src/lib.rs#L218) |
| Our half: the contract checks our key's signature over this draw, and only now names a drand round, 4 ahead | [`28d206b6…3e41`](https://stellar.expert/explorer/testnet/tx/28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41) | [`prove`](../contracts/vrf/src/lib.rs#L231) |
| drand's half: the beacon contract checks that round's signature, and the number is there | [`da29fa22…9cb5`](https://stellar.expert/explorer/testnet/tx/da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5) | [`finish`](../contracts/vrf/src/lib.rs#L252) |
| The raffle pays its winner the pot, 50 XLM | [`73600d36…fba0`](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0) | [`pay`](../examples/raffle/src/lib.rs#L192) |

How the parts fit together, and what this can't do: [Random numbers](VRF.md).

## Single checks

| Claim | Transaction | Code |
|---|---|---|
| ed25519 **and** ML-DSA-65 verified in one Soroban call | [`9b7ec375…b7e4`](https://stellar.expert/explorer/testnet/tx/9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4) | [`lib.rs:654`](../contracts/session-hub/src/lib.rs#L654) |
| The contract reads Reflector and matches the signed price | [`dfb7e162…8434`](https://stellar.expert/explorer/testnet/tx/dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434) | [`lib.rs:670`](../contracts/session-hub/src/lib.rs#L670) |
| A drand round verified on chain by pairing check | [`3d3ef6af…f42e`](https://stellar.expert/explorer/testnet/tx/3d3ef6af6743838fa6fbcc8cfbe5ac489317a3e8b081cc7f982ab6fb7c00f42e) | [`lib.rs:138`](../contracts/beacon/src/lib.rs#L138) |
| A result opened from randomness committed to in advance | [`8f9d2ce7…7b0f`](https://stellar.expert/explorer/testnet/tx/8f9d2ce7ff935fc30f6be8bfa62e2b0a9a3f60922bba76373f367f3d32f27b0f) | [`lib.rs:285`](../contracts/beacon/src/lib.rs#L285) |
| Nobody settles: both traders get their 5 USDC back after the timeout | [`f1c07056…51c2`](https://stellar.expert/explorer/testnet/tx/f1c07056d586e34c2ec7542dd0474c1c977209da63267f31babec8ff83c351c2) | [`lib.rs:1079`](../contracts/session-hub/src/lib.rs#L1079) |

## On contracts since replaced

| Claim | Transaction | Code |
|---|---|---|
| SessionHub v1: Intel's **sample** TDX quote verified in Soroban (from dcap-qvl, not our enclave): 20.4M instructions, 5.1% of the limit | [`7b5712b3…8cd7`](https://stellar.expert/explorer/testnet/tx/7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7) | [`lib.rs:469`](../contracts/session-hub/src/lib.rs#L469) |

- Hybrid signature on v2: [`8bcfcb7d…8ecf`](https://stellar.expert/explorer/testnet/tx/8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf), [`30348db6…c535`](https://stellar.expert/explorer/testnet/tx/30348db658472ca87ea686bc54f30400f4ac795b37078f5f06ac23500029c535)
- Oracle match on v2: [`3eb952d6…ee90`](https://stellar.expert/explorer/testnet/tx/3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90), [`e487ba7a…9c44`](https://stellar.expert/explorer/testnet/tx/e487ba7a08a0f021e8ca5064e1bfd1510e918cafb1da9f64bb7da249272e9c44)
- drand submit and reveal on beacon v1: [`bfafce34…424b`](https://stellar.expert/explorer/testnet/tx/bfafce346a7206074b9117e8654971b81dbe809d6315ecbb8e1492a1fd8b424b), [`c99b452b…cd84`](https://stellar.expert/explorer/testnet/tx/c99b452b24febbc85eeaba1620642e1835b093a4107e3f6148cbfa34bd95cd84)
- USDC margin path, v2 session #15: swaps [`5b914622…16f4`](https://stellar.expert/explorer/testnet/tx/5b914622f8eaf63771c8c61342465d7d3a041dda0c22c07d74cec94dabaf16f4) [`d958b63b…b852`](https://stellar.expert/explorer/testnet/tx/d958b63bfa2516e1b8e900b975d7639b5e78c0198b16f25ba258276e0a66b852), open [`a6a05223…84ab`](https://stellar.expert/explorer/testnet/tx/a6a05223b666935d6a9064e5aca4e01869166a53842624174aa330a53ab184ab), deposits [`d1c6ae88…18a0`](https://stellar.expert/explorer/testnet/tx/d1c6ae884392a3f878b4e91ef8e70a4a3c993524e157eb50ef6eb6bf353918a0) [`255f362a…0ceb`](https://stellar.expert/explorer/testnet/tx/255f362a043ac7b9fa51b1f3536f06f8f24847d7c03acfb7cfcab07f01fe0ceb), refund [`9fbb8c33…2149`](https://stellar.expert/explorer/testnet/tx/9fbb8c33c6e914edf0444dec895d42b280dd691842e2eec1d7afae2eb5552149)
- Native XLM path, v2 session #16: refund [`2be4e751…62d9`](https://stellar.expert/explorer/testnet/tx/2be4e751750d7c9f3eddfeeb045c1dad42327524f7e4185a75a8ad37d07462d9)
