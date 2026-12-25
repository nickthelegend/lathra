# @lathra/sdk

Private sessions for any Stellar app, in five calls: `open`, `deposit`, `send`, `on`, `settle`. For the browser and Node 22+.

```ts
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());        // a throwaway key; testnet gives it its XLM
const s = await lathra.open("rps", { players: [lathra.address, "bot"], stake: 10 });
s.on("message", (m) => console.log(m));                // only what the app tells you
await s.deposit();
await s.send({ hand: "rock" });                        // sealed here
console.log(await s.settle());                         // checked, then paid out on Stellar
```

Stellar testnet only, unaudited. Lathra's public server is not attested: whoever runs it can read what the players send.

- [All of it](https://github.com/nickthelegend/lathra/blob/v0.4.0/docs/SDK.md)
- [Your own private app in five minutes](https://github.com/nickthelegend/lathra/blob/v0.4.0/docs/BUILD.md)

MIT, Copyright (c) 2026 Nivesh Gajengi.
