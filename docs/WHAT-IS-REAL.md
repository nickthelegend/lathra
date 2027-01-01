# What is real, and what is not

Lathra is privacy infrastructure for Stellar, on testnet, with test money and without an audit. This is the state of each part.

| Part | State |
|---|---|
| Accounts that stay encrypted while the server calculates on them | **Real**, in private perps: the round **Encrypted** on the trading page, on a second server of ours, one round at a time. Its key is on that server too, so it is **no protection against us**. "The last encrypted round" is a recording of a round we played against our own bot, with its transactions |
| A total that stays encrypted (the step "Pay" of the bots' job) | **Real**, where the server keeps such accounts: the payout is read from Stellar and added to a ciphertext. **It hides no payment**, because every payout is on Stellar, and the key is in the same program. [How](FHE.md#what-a-player-has-won) |
| The secure machine | On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. Stellar checked Intel's proof of it: [its program allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [its key registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). **The public server has never run in one, and the auction with a proof has not either.** [What it did](PROOF.md#the-secure-machine-december-25) |
| The check of Intel's proof in the contract | **Real**, run on Intel's sample and on [our own machine's](proof/2026-12-23/README.md) |
| [The auction's proof](ZK.md) | **Real**: the contract pays only on a zero-knowledge proof of the winner and the price. The server that makes it reads the bids. It has never run in a secure machine |
| [The open tender](OPEN-TENDER.md) | **Real**, on testnet: offers are sealed to a drand round, and the contract pays the lowest eligible offer opened on time. A missing opening can change the winner and cost a deposit. No server of ours is in it, so you trust drand's network and the page. All prices are public at the end. The two bots on the page are test wallets with random prices |
| A message, hidden from the network and from everybody reading Stellar | **Real**: what a player sends and what the app answers is ciphertext in pieces of one size (a message over 1,792 bytes takes two or three). At the end everybody sees the payouts. [What stays public](SECURITY.md#what-stays-public) |
| A message, hidden from the other players | **Real by the app's rules, and it rests on the operator.** Each player gets only what the rules name for them. The machine has every message, so without attestation nothing proves this to you |
| A message, hidden from the operator | **Not today.** Whoever runs the server could change the program and read it. Only a secure machine hides it from them |
| [Random numbers](VRF.md) | **Real**, on testnet: our key's signature and drand's, both checked by the contract. We can refuse to prove a number, or be slow, without knowing it. With real money the lead should be longer than the 4 rounds it has here |
| Your own app on our server | **Real**: hand in a wasm file, open it by its address, play with test money. It can't reach anything outside its session. **That our server runs the code it was handed is our word:** it is not attested and could run other code. The SDK only makes us put the app's sha256 into the session's hash on Stellar before you pay, and into the signed log |
| Stakes, settlement and refunds | **Real**, on testnet with test XLM and test USDC |
| The auction, rock paper scissors and private perps on the page | **Real**, on a server we run. It is **not attested** |
| The bots that bid for a job on the page | **Real**, on testnet: the sealed tender with three bots of our server, a random number, and the payout. The bots are simple programs, not AI: their offers are random. An AI agent of yours can bid through [our MCP server](MCP.md). The two that lose are in nothing this page is told, in no answer of the server and in no byte on Stellar ([the test](../packages/sdk/test/testnet/agents.testnet.test.ts)); **we run the server and could read them**. Who won is our server's word: the proof in its fourth step is from another auction, and says so |
| The server for AI agents | **Real**, on testnet, with a throwaway wallet of its own and our public server, so an agent's bid is **not hidden from us**. [How it is used](MCP.md) |
| The other players when you play alone | **Bots**, labelled. They put in real test money and can lose. Their bids and hands are random |
| Audit | None |

What the operator can see, line by line: [Security](SECURITY.md#what-can-the-operator-see).

## Who checks what

| Part | What it does | Checked by |
|---|---|---|
| **A server without attestation (what runs today)** | Opens the sealed messages, plays by the app's rules and signs the result with an ed25519 and an ML-DSA-65 key. | **The Soroban contract**: both signatures, the deadline, the session's drand number, the oracle price if the app has one, and that the payouts are the pot. **The SDK**, before it sends: also that each message of yours is in the log and the luck was made as promised. Nobody checks what the server reads, nor that it kept to the rules. |
| **A secure machine (December 23 and 25; none runs now)** | The same, in Intel TDX. Its proof binds the two signing keys and the key that messages are sealed to. | **The Soroban contract**: quote signature, QE report, PCK chain to the pinned Intel root, QE identity, debug bit, measurement allowlist, key binding. TCB, CRLs and the event log are checked off chain by `lathra-verifier` (dcap-qvl). |
| **A random number (VRF)** | Our key signs the draw; then drand signs a round that did not exist yet. The number is a hash of both. | **The VRF contract**: our signature, before it names the round. **The beacon contract**: drand's. **The SDK**: both once more, and the hash, on your computer. |
| **Beacon randomness** | drand quicknet. An app's luck is a drand number hashed with a secret the machine committed to before. This is beacon randomness, **not a VRF**. | **The beacon contract**: BLS12-381 pairing plus a G1 subgroup check. **The hub**: the secret's hash is stored when the session opens. |

Private perps trade XLM-PERP: test USDC margin, up to 10x, long or short, market or limit, funding toward the Reflector mark, liquidations against it, and every batch cleared at one price.

## Fees on testnet can jump

On Dec 22, 2026 Stellar's testnet held more data than its settings aim for, and opening a round went from about 1 XLM in the morning to 239 XLM in the afternoon. At 18:40 UTC the network raised that limit from 7 to 9 GB, and a first round cost 1.4 XLM again. It can come back when testnet passes 9 GB. The Trade page shows the live fee before you start. A big fee goes inside a fee bump, and if the wallet runs short the app gets more free test XLM by itself. The Dec 22 extension covered entries present at 18:46 UTC through June 20, 2027. Later hub rounds start with 60 days of storage. Numbers: [TESTING.md](../TESTING.md#storage-rent-on-testnet-dec-22-2026).
