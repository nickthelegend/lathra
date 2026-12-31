# Run it

One command starts everything on your computer: the server with its three apps, the web app and three bots to play against. No keys and no account. It uses Stellar testnet with test money. One thing isn't made on your computer: the random numbers. Their contract takes the proofs of one key only, so `pnpm start` asks our public server for them. [With a key and a contract of your own](VRF.md#run-it-yourself) you can run your own prover. You still contact Stellar and drand.

```bash
pnpm start
```

When it says "Lathra is running", open the link next to it: http://localhost:5180, or the next port if another app has that one. The second address, http://localhost:8790, is for your own code ([SDK.md](SDK.md)). Ctrl-C stops everything.

You need [Node 22+](https://nodejs.org) and pnpm 10 (`npm install -g pnpm@10`). The first start also installs the packages. It takes 10 to 25 seconds. Nothing is sent to Stellar until you start a session, so every page opens even when testnet fees are high.

The server (we call it the sequencer in the code) is a binary that GitHub Actions built from this source. `pnpm start` hashes your copy of the source and the binary, and compares both with `scripts/lib/prebuilt.json`. If either differs, or your computer is not an Apple silicon Mac or x64 Linux, it compiles the sequencer with [Rust](https://rustup.rs) 1.94+ instead. That takes a few minutes.

To always compile it yourself: `LATHRA_BUILD=source pnpm start`. With Docker: `docker compose up --build`. We have not tried Windows.

[A clean Linux machine on GitHub](../.github/workflows/fresh-clone.yml) follows the README, plays a round in Chrome and times each step: [the times](../TESTING.md#from-a-fresh-clone).

## With encrypted accounts

```bash
pnpm start:encrypted
```

The same, with a server that keeps every account of Private perps encrypted (TFHE) and calculates on it: position, cost and cash. `/trade` then shows, next to what you see, what the server holds: the bytes of each number, the step that runs and its real time, and everything that is opened. It shows your own account. Our bot shows its own too, as bytes only; of another person you see nothing, because the steps that run for them would say that they ordered.

| One match | |
|---|---|
| Apple M4, 10 cores | about 25 seconds |
| GitHub's Linux machine, 4 threads | 53 seconds |
| The same, 1 thread | 86 seconds |

On https://lathra-stellar.vercel.app/trade/encrypted one round at a time runs like this, for whoever comes first, and everybody else can watch the last one we recorded ([how that server is set up](https://github.com/nickthelegend/lathra/blob/main/deploy/practice/README.md)).

The page measures your computer when it starts and says the time before you play. An order or a Cash out that comes in the middle waits for the match.

**What this protects, and what it doesn't.** Your order is not encrypted this way: it arrives sealed, and the server opens it to match it. How long a match takes tells both players roughly how many orders were checked, before it is over. What stays encrypted is the account it changes. The server opens yes or no for your margin and for a forced close, your own account for you after each match, and both final amounts for the payout. The key is in the same program, so whoever runs the server could use it.

## Check it

```bash
pnpm verify
```

It asks the live contracts on testnet, looks up every transaction in the README and in the [longer list](PROOF.md), and runs the unit tests of the SDK, bots and MCP server, plus contract and raffle tests. It sends nothing. The contract tests need Rust; without it, the rest runs and the command says what it left out. `pnpm verify --all` adds the engine with its three apps and the quote checker.

`pnpm promises` is the one that sends: it plays an auction, a game and an app it hands in, lies to a player, cuts two others off, and prints a line for each promise that was kept or not. It uses our public server, or yours: `pnpm promises --server http://localhost:8790`.

With `pnpm start` in another terminal, `pnpm test:pages` opens the main pages in Chrome. `pnpm test:pages --round` also plays a real round. `--random` also draws random numbers on testnet. `--apps` also exercises the auction, game, sealed tender and bots demo. On every page, each button and link must get the press itself, in two low laptop windows and on a small phone.

## The demos

| | What you do | Takes |
|---|---|---|
| `/demos/auction` | A bot sells, you bid against others. You see that they have bid, not what. The price is the second highest bid or the reserve | about a minute |
| `/demos/rps` | Rock paper scissors against a bot. Neither hand shows before both are in | about a minute |
| `/trade` | Private perps: XLM with up to 10x against a bot, matched every 6 seconds | a minute and a half |

Your browser makes a throwaway wallet, and testnet gives it its XLM (for perps it swaps some for test USDC). The first SessionHub session after a start also registers the server's new key on the practice contract. Then your browser opens the session on Stellar and puts in your stake; the bots put in theirs. What you send is sealed in your browser. SessionHub checks two signatures. The default auction contract checks a proof instead. Fees and stakes use test money.

**Peek** on the trading page shows what an operator can read of your orders, and what the network sees instead. The auction and the game have no such window, but whoever runs the server could build one.

**A friend instead of a bot:** choose the free seat, or **Play a friend** on the trading page, and send the link. The session starts when every seat is taken. You can reload the page or close it and come back.

## This server is not attested

Whoever runs it can read what the players send. On your computer that is you. On https://lathra-stellar.vercel.app it is us ([what runs there](https://github.com/nickthelegend/lathra/blob/main/deploy/practice/README.md)). Sessions in a secure machine settle on a different contract, which refuses this server's signatures. See [Security](SECURITY.md).

## In a secure machine

None runs now. On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. Stellar checked Intel's proof of it: [its program allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [its key registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). [What it did](https://github.com/nickthelegend/lathra/blob/main/docs/PROOF.md#the-secure-machine-december-25).

To run it yourself you need a Phala Cloud account and the key of a hub's admin. The smallest machine is enough and costs $1.46 a day. `scripts/phala.sh` does the steps, and [the guide](https://github.com/nickthelegend/lathra/blob/main/docs/PHALA.md) explains each one: the machine makes its own quote, and `register_enclave` puts its key on chain. [Security](SECURITY.md) lists what the contract checks in a quote.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `LATHRA_WEB_PORT` | 5180 | Port of the web app, or the next free one after it |
| `LATHRA_SEQUENCER_PORT` | 8790 | Port of the server, or the next free one after it. The program behind it takes one 1,000 higher |
| `LATHRA_BUILD` | checked binary | `source` compiles the program |
| `LATHRA_SEQUENCER_BIN` | none | Path of a program you built. With your own apps: [BUILD.md](BUILD.md) starts it by itself, without the page and the bots |
| `LATHRA_APPS_DIR` | none | A folder for the apps you hand in. Without it they are gone when the server stops; handed in again, they have the same address |
