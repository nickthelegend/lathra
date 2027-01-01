# Lathra: Stellar Hacks: Full Orbit submission

## Project name

Lathra

## One line

Privacy infrastructure for Stellar.

## Summary

Privacy infrastructure for Stellar. Everything on Stellar is public. Lathra gives Stellar apps encrypted accounts, sealed inputs, a secure machine, zero-knowledge proofs and random numbers that Stellar checks, through one SDK. Other apps are built on it: our demos are encrypted perps, a sealed auction, a tender that nobody can open early, and a raffle. On testnet, with test money. No audit.

## What it is

Everything on Stellar is public: your position, your bid, your next move. So an app for trading, auctions or tenders shows everybody what should stay hidden until the end.

Lathra (Greek for "in secret") is privacy infrastructure for Stellar. Other apps are built on it. An app calls one SDK, Lathra does the private part, and contracts on Stellar hold the money, check the result and pay. It has four building blocks:

- **FHE:** run code on encrypted numbers, and keep accounts that stay encrypted while the server calculates on them.
- **A secure machine:** a contract on Stellar checks Intel's proof of it.
- **Zero-knowledge:** an auction that pays only on a proof of the winner and the price.
- **Random numbers:** each with a proof that Stellar checks.

Under them, every message of a session is encrypted in the browser.

## 1. Code on encrypted numbers (FHE)

`@lathra/sdk/fhe` calculates on numbers while they stay encrypted:

- **You** encrypt a number in your browser, with the engine's public key.
- **The relayer** carries sealed bytes. It has no key.
- **The engine** adds, subtracts, multiplies and compares the ciphertexts, without opening them.
- **You** sign, and the engine opens that one answer and seals it to your browser.

https://lathra-stellar.vercel.app/fhe is an editor with five examples. Press **Run** and the code runs on our real engine. Beside it you see what you, the relayer and the engine had of every number. Change the code and run it again. The engine holds the decryption key, and on our public server that is us.

**Accounts that stay encrypted.** In private perps each trader has three numbers: position, cost and cash. In an encrypted round each of them is a ciphertext of 526,872 bytes. The margin check, the fill, the funding and the liquidation check are calculated on the ciphertexts, with Zama's TFHE library. https://lathra-stellar.vercel.app/trade/encrypted shows what you see next to what the server holds.

Opened are the yes or no of each check, your own account for you after each match, all positions when one is closed by force, and both final amounts. Your order is not under FHE: it arrives sealed and is opened inside the server to be matched.

What you win in any session can be added to an encrypted total of yours, without opening it. The payout itself stays public.

It is slow: a match takes about one and a half to two and a half minutes on our public server. [A round played on the live page on December 31, and paid](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f).

## 2. A secure machine that Stellar checks (Intel TDX)

A secure machine is built to keep the messages and the keys from everybody outside, also from whoever rents it. Our strict contract takes a signing key only with Intel's proof of the exact program that runs, and it checks that proof itself, inside Soroban. On December 25 Lathra ran in a real one for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted, and none runs now.

## 3. A winner that is proven (zero-knowledge)

In the sealed auction every bidder locks a bid on Stellar. The contract pays only on a Groth16 proof that the winner and the price follow from those bids. No signature stands in for it, ours included. The list of bids is never published. The price is the second highest bid or the reserve, and with two or three bidders somebody can work out whose bid it was.

## 4. Sealed inputs and a time lock

Every message is sealed in the browser, in pieces of one size, and your app's rules decide who is told what.

In the open tender each offer is sealed to a drand round that is still to come. Until then no key exists, so we can't open it early either, and no server of ours is involved. That rests on drand's network. After the round everybody can read every price. Stellar checks each opening, pays the lowest offer within the budget and sends the deposits of all opened offers back. An offer that nobody opens in time can lose its deposit. https://lathra-stellar.vercel.app/demos/open-tender

## 5. Random numbers

One line on your page, `lathra.random({ min: 1, max: 100 })`, or two calls from your contract. About half a minute later you have a number that Stellar has checked. Our half is a signature over your request, and it is on Stellar before the other half exists: a drand round that is still to come. So we don't know the number when we sign, and after that we can't hold it back. To know it early or to steer it, somebody needs our key and most of drand's operators, or Stellar validators who hold the ledger's clock back several ledgers in a row. `examples/raffle` is a whole app on it.

## 6. Build your own app, with one SDK

- **One install:** `npm install @lathra/sdk @stellar/stellar-sdk` (https://www.npmjs.com/package/@lathra/sdk).
- **Your page needs five calls:** `open`, `deposit`, `send`, `on`, `settle`.
- **Three functions make an app:** how it opens, what a message does, how it ends. Hand it in as one wasm file and it is live under its own sha256. You run no server and write no contract.
- **Two signatures on every signed result,** ed25519 and ML-DSA-65, the post-quantum signature that came with Protocol 30, in one transaction.
- **The payouts have to add up to the pot,** and go only to the players. The contract checks it.
- **Paid with your laptop closed.** For the auction, the sealed tender and the game our server sends a finished result to Stellar itself, also after a restart. [One paid that way](https://stellar.expert/explorer/testnet/tx/1561b2270c26f0151a66232266a67873a6c08e991b9ac1ce422fea13d216c479). If nobody settles in time, anybody can send every stake back.
- **Tools for AI agents:** an MCP server gives an agent a throwaway wallet and twelve tools to bid, open a tender, get paid and draw a number. One of them says who could read its bid.

## Built on Lathra

Our demos, each on its own page: [encrypted perps](https://lathra-stellar.vercel.app/trade/encrypted), [a sealed auction](https://lathra-stellar.vercel.app/demos/auction), [an open tender](https://lathra-stellar.vercel.app/demos/open-tender), [three bots that bid for a job in secret](https://lathra-stellar.vercel.app/demos/agents), [a sealed tender](https://lathra-stellar.vercel.app/demos/tender) that is handed in as a file like yours, [rock paper scissors](https://lathra-stellar.vercel.app/demos/rps) and [a raffle](https://lathra-stellar.vercel.app/random). The bots are simple programs, not AI, and they are labelled.

## How it uses Stellar

P-256 checks Intel's proof, BN254 checks the zero-knowledge proof, BLS12-381 checks both halves of a random number, and ML-DSA-65 checks the second signature. All of it runs in Soroban contracts.

- Sessions, and the encrypted rounds: [CAVM2KO2...GR3O](https://stellar.expert/explorer/testnet/contract/CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O)
- Sessions for secure machines: [CDM23UVU...PQ2P](https://stellar.expert/explorer/testnet/contract/CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P)
- The proven auction: [CAWJJ6EO...USJC](https://stellar.expert/explorer/testnet/contract/CAWJJ6EO25FDX7ZRIK5IUJBPQSAUENZYNUXWO5JTHMJF27HZ3JXDUSJC)
- The open tender: [CDE4YBJZ...3FNAR](https://stellar.expert/explorer/testnet/contract/CDE4YBJZBDHRTCQXB47L7EOAHTUGFEMUTIT4A2TGZMSFCVFIOIO3FNAR)
- drand's rounds: [CD76ADCV...FE3G](https://stellar.expert/explorer/testnet/contract/CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G)
- Random numbers: [CBV7DHOW...66ZZ](https://stellar.expert/explorer/testnet/contract/CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ)
- The raffle: [CDFWG73G...FHPZA](https://stellar.expert/explorer/testnet/contract/CDFWG73G4REKGQL52OCFVUPEBPRE2I6MFKG2G4SWQVKM55XPVB4FHPZA)

## Encrypted rounds and the open tender

- [An encrypted round on the live page, December 31: 99.937 and 100.063 USDC](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f)
- The open tender, with our own test wallets: [an offer is sealed](https://stellar.expert/explorer/testnet/tx/376165ceff7b1f8d42264a593a00e29fc70864d6fd08af38b971ca6172c77321), [a changed price is refused](https://stellar.expert/explorer/testnet/tx/0de40e5f44d2e21f268dc84ac478cdd48601e1790b85776928b99b649aa6d77e), [the lowest offer is paid](https://stellar.expert/explorer/testnet/tx/0cea7fc141de029ae201b974f8ef4263a4a38ca4614f551615f3ea5f6cf306f6)

## Transactions

In the order of the page's own list, https://lathra-stellar.vercel.app/proof. All with our own test wallets.

- [A raffle asks for a number nobody knows yet](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d).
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

## What isn't real yet

Testnet, test money, no audit. And:

- **The FHE key is on the same server that calculates.** So today encryption guards against memory dumps, logs and mistakes, not against us. A secure machine is built to keep the key from us too. Stellar doesn't check the FHE calculation itself.
- **Our public server is not attested.** We run it, so we could read what players send. Other players and Stellar can't.
- **We made the auction's zero-knowledge key ourselves.** On that step you trust that we threw its secret away. The server that makes the proof reads the bids. It can refuse to prove, and then everybody is paid back.
- **FHE is in the SDK, in our perps and in the encrypted total.** The rules of an app you hand in can't use it yet.
- **Only the auction and the open tender have their winner checked by a contract.** In every other app you trust the program, and whoever runs the server, to name the right one.
- **We can refuse to prove a random number, or be slow.** We would do it without knowing the number. With real money it needs a longer lead: 10 drand rounds in place of 4, about 18 seconds more.
- **Payouts are public.** In an auction they show the winner and the price.

## Security

Nobody can change our contracts' code, not even we. The random numbers, drand's rounds, the proven auction and the open tender have no admin at all. In the contract for secure machines our key approves programs. It can't withdraw a stake, but a program it approved could sign an unfair payout among the players. You can send five false results to the live contracts yourself and read why each is refused: https://lathra-stellar.vercel.app/cheat

## How it is tested

591 tests pass across separate runs, 81 of them on Stellar testnet (one needs our key). `pnpm verify` asks the live contracts and looks up every transaction in the README's proof table and in `docs/PROOF.md`. `pnpm promises` tries 21 promises against the live server; the one about a secure machine can't be tried there. Neither needs a key. On every push to main GitHub's CodeQL scans the code too. A serious finding fails the run until somebody has read it and written down why it is fine.

## Who it is for, and who else is there

For teams on Stellar whose app has something to hide until it is settled: trading, auctions, tenders, games, and agents that shouldn't show each other their prices. Everybody can read what a contract stores. Today such a team asks people to trust its server, or builds the cryptography itself. Lathra could earn a small fee for each session and each draw; today it takes none. We know of no outside project that uses it yet.

MagicBlock runs private sessions on Solana, in production and for programs of any size; ours are for two to six players. tenderbox hides bids on Stellar with no operator, for sales of many units at one price. Terna says it keeps quotes shut with a drand lock, the way our open tender does. NibrasD's Stellar VRF is on mainnet since December 6 and uses the same two sources as our random numbers; take it if you need numbers on mainnet today. There the operator sees a number seconds before publishing it and can keep it back, for a refund. Our repository says what MagicBlock, tenderbox and Stellar VRF do better.

## Built in the contest period

Nothing of Lathra existed before December 14. The first commit is from December 17, and the whole history is in the repository. Three small helpers are shared with our other entries of the same days, and `docs/HISTORY.md` names them. Not ours: Zama's FHE library, Intel's sample proofs and the open-source tool that checks them off chain, circom's tools, drand's numbers, Reflector's prices and Circle's test USDC. The pictures were made with ChatGPT.

## Try it in three minutes

1. Open https://lathra-stellar.vercel.app/fhe and press **Run**. Your browser encrypts 4,200 and 900, the engine adds them without opening them, and opens the answer only for your signature: 5,100. It takes a few seconds. Then change the numbers, or pick another example.
2. Open https://lathra-stellar.vercel.app/trade/encrypted/last. It is a recorded round on encrypted accounts: on the left what the trader saw, on the right what the server held. It plays at four times the speed.
3. Play one yourself: open https://lathra-stellar.vercel.app/trade/encrypted and press **Start a round**. There is nothing to install and no account, and your browser makes a test wallet. It takes about four minutes. One round runs at a time; if somebody is playing, the page says when it is free.
4. Open https://lathra-stellar.vercel.app/demos/auction, pick a bid and press **Seal my bid**. Two bots bid too. After about a minute you see who won and the price, which Stellar paid on a zero-knowledge proof. The list of bids is never shown.
5. Open https://lathra-stellar.vercel.app/demos/open-tender, pick a price and press **Seal my price**. For about a minute no key exists for it. Then all three prices turn over. About a minute and a half later Stellar pays the lowest. Keep the page open until then.
6. Open https://lathra-stellar.vercel.app/random and press **Draw 1 to 100**. In about half a minute you have a number, with links to its three transactions on Stellar.
7. For developers: `docs/BUILD.md` in the repository is your own private app in about five minutes.

## Team

Nick: product, design and engineering.

## Tags

Stellar, Soroban, Privacy, Infrastructure, FHE, Intel TDX, Zero-knowledge, drand, VRF, ML-DSA-65, Post-quantum, SDK, MCP, Rust, Reflector, TypeScript, React

## Links

- Repo: https://github.com/nickthelegend/lathra
- Web app: https://lathra-stellar.vercel.app
- SDK: `npm install @lathra/sdk @stellar/stellar-sdk` (https://www.npmjs.com/package/@lathra/sdk), release https://github.com/nickthelegend/lathra/releases/tag/v0.5.1
- Film: https://lathra-stellar-film.vercel.app
