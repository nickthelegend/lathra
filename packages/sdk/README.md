# @lathra/sdk

**Privacy infrastructure for Stellar.** For the browser and Node 22+.

Everything on Stellar is public. Lathra gives Stellar apps encrypted accounts, sealed inputs, a secure machine, zero-knowledge proofs and random numbers that Stellar checks, through one SDK.

```sh
npm install @lathra/sdk @stellar/stellar-sdk
```

```ts
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());        // a throwaway key; testnet gives it its XLM

// a private session, in five calls: open, on, deposit, send, settle
const s = await lathra.open("rps", { players: [lathra.address, "bot"], stake: 10 });
s.on("message", (m) => console.log(m));                // only what the app tells you
await s.deposit();
await s.send({ hand: "rock" });                        // sealed here
console.log(await s.settle());                         // checked, then paid out on Stellar

// a random number with a proof that Stellar checks: about half a minute
const { number, id } = await lathra.random({ min: 1, max: 100 });
```

## Calculate on encrypted numbers

Node needs `npm i node-tfhe@1.8.2` for it, a page `npm i tfhe@1.8.2`: Zama's library.

```ts
import { Fhe } from "@lathra/sdk/fhe";
import { Keypair } from "@stellar/stellar-sdk";

const me = Keypair.random();
const sign = (text: string) => Buffer.from(me.sign(Buffer.from(text))).toString("hex");
const fhe = await Fhe.connect({ address: me.publicKey(), sign });

const salary = await fhe.encrypt(4200);                // here, on your computer
const bonus = await fhe.encrypt(900);
const total = await fhe.add(salary, bonus);            // at the server, still encrypted
console.log(await fhe.decrypt(total));                 // you sign, and only you get the answer: 5100
```

The relayer in between has no key. The server that calculates has it, and on Lathra's public one that is us.

## What is in it

| | |
|---|---|
| Encrypted accounts (FHE) | `@lathra/sdk/fhe`, [private perps on ciphertexts](https://github.com/nickthelegend/lathra/blob/v0.5.1/docs/FHE.md), and an encrypted total of what a player won |
| A secure machine | `connect` checks Intel's proof by itself when one runs. None runs now |
| Zero-knowledge | `open("auction", …)`: the contract pays only on a proof of the winner and the price |
| Sealed inputs, time lock | `send` seals every message. `sealBid` locks an offer until a drand round |
| Random numbers | `random`, and `checkRandom` for anybody's |

Stellar testnet only, unaudited. Lathra's public server is not attested: whoever runs it can read what the players send.

- [All of it](https://github.com/nickthelegend/lathra/blob/v0.5.1/docs/SDK.md)
- [Your own private app in five minutes](https://github.com/nickthelegend/lathra/blob/v0.5.1/docs/BUILD.md)

MIT, Copyright (c) 2026 Nivesh Gajengi.
