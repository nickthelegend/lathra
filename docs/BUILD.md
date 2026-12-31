# Your own private app

From an empty folder to a private app on Stellar testnet, in about five minutes. You write three functions, build one file and hand it to
Lathra's server. It is live, and you have nothing to run. You need [Rust](https://rustup.rs) and Node 22 or newer. No server, no account, no
key, no contract: the wallets are made as you go and Stellar's testnet gives them their XLM.

The example is rock paper scissors for money. Two people who play it over the internet need to show their hands at the same moment. Here nobody
shows a hand: both send it sealed.

## 1. Write

```sh
cargo new --lib hands
cd hands
cargo add lathra-app --git https://github.com/nickthelegend/lathra --tag v0.5.0
```

Three functions are an app: how it opens, what a message does, how it ends. It gets every message opened, and it alone decides who is told what
and who is paid what. Put this in `src/lib.rs`:

```rust src/lib.rs
use lathra_app::{app, json, App, Say, Value};

const HANDS: [&str; 3] = ["rock", "paper", "scissors"];
struct Hands {
    played: [Option<usize>; 2],
    stake: i128,
}

impl App for Hands {
    fn open(
        _params: &Value,
        players: usize,
        stake: i128,
    ) -> Result<Self, String> {
        if players != 2 {
            return Err("this is for two".into());
        }
        Ok(Hands { played: [None; 2], stake })
    }
    fn on_message(
        &mut self,
        from: usize,
        msg: &Value,
    ) -> Result<Say, String> {
        if self.played[from].is_some() {
            return Err("one hand each".into());
        }
        self.played[from] = Some(
            HANDS
                .iter()
                .position(|h| msg["hand"] == *h)
                .ok_or("rock, paper or scissors?")?,
        );
        // everybody hears that a hand was played, not which
        let say = Say::all(
            json!({ "type": "played", "seat": from }),
        );
        Ok(if self.played.iter().all(Option::is_some) {
            say.done()
        } else {
            say
        })
    }
    fn finish(
        &mut self,
        _randomness: [u8; 32],
    ) -> (Vec<i128>, Say) {
        let pay = match self.played {
            [Some(a), Some(b)] if a != b => {
                if (a + 3 - b) % 3 == 1 {
                    [2, 0]
                } else {
                    [0, 2]
                }
            }
            [Some(_), None] => [2, 0], // who never plays loses
            [None, Some(_)] => [0, 2],
            _ => [1, 1],
        };
        let hands = self.played.map(|p| p.map(|h| HANDS[h]));
        (
            pay.map(|p| p * self.stake).to_vec(),
            Say::all(
                json!({ "type": "shown", "hands": hands }),
            ),
        )
    }
}

app!(Hands);
```

## 2. Build

```sh
rustup target add wasm32-unknown-unknown
CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=~" cargo rustc --release --target wasm32-unknown-unknown --crate-type cdylib
cd ..
```

That is one file, `hands.wasm`. It has no imports: no clock, no network, no disk. What your functions answer is all that ever leaves it.
A compiler writes the path of your home folder into such a file, and with it your user name. The flag puts `~` there.

## 3. Deploy

```sh
mkdir players
cd players
npm init -y
npm install @stellar/stellar-sdk https://github.com/nickthelegend/lathra/releases/download/v0.5.0/lathra-sdk-0.5.0.tgz
npx lathra deploy ../hands/target/wasm32-unknown-unknown/release/hands.wasm
```

It prints your app's address, `hands@` and the sha256 of the file. A changed file has another address, so you can't change your app behind the
players' backs. That our server really runs this file is our word: it is not attested.

## 4. Play

Two wallets, ten test XLM each. Put this in `play.mjs`:

```js play.mjs
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const app = process.argv[2]; // hands@…
const ann = await connect(Keypair.random());
const bob = await connect(Keypair.random());

const a = await ann.open(app, { players: [ann.address, "free"], stake: 10 });
const b = await bob.open(a.id); // on a page: the id in a link
if (b.state.app !== app) throw new Error("this is another app");

b.on("message", (m) => console.log("Bob is told", m));
a.on("tx", (t) => console.log(`${t.what}: https://stellar.expert/explorer/testnet/tx/${t.txHash}`));

await Promise.all([a.deposit(), b.deposit()]);
await a.send({ hand: "rock" });
await b.send({ hand: "paper" });

const [ends] = await Promise.all([a.settle(), b.settle()]);
console.log("Ann gets", ends.payouts[0], "and Bob gets", ends.payouts[1]);
console.log(`Paid: https://stellar.expert/explorer/testnet/tx/${ends.txHash}`);
```

Start it with the address from before:

```sh
node play.mjs hands@…
```

After a bit more than a minute:

```text
opened: https://stellar.expert/explorer/testnet/tx/…
deposit: https://stellar.expert/explorer/testnet/tx/…
Bob is told { seat: 0, type: 'played' }
Bob is told { seat: 1, type: 'played' }
Bob is told { hands: [ 'rock', 'paper' ], type: 'shown' }
random: https://stellar.expert/explorer/testnet/tx/…
settled: https://stellar.expert/explorer/testnet/tx/…
Ann gets 0 and Bob gets 20
Paid: https://stellar.expert/explorer/testnet/tx/…
```

It waits three times:
- about 10 seconds before the first line: Stellar's testnet gives both wallets their XLM, and Ann opens the session;
- 20 to 30 seconds after the hands: the app's luck is made with a drand number that was named when the session opened and comes out only then;
- a few seconds after `settled`: Ann's program sent the payout, and Bob's looks it up on Stellar.

Sometimes a line `key:` comes first: the server has a new signing key, and whoever opens the next session puts it on Stellar.

That was a real settlement: a contract on Stellar held both stakes, checked two signatures over your app's result, one of them post-quantum,
and paid.

Whoever runs that server can read what your players send, so say so on your page. That goes for Lathra's public server, too: it is not a secure
machine.

## What you did not have to write

- **Seats and stakes.** The contract holds the money. If your app panics, loops or answers nonsense, its session ends and everybody gets their
  stake back when the time is over.
- **Waiting for Stellar.** Its nodes learn of a new session up to a second apart, so `deposit` asks again before it gives up. For a session that
  doesn't exist you hear `UnknownSession` after about 8 seconds.
- **Sealing.** `send` encrypts in the player's own browser, for this session and this player only. What your app tells one player comes back
  sealed, too, and all of it has one size on its way: that is why such a message has 4,000 bytes at most.
- **Who may see what.** Only what your `Say` names goes out, and only to whom it names.
- **Which code runs.** The app's sha256 is in the hash that the opener puts on Stellar. `deposit` checks it before it pays, and `settle` finds
  it again in the signed result. That a server really ran this code is its operator's word, until it is a secure machine.
- **Luck.** `finish` gets 32 random bytes that no player knew before the end: a secret committed on Stellar at the start, hashed with a drand
  number. The contract doesn't check what your app made of them: for that your players trust whoever runs the server, or a secure machine.
- **The payout.** Payouts that don't add up to the pot are never signed, and the contract would refuse them.

## What an app may use

| | At most |
|---|---|
| The file | 512 KB. This one has about 190 |
| Memory of a session | 4 MB |
| Work for one message | 20 million steps, a fraction of a second |
| One answer | 32 KB in 32 messages |
| One message to one player only | 4,000 bytes |
| One player, in a session | 1,000 messages, or fewer with long answers and long thoughts |
| Handing in | 20 apps an hour from one network |

A server keeps the 32 apps that were used last. If yours is gone, `open` says so: hand it in once more, its address stays the same.

`cargo test` runs your functions like any others in Rust. What a panic says is told to nobody, because a player's secret could be in it.

## Your own server

The same file runs on a server of yours. That one has Lathra's own three apps and takes whatever is handed to it:

```sh
cd ..
cargo new server
cd server
cargo add lathra-sequencer --rename lathra --git https://github.com/nickthelegend/lathra --tag v0.5.0 --no-default-features --features practice
```

```rust src/main.rs
fn main() {
    lathra::run(lathra::Apps::lathra()).unwrap();
}
```

The first time it compiles for two or three minutes. The flag says that you know what this is: your own computer, not a secure machine, so
whoever runs it could read the hands. It is ready when it says `listening on 127.0.0.1:8790`.

```sh
cargo run -- --unattested-dev
```

If something else has port 8790, it says so: start it with `PORT=8791` in front, and use that number below. Leave it running. In a second terminal, in the same folder:

```sh
cd ../players
export LATHRA_SERVER=http://localhost:8790
npx lathra deploy ../hands/target/wasm32-unknown-unknown/release/hands.wasm
node play.mjs hands@…
```

An app can also be compiled into your server: `Apps::lathra().with::<Hands>("hands")`, with the same three functions and `lathra::App` in place of
`lathra_app::App`. Such an app may use a clock, a price and whatever else your server has.

## Next

- **In a page:** the same calls, with Freighter or any wallet that has `signTransaction` and `signMessage` in place of `Keypair`. See
  [SDK.md](SDK.md).
- **More to read:** [the sealed auction](../crates/sequencer/src/apps/auction.rs) shows private replies and parameters. Its signed version draws between equal bids. The proven version uses seat order.
- **A second example:** [a sealed tender](../examples/tender). The lowest price gets the job, and nobody is told the other prices.
- **On a secure machine:** the same server built with `--no-default-features` alone, in an Intel TDX machine whose proof Stellar checks:
  [PHALA.md](PHALA.md). There the signed result also proves that your app ran and no other
  ([how](SECURITY.md#what-the-other-players-see)). Nobody has run a version with apps in one yet. Until yours does, tell your players that
  whoever runs the server can read what they send.
- **What is protected from whom:** [SECURITY.md](SECURITY.md).
