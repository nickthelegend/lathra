# Run it

One command starts everything on your computer: the sequencer, the web app and a bot to trade against. No keys and no account. It uses Stellar testnet with test money.

```bash
pnpm start
```

When it says "Lathra is running", open the link next to it: http://localhost:5180/trade, or the next port if another app has that one. Ctrl-C stops everything.

You need [Node 22+](https://nodejs.org) and pnpm 10 (`npm install -g pnpm@10`). The first start also installs the packages. It takes 10 to 25 seconds. Nothing is sent to Stellar until you start a round, so the market, the explorer and the docs open even when testnet fees are high.

The sequencer is a binary that GitHub Actions built from this source. `pnpm start` hashes your copy of the source and the binary, and compares both with `scripts/lib/prebuilt.json`. If either differs, or your computer is not an Apple silicon Mac or x64 Linux, it compiles the sequencer with [Rust](https://rustup.rs) 1.94+ instead. That takes a few minutes.

To always compile it yourself: `LATHRA_BUILD=source pnpm start`. With Docker: `docker compose up --build`. We have not tried Windows.

[A clean Linux machine on GitHub](../.github/workflows/fresh-clone.yml) follows the README, plays a round in Chrome and times each step: [the times](../TESTING.md#from-a-fresh-clone).

## Check it

```bash
pnpm verify
```

It asks the live contracts on testnet, looks up every transaction in the README and in the [longer list](PROOF.md), and runs the unit tests of the SDK and the bot and the contract tests. It sends nothing. The contract tests need Rust; without it, the rest runs and the command says what it left out. `pnpm verify --all` adds the matching engine and the quote checker.

With `pnpm start` in another terminal, `pnpm test:pages` opens the main pages in Chrome. `pnpm test:pages --round` also plays a real round.

## One round

1. **Start a round.** Your browser makes a throwaway wallet, gets test XLM from friendbot and swaps some for test USDC. The first round after `pnpm start` also registers the sequencer's new key on the practice contract; the network fee on the page includes it. Then your browser opens a session on Stellar and deposits 100 USDC. The bot deposits the same.
2. **Long or Short.** Your order is encrypted in the browser. Orders are matched together every 6 seconds, at one price.
3. **Peek** shows what the operator can read of you and the bot: every order.
4. **Cash out.** The sequencer signs the result with two signatures. Your browser posts it, and the contract checks both and pays.

A round takes about a minute and a half and costs nothing.

## Two people

Open `/trade` in two browsers. In the first, choose **Play a friend** and paste the address from the second. Then send the second browser the invite link.

**Peek** shows each of you your own orders. The other's say "Operator only": whoever runs the sequencer can read them, the other trader cannot. The page proves with your key who asks.

Coming back works too. Reload the page or close it: `/trade` finds your open round again.

## This venue is not attested

Whoever runs the sequencer can read the orders. On your computer that is you. On https://lathra-stellar.vercel.app it is us ([what runs there](https://github.com/nickthelegend/lathra/blob/main/deploy/practice/README.md)). The attested venue runs the same code inside an Intel TDX machine and settles on a different contract, which refuses this venue's signatures. See [Security](SECURITY.md).

## The attested venue

It is not running now. On December 23, 2026 it ran on a rented Intel TDX machine, which is deleted since. [What it did, and how to check it](https://github.com/nickthelegend/lathra/blob/main/docs/proof/2026-12-23/README.md).

To run it yourself you need a Phala Cloud account with $5 and the key of a hub's admin. The smallest machine is enough and costs $0.061 an hour. `scripts/phala.sh` does the steps, and [the guide](https://github.com/nickthelegend/lathra/blob/main/docs/PHALA.md) explains each one: the machine makes its own quote, and `register_enclave` puts its key on chain. [Security](SECURITY.md) lists what the contract checks in a quote.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `LATHRA_WEB_PORT` | 5180 | Port of the web app, or the next free one after it |
| `LATHRA_SEQUENCER_PORT` | 8790 | Port of the venue, or the next free one after it. The sequencer behind it takes one 1,000 higher |
| `LATHRA_BUILD` | checked binary | `source` compiles the sequencer |
| `LATHRA_SEQUENCER_BIN` | none | Path of a sequencer you built |
