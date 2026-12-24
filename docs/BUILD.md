# Your own private app

From an empty folder to a private app on Stellar testnet, in about ten minutes. You need [Rust](https://rustup.rs) and Node 22 or newer. No
account, no key, no contract to deploy: the wallets are made as you go and Stellar's testnet gives them their XLM.

An app has two parts:
- **the rules**, a small Rust program. It gets every message opened, and it alone decides who is told what and who is paid what;
- **the page** or script of your players, in TypeScript. It seals what they send.

The example is rock paper scissors for money. Two people who play it over the internet need to show their hands at the same moment. Here nobody
shows a hand: both send it sealed.

## 1. The rules

```sh
cargo new hands
cd hands
cargo add lathra-sequencer --rename lathra --git https://github.com/nickthelegend/lathra --tag v0.2.1 --no-default-features --features practice
```

Three functions are an app: how it opens, what a message does, how it ends. Put this in `src/main.rs`:

```rust src/main.rs
use lathra::{json, App, Apps, Say, Value};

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

fn main() {
    lathra::run(Apps::new().with::<Hands>("hands")).unwrap();
}
```

Start it. The first time it compiles for two or three minutes. The flag says that you know what this is: your own computer, not a secure
machine, so whoever runs it could read the hands.

```sh
cargo run -- --unattested-dev
```

It is ready when it says `listening on 127.0.0.1:8790`. Leave it running.

## 2. The players

In a second terminal, in another empty folder:

```sh
npm init -y
npm install @stellar/stellar-sdk https://github.com/nickthelegend/lathra/releases/download/v0.2.1/lathra-sdk-0.2.1.tgz
```

Two wallets, ten test XLM each. Put this in `play.mjs`:

```js play.mjs
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const server = "http://localhost:8790";
const ann = await connect(Keypair.random(), { server });
const bob = await connect(Keypair.random(), { server });

const a = await ann.open("hands", { players: [ann.address, "free"], stake: 10 });
const b = await bob.open(a.id); // on a page: the id in a link

b.on("message", (m) => console.log("Bob is told", m));
a.on("tx", (t) => console.log(`${t.what}: https://stellar.expert/explorer/testnet/tx/${t.txHash}`));

await Promise.all([a.deposit(), b.deposit()]);
await a.send({ hand: "rock" });
await b.send({ hand: "paper" });

const [ends] = await Promise.all([a.settle(), b.settle()]);
console.log("Ann gets", ends.payouts[0], "and Bob gets", ends.payouts[1]);
console.log(`Paid: https://stellar.expert/explorer/testnet/tx/${ends.txHash}`);
```

```sh
node play.mjs
```

After about a minute and a half:

```text
key: https://stellar.expert/explorer/testnet/tx/…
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

That was a real settlement: a contract on Stellar held both stakes, checked your program's two signatures, one of them post-quantum, and paid.

## What you did not have to write

- **Seats and stakes.** The contract holds the money. If the program goes away, everybody gets their stake back when the time is over.
- **Waiting for Stellar.** Its nodes learn of a new session up to a second apart, so `deposit` asks again before it gives up. For a session that
  doesn't exist you hear `UnknownSession` after about 8 seconds.
- **Sealing.** `send` encrypts in the player's own browser, for this session and this player only.
- **Who may see what.** Only what your `Say` names goes out, and only to whom it names.
- **Luck.** `finish` gets 32 random bytes that no player knew before the end: a secret committed on Stellar at the start, hashed with a drand
  number. The contract doesn't check what your app made of them: for that your players trust whoever runs the server, or a secure machine.
- **The payout.** Payouts that don't add up to the pot are never signed, and the contract would refuse them.

## Next

- **In a page:** the same calls, with Freighter or any wallet that has `signTransaction` and `signMessage` in place of `Keypair`. See
  [SDK.md](SDK.md).
- **More to read:** [the sealed auction](../crates/sequencer/src/apps/auction.rs), 80 lines with the comments, has private answers, a
  draw between equal bids, and params.
- **On a secure machine:** the same rules in the other build, the one without `--no-default-features --features practice`, in an Intel TDX
  machine whose proof Stellar checks: [PHALA.md](PHALA.md). Nobody has run a version with apps in one yet. Until yours does, tell your players
  that whoever runs the server can read what they send.
- **What is protected from whom:** [SECURITY.md](SECURITY.md).
