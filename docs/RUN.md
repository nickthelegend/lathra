# Run it

One command starts everything on your computer: the sequencer, the web app and a bot to trade against. No keys and no account. It uses Stellar testnet with test money.

```bash
pnpm install
pnpm start
```

Open http://localhost:5180/trade when it says "Lathra is running". Ctrl-C stops everything.

You need Node 22+, pnpm 10 and Rust 1.94+. The first start compiles the sequencer, which takes a few minutes. After that it starts in under a minute.

No Rust? Use Docker: `docker compose up --build`.

## One round

1. **Start a round.** Your browser makes a throwaway wallet, gets test XLM from friendbot and swaps some for test USDC. It opens a session on Stellar and deposits 100 USDC. The bot deposits the same.
2. **Long or Short.** Your order is encrypted in the browser. Orders are matched together every 6 seconds, at one price.
3. **Peek** shows what the operator can read: every order.
4. **Cash out.** The sequencer signs the result with two signatures. Your browser posts it, and the contract checks both and pays.

A round takes about a minute and a half and costs nothing.

## Two people

Open `/trade` in two browsers. In the first, choose **Play a friend** and paste the address from the second. Then send the second browser the invite link.

## This venue is not attested

Whoever runs the sequencer can read the orders. Here that is you. The attested venue runs the same code inside an Intel TDX machine and settles on a different contract, which refuses this venue's signatures. See [Security](SECURITY.md).

## Settings

| Variable | Default | What it does |
|---|---|---|
| `LATHRA_WEB_PORT` | 5180 | Port of the web app |
| `LATHRA_SEQUENCER_PORT` | 8790 | Port of the sequencer |
| `LATHRA_SEQUENCER_BIN` | built by cargo | Use a sequencer you already built |
