# Lathra: Stellar Hacks: Full Orbit submission

## Project name

Lathra

## One line

Random numbers and secrets for any Stellar app.

## Summary

A smart contract can't roll dice, and it can't keep a secret. Lathra gives any Stellar app both: random numbers with a proof that Stellar checks, and private sessions that settle on chain, with accounts encrypted under FHE, a secure machine whose Intel proof the contract reads, and a zero-knowledge proof for the auction. Try to cheat, and Stellar refuses. On testnet, with test money. No audit.

## The problem

A contract can't roll dice: Stellar's own documentation warns that its built-in random function starts from data that validators control. And a contract can't keep a secret: whatever it reads, everybody reads. So a fair raffle, a sealed bid or a private position can't run on Stellar by themselves. Lathra (Greek for "in secret") gives an app both.

## 1. Random numbers, with a proof

After `connect`, one line on your page, `lathra.random({ min: 1, max: 100 })`, or two calls from your contract. About half a minute later you have a number that Stellar has checked.

**We can't hide a number we don't like. We don't know it either.** Our half is a BLS signature over your request, and it is on Stellar before the other half exists: a drand round that is still to come. From then on anybody can finish the draw. To know a number early or to steer it, somebody needs our key and most of drand's operators, or Stellar validators who hold the ledger's clock back several ledgers in a row.

The contract has no admin, holds no money, and nobody can change its code or key. `examples/raffle` is a whole app on it: tickets, a pot, and everybody's money back if no number comes. In our trial 20 wallets bought 200 tickets in two raffles, up to 20 in one ledger, and none failed.

## 2. Accounts that stay encrypted while they are calculated (FHE)

In private perps, each trader's position, cost and cash are encrypted numbers. The margin check, the fill, the funding and the liquidation check run on them without opening them. Your order itself arrives sealed and is opened inside the server to be matched; the accounts are what stays encrypted. The page shows what the server holds next to what you see. Opened are the yes or no of each check, your own account for you after each match, all positions when one is closed by force, and both final amounts. The key is in the same program, so this is a second lock behind the secure machine, not a replacement for it.

What you win in any session can go onto an encrypted account of yours. The server reads the payout from the contract and adds it without opening the account. Only you can have the sum opened, and it comes sealed to you.

It is slow and we show it: about two and a half minutes for a match on our public server, and 6 to 7.5 minutes on the small secure machine of December 25.

## 3. A secure machine that Stellar checks (Intel TDX)

Our stricter contract takes a signing key only with Intel's proof of the exact program that runs, and it checks that proof itself, inside Soroban. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. The auction with a proof was not in it. That machine is deleted.

## 4. A winner that is proven (zero knowledge)

In the sealed auction the contract refuses a wrong winner and a wrong price: it pays only with a Groth16 proof that the highest of the committed bids won and that the price is the second highest. The price is one of the losing bids. We don't say whose, but with two or three bidders somebody can work it out. Every other losing bid stays hidden. We made the proof's key ourselves, so on that step you trust that we threw its secret away. This covers the auction only. The server still sees the bids, and it can refuse to prove; then everybody is paid back.

## 5. Try to cheat, and Stellar says no

https://lathra-stellar.vercel.app/cheat has five lies: name another winner, change the price, flip one bit of a random number's proof, use another drand round, take the whole pot. You send each to the live contract yourself, and you get the failed transaction as a receipt.

## 6. Sealed offers that nobody can open early, not even us

In the open tender a buyer locks the budget in a contract and everybody seals an offer to a drand round that is still to come. Until then no key exists, so no server of ours could read it, and none is involved. After the round everyone can read every price. Stellar checks each opening against the sealed offer, pays the lowest one within the budget and sends the deposits of all opened offers back. An offer that nobody opens in time can lose its deposit. If drand stops, anybody can send everybody's money back seven days after the end.

Here you trust drand's network, not us. All prices become public at the end, the losing ones too. If losing offers have to stay secret, use the private session above. https://lathra-stellar.vercel.app/demos/open-tender

## 7. For AI agents, too

An MCP server gives Claude or another agent a throwaway wallet and twelve tools: draw a number, check anybody's number from Stellar and drand alone, open a sealed auction or a tender of either kind, bid, and get paid. One tool tells the agent who could read its bid.

On https://lathra-stellar.vercel.app/demos/agents a job is given out this way. Three simple bots of ours, not AI, offer random prices in secret. The lowest is paid, and the two losing offers are told to nobody.

## Everything else an app gets

- **Three functions make an app:** how it opens, what a message does, how it ends. Hand it in as one wasm file and it is live under its own sha256.
- **Your page needs five calls:** `open`, `deposit`, `send`, `on`, `settle`.
- **Sealed messages** in both directions, filled up to one size. Your app's rules decide who sees what.
- **Two signatures on every payout,** ed25519 and ML-DSA-65, the post-quantum signature that came with Protocol 30, in one transaction.
- **The payouts have to add up to the pot,** and go only to the players. The contract checks it.
- **Paid with your laptop closed.** If nobody settles in time, anybody can send every stake back.
- **Prices** from the Reflector oracle, checked by the contract. **Bots or a friend** as the other side. **An explorer** that checks our proofs in front of you.
- **Nobody can change our contracts' code,** not even we. The random numbers, drand's rounds, the proven auction and the open tender have no admin at all. In the one for secure machines our key decides which program counts as ours; it can't move money.

## How it uses Stellar

BLS12-381 checks both halves of a random number, BN254 checks the zero-knowledge proof, P-256 checks Intel's proof, and ML-DSA-65 checks the second signature. All of it runs in Soroban contracts.

- Random numbers: [CBV7DHOW...66ZZ](https://stellar.expert/explorer/testnet/contract/CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ)
- drand's rounds: [CD76ADCV...FE3G](https://stellar.expert/explorer/testnet/contract/CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G)
- The raffle: [CDFWG73G...FHPZA](https://stellar.expert/explorer/testnet/contract/CDFWG73G4REKGQL52OCFVUPEBPRE2I6MFKG2G4SWQVKM55XPVB4FHPZA)
- Sessions: [CAVM2KO2...GR3O](https://stellar.expert/explorer/testnet/contract/CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O)
- Sessions for secure machines: [CDM23UVU...PQ2P](https://stellar.expert/explorer/testnet/contract/CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P)
- The proven auction: [CAWJJ6EO...USJC](https://stellar.expert/explorer/testnet/contract/CAWJJ6EO25FDX7ZRIK5IUJBPQSAUENZYNUXWO5JTHMJF27HZ3JXDUSJC)
- The open tender: [CDE4YBJZ...3FNAR](https://stellar.expert/explorer/testnet/contract/CDE4YBJZBDHRTCQXB47L7EOAHTUGFEMUTIT4A2TGZMSFCVFIOIO3FNAR)

## Transactions

- [A raffle asks for a number nobody knows yet](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d). Our own test wallets hold the tickets.
- [Our half, a proof the contract checks](https://stellar.expert/explorer/testnet/tx/28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41).
- [drand's half, and the number is there](https://stellar.expert/explorer/testnet/tx/da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5).
- [The raffle pays its winner 50 XLM](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0).
- [Stellar takes a secure machine's keys on Intel's proof](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). December 25. The machine is deleted since.
- [Private perps with encrypted accounts, paid from that machine: 98.573 and 101.427 USDC](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad).
- [A handed-in app, paid from the same machine](https://stellar.expert/explorer/testnet/tx/b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2).
- [A result signed without such a proof is refused](https://stellar.expert/explorer/testnet/tx/8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670). Failed on purpose.
- [An auction paid on its zero-knowledge proof](https://stellar.expert/explorer/testnet/tx/3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0). December 26, on a server that is not attested.
- [The same proof with another winner is refused](https://stellar.expert/explorer/testnet/tx/43a11348fdd1dc20556ca557b88a40d3d6b996b28a0a9f97229382058ac89011). Failed on purpose.
- [A payout with 0.0000001 XLM too much is refused](https://stellar.expert/explorer/testnet/tx/0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db). Failed on purpose.
- [And so is one without the post-quantum signature](https://stellar.expert/explorer/testnet/tx/6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5). Failed on purpose.

Every one is on the contracts that are live now. More, with the code behind each: `docs/PROOF.md`.

## The open tender's transactions

- The open tender, with our own test wallets: [an offer is sealed](https://stellar.expert/explorer/testnet/tx/376165ceff7b1f8d42264a593a00e29fc70864d6fd08af38b971ca6172c77321), [a changed price is refused](https://stellar.expert/explorer/testnet/tx/0de40e5f44d2e21f268dc84ac478cdd48601e1790b85776928b99b649aa6d77e), [the lowest offer is paid](https://stellar.expert/explorer/testnet/tx/0cea7fc141de029ae201b974f8ef4263a4a38ca4614f551615f3ea5f6cf306f6)

## What it does not do

- **Our public server is not a secure machine.** Other players can't see what you send. We run that server, so we could. The page says so.
- **We can refuse to prove a number, or be slow.** We would do it without knowing the number. The raffle then pays everybody back.
- **With real money the random numbers need a longer lead:** 10 drand rounds in place of 4, about 18 seconds more, so that a lagging ledger clock can't help anybody easily.
- **Only the auction has a zero-knowledge proof.** In the open tender the contract picks the winner itself. In every other app, the sealed tender too, you trust the program, and whoever runs the server, to name the right winner.
- **Payouts are public.** In an auction they show the winner and the price.
- Testnet only. No audit.

## How it is tested

TESTING.md records 573 passing tests across its listed runs, 81 of them on Stellar testnet (one needs our key). `pnpm verify` asks the live contracts and looks up every transaction in the README and in `docs/PROOF.md`. `pnpm promises` tries 21 promises against the live server; the one about a secure machine can't be tried there. Neither needs a key.

## Who it is for, and who else is there

For anybody who builds on Stellar and needs luck or a secret: raffles, games, auctions, tenders, trading, and agents that shouldn't show each other their prices.

NibrasD's Stellar VRF is on mainnet since December 6 and uses the same two sources; take it if you need numbers on mainnet today. There the operator sees a number seconds before publishing it and can keep it back, for a refund. With Lathra nobody can keep it back once our proof is on chain. MagicBlock runs private sessions on Solana, in production and for programs of any size; ours are for two to six players. tenderbox hides bids on Stellar with no operator, for sales of many units at one price. Terna says it keeps quotes shut with a drand lock, the way our open tender does. Our repository says what the first three do better.

## Built in the contest period

Nothing of Lathra existed before December 14. The first commit is from December 17, and the whole history is in the repository. Three small helpers are shared with our other entries of the same days, and `docs/HISTORY.md` names them. Not ours: Zama's FHE library, Intel's sample proofs and the open-source tool that checks them off chain, circom's tools, drand's numbers, Reflector's prices and Circle's test USDC. The pictures were made with ChatGPT.

## Try it in three minutes

1. Open https://lathra-stellar.vercel.app. There is nothing to install and no account.
2. Press **Draw 1 to 100**. Your browser makes a test wallet and signs one transaction. In about half a minute you have a number, with links to its three transactions on Stellar.
3. Click the time in the card **Stellar checks it**, then press **Change one bit**. The live contract refuses the changed proof.
4. Open https://lathra-stellar.vercel.app/demos/auction, pick a bid and press **Seal my bid**. Two bots bid too. After about a minute you see who won and the price, which is the second highest bid. The others are never shown. Then open https://lathra-stellar.vercel.app/cheat and press **Send all five**: Stellar refuses each lie, and you get five failed transactions.
5. Open https://lathra-stellar.vercel.app/demos/open-tender, pick a price and press **Seal my price**. For about a minute no key exists for it. Then all three prices turn over. About a minute and a half later Stellar pays the lowest. Keep the page open until then.
6. Open https://lathra-stellar.vercel.app/trade/encrypted for a round on encrypted accounts: your numbers on the left, what the server holds on the right. Press **Start a round**. A match takes about two and a half minutes. One round runs at a time; if somebody is playing, **The last encrypted round** shows one that is over.
7. For developers: `docs/BUILD.md` in the repository is your own private app in about five minutes.

## Team

Nick: product, design and engineering.

## Tags

Stellar, Soroban, Rust, VRF, FHE, Zero-knowledge, Intel TDX, drand, ML-DSA-65, Post-quantum, MCP, SDK, Infrastructure, Privacy, Reflector, TypeScript, React

## Links

- Repo: https://github.com/nickthelegend/lathra
- Web app: https://lathra-stellar.vercel.app
- SDK: https://github.com/nickthelegend/lathra/releases/tag/v0.4.0
- Video: https://lathra-stellar-film.vercel.app
