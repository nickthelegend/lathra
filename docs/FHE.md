# Accounts that stay encrypted while they are calculated

In private perps every trader has an account of three numbers: position, cost and cash. In an encrypted round each of them is a ciphertext ([TFHE](https://github.com/zama-ai/tfhe-rs), 64-bit signed integers), and the program calculates on the ciphertexts. This is fully homomorphic encryption, FHE: adding, multiplying and comparing numbers without opening them.

See it at [/trade/encrypted](https://lathra-stellar.vercel.app/trade/encrypted): the page shows what the server holds next to what you see. [The last round](https://lathra-stellar.vercel.app/trade/encrypted/last) is recorded. On your own computer: `pnpm start:encrypted`.

## What runs on encrypted numbers

| Step | The calculation | What is opened |
|---|---|---|
| May this order be placed? | `(cash + position × price − cost) × leverage ≥ \|position after it\| × price` | the yes or no |
| Fill | `position + size`, `cost + size × price` | nothing |
| Funding | `cash − position × rate` | nothing |
| Must this account be closed? | `(cash + position × price − cost) × limit < \|position\| × price` | the yes or no. If yes, the position, so that it can be closed, and every other trader's position, to find who takes it over |
| After a match | – | your own account, for you |
| The end | `cash + position × price − cost` | both final amounts, which Stellar then pays out |

The code: [`fhe.rs`](../crates/sequencer/src/fhe.rs) for the calculations, [`perps.rs`](../crates/sequencer/src/apps/perps.rs) for the rules, which are the same with and without encryption.

One encrypted number takes 526,872 bytes. The open one takes 8. After a match you see zeros in the bytes on the page, about three in every eight. Zama's library calculates with floating point numbers, and what is below their precision is rounded away.

## FHE in code

The same engine also calculates on numbers that you encrypt yourself. [The page](https://lathra-stellar.vercel.app/fhe) is an editor: change the code, run it, and see what you, the relayer and the engine each had of every number. The same from Node: [`examples/fhe`](../examples/fhe/README.md). The calls: [SDK.md](SDK.md#calculate-on-encrypted-numbers).

```ts
const salary = await fhe.encrypt(4200);
const total  = await fhe.add(salary, await fhe.encrypt(900));
await fhe.decrypt(total);   // 5100
```

The path of one number:

| | What happens | With which key |
|---|---|---|
| You | Zama's library encrypts the number in your browser: 16.7 KB. They are sealed once more, to the engine and your address, so nobody can hand them in as theirs. | the engine's public key, 33 KB. It only encrypts |
| The relayer | [Our gate](../apps/house/src/gate.ts), a program of its own, carries sealed bytes. It looks at how long they are and how often you ask. | none |
| The engine | [It calculates](../crates/sequencer/src/fhe_code.rs) on the ciphertexts, 263 KB each, and opens none. The result is a new ciphertext. | none needed for this |
| You | You sign that you want to see one result. | your Stellar key |
| The engine | It opens that one and seals the answer to a key your browser made for it. The relayer carries sealed bytes again. | the decryption key |

**The engine holds the decryption key,** and on our public server that is us. A secure machine is built to keep it from us too.

- **What the relayer knows:** your address, when you ask, and the size and hash of each ciphertext. From those and the time a step takes it may guess which step it was. It could leave something out. As long as the keys you hold are the engine's own, your browser notices when a step was swapped: the engine seals into each answer how the number was made.
- **What you have to trust the relayer with:** the engine's public keys reach you through it, and `@lathra/sdk/fhe` takes them as they come. A relayer that hands out keys of its own could read and change what you send. Ours doesn't, and both are run by us. A secure machine's quote covers the engine's key, but this client does not compare it yet.
- **Broken ciphertexts** are refused before anything is calculated. Somebody who has many crafted ones opened could still work out a key from the answers. So numbers from outside have a key of their own, and that one opens no trader's account.
- **Numbers** are whole, with 32 bits and a sign, and wrap around when they get larger. The engine keeps a ciphertext in memory for 10 minutes, 12 for an address and 48 in all.
- **One step at a time.** While a round of private perps is being matched, steps wait.

## What a player has won

The same kind of account adds up what somebody won in any session: `POST /accounts/<player>/pay` with the session's id. The server reads the payout from the contract, not from whoever asks, adds it to that player's ciphertext once, and answers with the ciphertext's hash before and after. Only the player can have the sum opened, with a signature, and it comes sealed to them ([`purse.rs`](../crates/sequencer/src/purse.rs); `payIn` and `openAccount` in the SDK). On an Apple M4 it took 0.4 seconds.

It hides no payment: every payout is on Stellar, so whoever adds up all of a player's knows the sum. No money is in the account, and it ends with the program.

## What it does not do

- **Your order is not under FHE.** It arrives sealed, is opened inside the server and matched there. What stays encrypted is the account it changes.
- **The key is in the same program.** Whoever can read all of its memory can read the key, too. So this is a second lock behind [the secure machine](ARCHITECTURE.md), for memory dumps, logs and mistakes, and not in place of it. On our public server, which is no secure machine, it is no protection against us.
- **Stellar can't check the calculation.** The contract checks the signatures, the price and that the payouts are the pot.
- **It is slow,** and it takes longer the more orders are checked. Both players, and whoever carries the line, can therefore tell roughly how many orders were checked, but not whose they were or what they said.

## How long a match takes

| Where | One match |
|---|---|
| Apple M4, 10 cores | 22 to 32 seconds |
| GitHub's Linux machine, 4 threads | 53 seconds |
| The same, 1 thread | 80 to 88 seconds |
| The secure machine of December 25, the smallest there is | 344 and 450 seconds |
| Our public server, December 26, one processor | 95 seconds |
| The same, December 30 | 144 seconds |

That secure machine paid the round out on Stellar: [98.573 and 101.427 test USDC](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad). So did our public server, 2 minutes 40 seconds after the round was opened: [99.87 and 100.13](https://stellar.expert/explorer/testnet/tx/83519a07a27c9b68be04e558b6e273ed62b302262f43d5968fad844cef31a361). On December 31 a round was played on the live page like a visitor would: 1,000 XLM long, matched on encrypted accounts, then cashed out, 2 minutes 45 seconds after the order. Stellar paid [99.937 and 100.063](https://stellar.expert/explorer/testnet/tx/39c8723c3ca7ca39d9dbc5edc944208936e1b08700abcd5142408d482ed6903f).

A quick round, the page's other choice, keeps the same accounts as plain numbers in memory and matches at once.

The library is Zama's, under the BSD-3-Clause-Clear licence. The accounts, the rules and the page are ours.
