# @lathra/sdk

Random numbers and private sessions for any Stellar app. For the browser and Node 22+.

```sh
npm install @lathra/sdk @stellar/stellar-sdk
```

```ts
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());        // a throwaway key; testnet gives it its XLM

// a random number with a proof that Stellar checks: about half a minute
const { number, id } = await lathra.random({ min: 1, max: 100 });

// a private session, in five calls: open, on, deposit, send, settle
const s = await lathra.open("rps", { players: [lathra.address, "bot"], stake: 10 });
s.on("message", (m) => console.log(m));                // only what the app tells you
await s.deposit();
await s.send({ hand: "rock" });                        // sealed here
console.log(await s.settle());                         // checked, then paid out on Stellar
```

Stellar testnet only, unaudited. Lathra's public server is not attested: whoever runs it can read what the players send.

- [All of it](https://github.com/nickthelegend/lathra/blob/v0.5.0/docs/SDK.md)
- [Your own private app in five minutes](https://github.com/nickthelegend/lathra/blob/v0.5.0/docs/BUILD.md)

MIT, Copyright (c) 2026 Nivesh Gajengi.
