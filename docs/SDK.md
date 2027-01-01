# @lathra/sdk

Privacy infrastructure for Stellar, as one package. Your app gets sealed messages, private sessions that Stellar pays out, an auction with a
zero-knowledge proof, offers under a time lock, encrypted totals, the check of a secure machine, and random numbers with a proof. Works in the browser and in Node 22+.

```sh
npm install @lathra/sdk @stellar/stellar-sdk
```

## A private session

Five calls: `open`, `deposit`, `send`, `on`, `settle`.

Two to six players put in the same stake. What they send is sealed in their browser and only the machine that runs your app opens it. When
the app is over, the machine signs who gets what, twice, once with a post-quantum key, and one Stellar transaction pays everybody.

**Lathra's public server is not attested.** Whoever runs it can read what the players send. Other players, the network and Stellar cannot.
Only a secure machine hides them from who runs it. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted.
Stellar checked Intel's proof of it: [its program allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [its key registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). [How to rent one](PHALA.md).

```ts
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());        // a throwaway key gets its test XLM by itself
const s = await lathra.open("rps", { players: [lathra.address, "bot"], stake: 10 });
s.on("message", (m) => console.log(m));                // what the app tells you, and only you
await s.deposit();
await s.send({ hand: "rock" });                        // sealed here
const { payouts, txHash } = await s.settle();          // ["20", "0"]
```

Your own app instead of `rps`: write three functions, hand the file in, open it by its address. [BUILD.md](BUILD.md).

## A random number

```ts
const { number, id } = await lathra.random({ min: 1, max: 100 });   // about half a minute
```

Stellar checks it, and anybody can check it again: [all about it](#random-numbers).

## connect

```ts
connect(wallet: Keypair | Wallet, options?: { server?: string; net?: LathraNetwork }): Promise<Lathra>

interface Wallet {                                     // Varial (Freighter until October 2026) and Stellar Wallets Kit fit as they are
  address: string;
  signTransaction(xdr: string, o: { networkPassphrase: string; address: string }): Promise<{ signedTxXdr: string }>;
  signMessage(message: string, o: { networkPassphrase: string; address: string }): Promise<{ signedMessage: string } | string>;   // SEP-53: base64, hex or bytes
}
interface Lathra {
  address: string;
  attested: boolean;                                   // true only in a secure machine that this computer has just checked itself
  machine: Enclave | null;                             // what Stellar has of it: its keys, its program, until when
  warning: string | null;                              // the server's own words when it is not attested
  bots: string[];                                      // addresses of this server's bots. Label them.
  apps: string[];                                      // ["auction", "perps", "rps"]
  open(...): Promise<LiveSession>;
}
```

```ts
import * as varial from "@stellar/varial-sdk";         // speaks to the extension

const { address } = await varial.requestAccess();
const lathra = await connect({ ...varial, address });
```

A wallet of somebody's own is asked for each signature: about seven times for a whole session you open, three or more for one you join. When
it says no, or signs with another account, the call throws a `LathraError` with the code `WalletRefused` and the wallet's words.

`server` is Lathra's public one unless you name yours, here or, in Node, as `LATHRA_SERVER`. `connect` refuses a server whose contract is not one of Lathra's two, unless your own
`net` names it.

While a secure machine runs beside the server, `connect` checks it and uses it; otherwise, or when the check fails, it uses the server itself.
You change nothing ([what it checks](SECURITY.md#the-line-to-a-secure-machine)).

## deploy

```ts
deploy(wasm: Uint8Array, options: { name: string; server?: string }): Promise<string>    // "hands@3f2a…"
```

Hands a server an app you made ([BUILD.md](BUILD.md)) and answers with its address for `open`: a name, and the sha256 of the file. The same as
a command: `npx lathra deploy hands.wasm [--name hands] [--server https://…]`. The name is for people, the hash is the app: no
other file has this address. That a server really runs it is its operator's word. Whoever joins a session finds the address in `s.state.app`, before they pay. The SDK compares
the code too: whoever opens writes only this app's hash on Stellar, and `deposit` refuses to pay into a session that has another one there.
A secure machine beside the server gets the app from it when somebody opens it there. If neither has it any more, `open` says so: hand it in
once more, its address stays the same.

## 1. open

```ts
lathra.open(app: string, terms: Terms): Promise<LiveSession>    // a new session of "rps", or of "hands@<sha256>"
lathra.open(id: string, shown?: { stake?, token?, params? }): Promise<LiveSession>    // take a free seat in one, or come back to yours

interface Terms {
  players: (string | "bot" | "free")[];                // 2 to 6 seats, in the app's order. You are one of them.
  stake: string | number;                              // each player puts in the same, in whole tokens: 10, "7.5"
  token?: "XLM" | "USDC" | string;                     // or the address of a token contract. Default "XLM"
  params?: Record<string, unknown>;                    // for the app. Public.
  seconds?: number;                                    // from the opening on Stellar to the last message, 30 to 3600. Default 300
  proven?: false;                                      // an auction without a proof, see "auction" below
}
```

Sends nothing to Stellar and costs nothing. `s.id` is 16 hex characters: put it in a link. Whoever calls `open(id)` with it takes the next
free seat. The players are fixed when the last seat is taken, before any money moves. `"bot"` is one of the server's bots, which one the
server says.

**You pay only what was agreed.** The SDK compares what the server says with what you asked for. For a friend's session that is `s.state` as
your page showed it, or `shown` if the page had a stake on it before: `open(id, { stake: 20 })`. `deposit` compares once more, with the session
on Stellar: stake, token, players, app, time, drand number, price feed and the key that will sign. Whatever differs is a `LathraError` with
the code `NotAgreed`, and nothing was paid.

```ts
interface LiveSession {
  id: string;                                          // on Stellar the same number in decimal: s.number
  number: bigint;
  you: number;                                         // your seat
  state: State;                                        // always the latest
  deposit(o?: { bid }): Promise<Paid>;                 // a bid only in a proven auction
  commitment: string | null;                           // and what Stellar has of it, hex
  send(message: object): Promise<Receipt>;
  on(event, handler): () => void;                      // the function it returns takes the handler off
  settle(): Promise<Settled>;
  close(): void;                                       // leaves the line. Your stake stays in the session.
}
interface State {
  id: string; app: string; params: Record<string, unknown>;
  phase: Phase;
  error: string | null;                                // why, when `failed`
  opener: number;                                      // the seat that opened it
  players: { address: string | null; you: boolean; bot: boolean; paid: boolean; done: boolean }[];   // address null: a free seat
  stake: string; token: string;
  endsAt: number | null;                               // last moment for messages, unix seconds. Known once it is open on Stellar
  randomAt: number | null;                             // when drand publishes this session's number, unix seconds
  proven: string | null;                               // the contract that pays only on a proof, when this is such an auction
}
type Phase =
  | "seats"      // waiting for players
  | "opening"    // everybody is here; the opener opens it on Stellar
  | "deposits"   // open on Stellar, waiting for stakes
  | "running"    // the app takes messages
  | "drawing"    // the app is over, waiting for drand's number
  | "signed"     // the result is signed and can be paid out
  | "failed";    // the stakes go back when the time is over
```

## 2. deposit

```ts
s.deposit(o?: { bid: string | number }): Promise<Paid>    // a bidder in a proven auction puts the bid in here
interface Paid { txHash: string; txs: Tx[]; bid?: string }    // txHash: your deposit. txs: all this call sent
interface Tx { what: "key" | "opened" | "deposit" | "random" | "settled" | "refunded"; txHash: string }
```

Waits until every seat is taken. The opener's call then opens the session on Stellar (`opened`) and pays in; everybody else's waits for that
and pays in. A server whose key is new or nearly a day old needs it registered first (`key`).

## 3. send

```ts
s.send(message: object): Promise<Receipt>
interface Receipt { sealed: Sealed; hash: string }      // `sealed` is your message as the machine gets it; the line seals it once more
interface Sealed { eph: string; nonce: string; ct: string }
```

Seals the message to the machine's key (X25519, HKDF-SHA256, ChaCha20-Poly1305), bound to this session and to you: nobody can send it again
as theirs or elsewhere. The SDK pads it to a multiple of 256 bytes. Resolves when the app has taken it. Rejects with
the app's reason when it has not, for example `one bid each`. Called before the stakes are in, it waits for them. At most 4 KB.

The whole line is sealed as well, both ways, with a key your SDK makes for it and your signature covers. Everything on it goes in pieces of
4,096 bytes: one for an answer to you, one for a message of yours up to 1,792 bytes, up to three for a longer one. So whoever ends TLS in front
of the server sees the piece count, which can reveal a size range, but cannot read the bid. They still see when something is said, and without a secure machine nothing proves that
the server's key is the server's.

## 4. on

| Event | Handler gets | When |
|---|---|---|
| `"message"` | the app's own JSON, always with a `type` | the app tells you something. After a lost line you get everything it told you once more, `replay: true` as the second argument |
| `"state"` | `State` | the phase, a seat or a deposit changed |
| `"tx"` | `Tx` | this client sent a transaction and it is on the ledger |
| `"result"` | `Result` | the machine signed the result. Also at once, when it is there already |
| `"proof"` | `Proven` | an auction's contract accepts this end. Also at once, when it is there already |
| `"error"` | `Error` | the line was lost (it comes back by itself), or the session failed |

```ts
interface Result {
  payouts: string[];                                   // by seat, in whole tokens. They add up to the pot.
  randomness: string;                                  // sha256(seed || drand), hex: what the app got
  seed: string;                                        // the machine's secret. Its hash was on Stellar before drand's number existed
  drand: string; drandRound: number;                   // drand's number, which the contract checks
  log: string[];                                       // the hash of every message, in order. No names, no contents.
  stateRoot: string;                                   // what goes on Stellar: the log, hashed into one
  digest: string; signature: string; pqSignature: string;    // ed25519 and ML-DSA-65 over the same digest
}
```

## 5. settle

```ts
s.settle(): Promise<Settled>
interface Settled { payouts: string[]; you: string; txHash: string; txs: Tx[]; refunded: boolean; result: Result | null; proven: Proven | null; owed: string }
```

Says that you have nothing more to send, waits for the result, checks it, and pays it out. A session ends when the app is over, when every
player has called `settle`, or when its time is over. For a signed result the SDK checks that the payouts add up, both signatures are good, the seed
fits its hash, and every message of yours is in the log. If somebody else paid it out first, `txHash` is their transaction. If a player never
paid in, `settle` waits until the time is over and sends the stakes back (`refunded: true`).

It ends without the server, too. It watches the session on Stellar, and two minutes after the last moment for messages the contract gives the
stakes back to whoever asks: `settle` asks. `result` is null after that, and when somebody paid out what this server never told you. If the page
is closed as well, `pnpm tsx scripts/refund.ts <id>` does it from a clone of the repository, for a timed-out session on either hub. The script does not query the proven auction contract.

For auctions, rock paper scissors and our sealed tender (including the bots demo), the practice server saves the public result or proof and submits it if the session stays open. It normally waits 30 seconds, or 75 for the tender. A late result leaves less time. A restart before the server saves the result can still lead to a refund.

## What the apps say

Seats are numbers from 0. Amounts are whole tokens as text, up to 7 places.

### auction

A sealed auction. Seat 0 sells, the others bid. The highest eligible bid wins. The price is the second highest bid or the reserve, whichever is higher. Everybody puts in the same stake, the seller too; no bid can be higher than it.

Its end is **proven**. A contract of its own holds the stakes, and it pays only when a zero knowledge proof shows that this winner and this price
follow from the sealed bids. The proof tells nothing else about them. This depends on the [proof setup](ZK.md#the-proofs-key).

```ts
const s = await lathra.open("auction", {
  players: ["bot", lathra.address, "bot", "bot"],
  stake: 20,
  params: { item: "One night in the lighthouse", reserve: "2" },    // item: 1 to 80 characters. reserve: optional, public
});
await s.deposit({ bid: "7.5" });                        // your bid belongs to your stake: no send()
const { proven } = await s.settle();                    // { winner: 1, price: "7", proof: "2f1c…", … }
```

**`deposit({ bid })`** for a bidder: 0 up to the stake, final. **0 passes**, and looks the same to everybody else. The seller calls
`deposit()`. A commitment to the bid goes on Stellar with the stake, and `s.commitment` is what it shows. Only when every commitment is there does
your SDK send the machine the bid itself, sealed. Until then the bid lives on this device: a page that is loaded anew goes on by itself, another
device can't, and then everybody gets the stake back. If a deposit seemed to fail and you try again with another bid, the one that got onto
Stellar counts, and `Paid.bid` says which.

**On a tie the lowest seat wins** and pays that bid. There is no drand number and no `result` event.

| You get | Who | |
|---|---|---|
| `{ type: "taken", bid: "7.5" }` | the bidder | your bid is with the machine. `bid: null` for a pass |
| `{ type: "bidder", seat: 2, in: 1, of: 3 }` | everybody | seat 2's bid is there. Not what it is. |
| `{ type: "sold", winner: 2, price: "7" }` | everybody, at the end | `price` is the second highest bid, or the reserve when nobody else reached it |
| `{ type: "unsold" }` | everybody, at the end | no bid reached the reserve |
| `{ type: "yours", won: true, bid: "7.5", price: "7" }` | each bidder, at the end | `won: false`, `price: null` when you lost |

One more event, `"proof"`: the contract was asked and accepts this end. Its handler gets what `settle` returns as `proven`:

```ts
interface Proven {
  contract: string;
  winner: number; price: string;                       // a seat, or 0: not sold
  payouts: string[];
  proof: string | null;                                // 256 bytes, hex. null when it could not be read
  ms: number | null;                                   // how long the server took to make it, by its own clock
}
```

If the server names an end the contract refuses, `"error"` gets a `LathraError` with the code `ProofRefused`, `BadResult` or `BadProof`, nobody is
paid by it, and `settle` sends the stakes back when the time is over.

Anybody can ask the contract about an end, without a transaction and also after the payout:

```ts
import { ProvenAuction, TESTNET, toStroops } from "@lathra/sdk";

const auction = await ProvenAuction.connect(TESTNET);
await auction.check(s.number, { winner: 1, price: toStroops("7"), proof });    // throws ProofRefused for any other winner or price
```

With a signer, `auction.refusedCheck(id, lie, truth)` puts such a refusal on the ledger: it asks about the truth first, sends the lie, and gives you
the failed transaction, `{ txHash, ledger, code }`. `vrf.refusedCheck` does the same for a random number. That is all behind [/cheat](https://lathra-stellar.vercel.app/cheat).

A yes means that this winner and this price follow from the bids. It doesn't mean that anybody was paid: the contract says yes for an auction
that is still open or was refunded, too. `auction.getSession(id)` has the status.

With one bidder and no reserve the price is 0, so set a reserve. The winner gets the stake minus the price, the seller the stake plus the price,
everybody else the stake. An account that can't take its payout holds up nobody: `settle` names the amount in `owed`, and `lathra.claim(s.id)` gets
it later. Everybody sees the winner and price. With two distinct bids above the reserve, the price identifies the losing bid.
With three distinct qualifying bids, the lowest bidder can identify the other losing bid. The prover reads all bids.

`proven: false` in the terms opens the auction the way every other app runs, with a signed result: there you `send({ bid })`, `send({ pass: true })`
passes, and drand's number decides a tie.

### rps

Rock paper scissors. Two players, no params.

| You send | You get | |
|---|---|---|
| `{ hand: "rock" }`, `"paper"` or `"scissors"`, once | `{ type: "played", seat: 0 }` | to both: that seat has played. Not what. |
| | `{ type: "shown", hands: ["rock", "paper"], winner: 1 }` | to both, at the end. `winner: null`: a draw. A hand is `null` for who never played |

The winner gets both stakes. A draw sends them back. Who never plays loses to who did.

### perps

The [landing example](../apps/web/src/lib/perps-example.ts) opens a session with one free seat. Share `s.id` with the other trader so they can join and deposit. Each trader sends `s.send({ order })` with a `PerpOrder`. The [trading page](#the-trading-page) uses the market client for its live book and bot.

## Bots, and what whoever runs the server sees

`lathra.bots` are the server's own accounts; `state.players[i].bot` marks them. They pay in and send sealed messages like you do and know nothing
more. In an auction a bot bids a random amount between 20% and 90% of the stake; in rock paper scissors it plays a random hand; both 2 to 8
seconds after the start. A bot that sells does nothing.

There is no window into the auction or into rock paper scissors: the server has no route that shows a message, to its operator neither. It is
still not attested, so its operator could change the program and read them. Say so in your page: `lathra.warning`.

## Seal and open by hand

```ts
seal(key: string, message: object, sessionId: string, player: string): Sealed            // what `send` uses
openSealed(secret: string, sealed: Sealed, sessionId: string, player: string): object    // throws when anything differs
const { key, secret } = sealingKeys();                                                   // a throwaway pair, hex
```

## Random numbers

One number with a proof, for a page or for a contract. How it works, and what it does not do: [VRF.md](VRF.md).

```ts
const { number, id, value, txs } = await lathra.random({ min: 1, max: 100 });
```

- `number` is from `min` to `max`, both included: whole numbers, 0 at least. `value` is the 32 bytes it is cut from.
- `txs` has the three transactions: `draw` is yours, `prove` and `finish` are the server's. `null` means that somebody else sent it.
- `seed`, 32 bytes as hex or raw: one number for each seed of an account. Left out, it is a new one. A second time it is `AlreadyDrawn`.
- `id`, of a draw that is on Stellar already, from a contract of yours or from before the page was closed: gets its number and draws nothing.

Before anything is paid, it asks the server whether it proves draws now. Before you get the number, it checks both signatures and the hash here.
If the server is gone after `prove`, your account sends `finish` itself.

```ts
import { checkRandom, Vrf } from "@lathra/sdk";

await checkRandom(id, { min: 1, max: 100 });           // from Stellar and drand alone; throws if something is false

const vrf = await Vrf.connect(TESTNET, signer);        // the single steps
const { result } = await vrf.draw(address, seed);
await vrf.get(result);                                 // { caller, seed, drawnAt, proof, round, value }
await vrf.finish(result);                              // once it is proved and its round is out
await vrf.check(result, proof, round, signature);      // the contract checks them: a changed bit is refused (BadProof)
```

## Calculate on encrypted numbers

You encrypt a number on your computer, a server calculates on the ciphertext, and only your signature opens the result. What the server and the
relayer see: [FHE.md](FHE.md#fhe-in-code). It is in the package from 0.5.1 on, as an entry of its own, because it brings Zama's library: `npm i tfhe@1.8.2` for a page,
`npm i node-tfhe@1.8.2` for Node.

```ts
import { Fhe } from "@lathra/sdk/fhe";

const fhe = await Fhe.connect({ address, sign });      // sign: (text) => signature in hex, by the key of that address
const salary = await fhe.encrypt(4200);                // here, on your computer
const total = await fhe.add(salary, await fhe.encrypt(900));
await fhe.decrypt(total);                              // you sign, the answer comes sealed to you: 5100
```

- **Numbers** are whole, 32 bits with a sign. What gets larger wraps around, like an `int32`.
- **Steps:** `add`, `sub`, `gt`, `ge` and `lt` take an encrypted number, and another one or a plain one. `mul` takes a plain one. `min` and `max` take two encrypted ones. `select(when, yes, no)` takes an encrypted answer of `gt`, `ge` or `lt`. The server can read the plain ones, the relayer can't.
- **`Secret`** is what you get: `id`, `kind` (`"number"` or `"yes-no"`), `sha256`, `bytes` and a `piece` of the ciphertext at the server.
- **`onStep`**, an option of `connect`, is called with everything that happens: who did it, the bytes, and the milliseconds.
- **`server`**, an option of `connect`: Lathra's public one unless you name yours. `fhe.engine` has its limits.
- A full or busy server throws a `SequencerError` with `freeIn`, the seconds until you can try again. A ciphertext that is not there any more has the status 404: encrypt the number again.

A program to run: [examples/fhe](../examples/fhe/README.md).

## The server's routes

| Route | |
|---|---|
| `GET /apps` | the server's own apps |
| `POST /apps` | the body is a wasm file: takes it, and answers `{ code }`, its sha256. `:app` below is then `name@code`, with any name of a-z, 0-9 and - |
| `GET /sessions/:id` | the public state of a session, for who has only its id |
| `POST /apps/:app/sessions` | `{ opener, salt, players, stake, token, params, seconds }`. The id is the one the contract will give this opener and salt |
| `GET /apps/:app/sessions/:id` | its public state |
| `POST /apps/:app/sessions/:id/seat` | takes a free seat |
| `POST /apps/:app/sessions/:id/terms` | the opener, and nobody else, asks right before opening it on Stellar: names the drand number, about 39 seconds away |
| `POST /apps/:app/sessions/:id/settlement` | signs the result again, for the session's current number on Stellar |
| `GET /vrf` | whether the server proves random draws now: `{ ready, contract, reason, freeIn }` |
| `POST /vrf/:id` | makes the number of a draw that is on Stellar, and answers when it is a step further, or after 12 seconds: `{ step, prove, finish, round, roundAt, value }`, `step` being `proving`, `waiting` or `finished`. Ask until it is `finished`. Nothing to sign |
| `GET /fhe`, `GET /fhe/key` | at a server with encrypted accounts, on ours under `/encrypted`: what it calculates, its limits and how long each step took the last time; the public key, base64 |
| `POST /fhe/inputs`, `POST /fhe/run` | `{ owner, eph, nonce, ct }`, sealed to the server's `orderKey` for that owner: an encrypted number, or `{ op, with }`. Both answer `{ id, kind, sha256, bytes, piece, ms }` |
| `POST /fhe/open` | `{ owner, id, time, key, signature }`: one result for its owner, sealed to `key` |
| `GET /apps/:app/sessions/:id/ws` | the players' line: a signed challenge first, then sealed pieces of one size. A line without a key is refused |

### Limits

A page on any address may use these routes, `/status` and `/attestation`. On `pnpm start` and on the public server every `POST` about a session is signed
by the player who asks, address, time and content; the SDK does that. A server you start with `cargo run` has no limits on stakes and sessions, only those on apps, and asks for no signature on a `POST`.

The public server, https://lathra-api.201-18-198-162.sslip.io, is there to try things. It is not attested, and it
starts anew about once a day. The 32 apps that were used last stay. It takes:

| | At most |
|---|---|
| Stake | 100 XLM or 100 USDC from each player, no other token |
| Players, bots | 2 to 6 players, up to 4 of them bots |
| Time | 15 minutes for messages |
| Sessions at the same time | 12 in all, 2 for a wallet, 5 for a network address |
| New sessions | 20 an hour for a network address |
| Lines | 12 for a network address |
| Random numbers | 30 an hour for a network address, 120 for a caller; 20 XLM of fees a day in all |
| Encrypted numbers | 20 steps a minute for a network address. 12 ciphertexts for an address, 48 in all, for 10 minutes |
| Apps handed in | 20 an hour for a network address, 4 at the same moment. The bots play only our own, and our tender |

Every server holds an app that was handed in to these:

| | At most | Else |
|---|---|---|
| The file | 512 KB, and no imports | not taken |
| Apps kept | 32, those used last | `open` asks for it again |
| Sessions of such apps that run | 12 | `open` says so |
| Memory of a session | 4 MB | the session ends, the stakes go back |
| One answer of the app | 20 million steps, 32 KB, 32 messages, and 4,000 bytes in one that is for one player only | the same |
| One player in a session | 1 billion steps; a message counts as at least 1 million, and each byte of its answer as 10,000 | that player's messages are refused, the others' are not |

What is over a limit is refused with a sentence you can show and, where waiting helps, `freeIn` in seconds. Money that is already in a session
is never affected: it is paid out or given back by the contract.

A server of your own has no limits on stakes and sessions; those on apps still hold. On one, ten sessions at once (four auctions of six players, six games) were all paid right, [this one among them](https://stellar.expert/explorer/testnet/tx/f27ca1638122669291087c33c618169dc54be1d7a7da0eecd130afd707f13f21).
With all 36 wallets on one computer it took 3 to 4½ minutes instead of about one.

# The parts underneath

```ts
import { SessionHub, BeaconContract, SequencerClient, PriceFeed, TESTNET, keypairSigner } from "@lathra/sdk";
```

Contract calls go through `@stellar/stellar-sdk`'s contract client:
- **reads** are simulations, with no fee and no signer;
- **writes** are signed and sent, with room for rent on top of the simulated fee (1 XLM or 5%, whichever is more; what is not used is refunded). A plain transaction's fee field stops at about 429 XLM. When the offer is bigger, a signer made with `keypairSigner` puts the call inside a fee bump, whose field is 64 bits. If the wallet cannot pay, or the signer cannot make a fee bump, the call throws `FeeTooHigh` before anything is sent. If the network stops answering after a fee bump went out, it throws `SentError` with the hash: read that with `onLedger(net, hash)`, and do not send the call again before you know. `hub.openCost(creator, args)` gives the fee without sending.

A refused call throws a `LathraError` whose `code` is the contract's error name (for example `BeaconRoundNotInFuture`). The SDK parses the code from the simulation error, because the contract spec carries only doc text.

## Check an attestation

```ts
const hub = await SessionHub.connect(TESTNET);              // read-only
const att = await hub.checkAttestation(quoteBytes);          // runs the on-chain verifier by simulation
att.measurement;  // sha256(MRTD ‖ RTMR0..3), the allowlist key
att.reportData;   // first 32 bytes must be enclaveBinding(edKey, mlDsaKey)
await hub.isMeasurementAllowed(att.measurement);             // { allowed, label }
await hub.listEnclaves();                                    // registered enclave keys
```

`parseTdxQuote(bytes)` reads the same fields locally, without the chain.

`checkAttestationKeys(await seq.attestation())` checks, client side, that the quote's report_data binds the sequencer's ed25519 and ML-DSA-65 keys (first half, also checked on chain) and its X25519 order key (second half, which only clients check). Do this before sealing orders to the key.

For TCB status, CRLs and the event log, run the Rust `lathra-verifier` (dcap-qvl).

## Open a margin session, deposit, settle

```ts
const signer = keypairSigner(Keypair.fromSecret(process.env.TRADER_SECRET!), TESTNET.passphrase);
const hub = await SessionHub.connect(TESTNET, signer);

const { result: id, txHash } = await hub.openSession(signer.publicKey, {
  enclave: market.enclaveKey,               // from the sequencer
  token: TESTNET.usdcToken,                 // testnet USDC SAC (any SAC works)
  players: [alice, bob],
  stake: 50_000_000n,                       // 5 USDC each (7 decimals)
  beaconRound: BigInt(market.beaconRound),  // >= 2 rounds ahead of ledger time
  seedCommitment: market.seedCommitment,
  timeoutSecs: market.timeoutSecs,
  oracle: { contract: TESTNET.oracle, asset: "XLM" },   // Reflector XLM/USD; omit for none
});
// ids are salted by the caller, so they are known before sending: hub.sessionIdFor(creator, salt)
await hub.deposit(id, signer.publicKey);   // each trader, with their own signer

// after trading: the enclave's hybrid-signed settlement, from the sequencer
await hub.settle({ id, payouts, stateRoot, nonce, deadline, mark, signature, pqSignature });

// or, after the timeout, anyone:
await hub.refund(id);
```

`settleDigest(ctx, args)` and `checkpointDigest(ctx, args)` compute the digests the enclave signs, the same bytes as the contract. Tests cross-check them against the deployed contract and the Rust sequencer.

Testnet USDC has no faucet. `buyTestUsdc(TESTNET, keypair, "50")` adds the trustline and swaps 50 friendbot XLM for USDC on the testnet DEX (a real path payment). `balances(address)` reads XLM and USDC.

## Post-quantum signatures

```ts
import { hybridKeygen, signHybrid, verifyHybrid, pqKeyHash, enclaveBinding } from "@lathra/sdk";

const { keys, edSecret, pqSecret } = hybridKeygen();    // ed25519 + ML-DSA-65 (noble)
const sig = signHybrid(digest, edSecret, pqSecret);       // { ed: 64 bytes, pq: 3309 bytes }
verifyHybrid(digest, keys, sig);                          // both must hold; context "lathra/v2"
await hub.checkHybridSignature({ digest, edKey, signature, pqKey, pqSignature });  // hex strings; the contract's own check
await hub.getPqKey(sessionKey);                           // the ML-DSA key registered with an enclave
```

## Mark price

```ts
const feed = await PriceFeed.connect(TESTNET);   // Reflector XLM/USD, 14 decimals, 300 s resolution
await feed.last();                               // { price, timestamp }
await feed.history(20);                          // newest first; Reflector testnet returns nothing above ~20
await hub.verifyMark(id, mark);                  // settle's oracle check alone: true or OraclePriceMismatch
```

## The trading page

```ts
const seq = new SequencerClient("https://<your-phala-app>");
const status = await seq.status();     // { ready: false, reason: "Setup required: ..." } without TDX
const keysOk = checkAttestationKeys(await seq.attestation());
const market = await seq.createMarket([alice, bob], 50_000_000n);
// ...openSession + deposits as above...
await seq.bindSession(market.marketId, id);

const conn = seq.connect(market.marketId, alice, status.orderKey,
  (msg) => Buffer.from(aliceKeypair.sign(Buffer.from(msg))).toString("hex"),  // or a SEP-53 wallet signature
  (m) => { if (m.type === "welcome") trade(); if (m.type === "account") show(m); });
// in trade(). Before "welcome", or when the line is lost, conn.ready is false and nothing is sent
conn.order({ side: "long", kind: "limit", size: 250, limit: 119_500, leverage: 5 });  // sealed before it is sent
conn.cancel(orderId);
```

`sealOrder(orderKey, order, marketId, trader)` is what `conn.order` uses: X25519 + HKDF-SHA256 + ChaCha20-Poly1305, with the market and the trader as associated data. Prices are micro-USD per XLM (`priceToMicro(reflectorPrice)`).

`conn.settle()` asks to end the round early; the sequencer signs the settlement once every trader has asked.

### The practice venue

`pnpm start` runs a sequencer without attestation, on its own contract. `practiceNet` points the SDK at it:

```ts
import { practiceNet } from "@lathra/sdk";

const seq = new SequencerClient("http://localhost:8790");
const status = await seq.status();              // { venue: "practice", warning, house, busy, ... }
const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
await hub.venue();                              // "practice"; "attested" on TESTNET.sessionHub

// opening a round, your open rounds and the operator's window are for whoever holds the key
const alice = { address: kp.publicKey(), sign: (msg) => Buffer.from(kp.sign(Buffer.from(msg))).toString("hex") };
const market = await seq.createMarket([alice.address, status.house], 1_000_000_000n, alice);  // market.traders: which bot it is
await seq.myMarkets(alice);
await seq.operatorView(market.marketId, alice); // what the operator can read of you and the bot; other people's terms are null
```

A full venue answers 503 with `freeIn`, the seconds until a place is free at the latest (`SequencerError.freeIn`).

Without a TDX quote and without `--unattested-dev`, every market route answers HTTP 503 with `setupRequired: true`. `SequencerError.setupRequired` tells you so.

## Verify randomness

```ts
import { fetchRound, verifyRound, BeaconContract, futureRound } from "@lathra/sdk";

const r = await fetchRound("latest");      // from api.drand.sh (mirrors as fallback)
verifyRound(r);                            // BLS12-381 check in JS (noble-curves), against the pinned quicknet key

const beacon = await BeaconContract.connect(TESTNET, signer);
await beacon.submit(r);                     // the contract re-verifies with host functions; anyone may post
await beacon.verifyRound(r);                // same check, simulation only
const { result: cid } = await beacon.commit(signer.publicKey, futureRound(30), tag);
await beacon.reveal(cid);                   // after the round is posted
```

## Errors

| Error | Meaning |
|---|---|
| `SequencerError` with `setupRequired: true` | The sequencer has no TDX quote |
| `SignatureInvalid` (a P-256 signature failed in the host), `QeReportDataMismatch`, `PckRootNotIntel`, `PckIssuerMismatch`, `PckCertificateExpired`, `QeIdentityMismatch`, … | An on-chain DCAP check failed |
| `MeasurementNotAllowed`, `ReportDataMismatch`, `TdDebugMode` | Registration policy |
| `SessionExists`, `PracticeKeyTaken` | The same creator reused a salt; a practice key is already registered with another ML-DSA key |
| `UnknownEnclave`, `EnclaveExpired`, `EnclaveRevoked` | Settle by an enclave that is not attested |
| `PqSignatureMissing`, `PqSignatureInvalid` | Settle or checkpoint without a valid ML-DSA-65 half |
| `OraclePriceMismatch` | The signed mark is not the oracle's price at that timestamp |
| `BeaconRoundNotInFuture`, `BeaconRoundNotVerified` | Randomness timing |
| `TimeoutNotReached`, `SessionTimedOut`, `DeadlinePassed`, `BadNonce`, `BadPayouts` | Session lifecycle |

The full tables are `HUB_ERRORS` and `BEACON_ERRORS` in `src/errors.ts`.
