# The practice venue online

The page is https://lathra-stellar.vercel.app and its server is https://lathra-api.201-18-198-162.sslip.io. It is the same practice venue as `pnpm start`, **without attestation: we run it, so we can read the orders in it.** Test money only.

`pnpm start` never uses this server. It starts its own on your computer.

## What runs there

One container without root, with a read-only disk and no secret: the sequencer, four bots, and the gate (`apps/house/src/gate.ts`). The sequencer is the program GitHub Actions built from this source; the image build compares its sha256 with `scripts/lib/prebuilt.json`. `/health` says which commit runs.

- **Keys** are made in memory at every start and written nowhere. The first visitor after a start registers the new key on the practice contract, which takes any key.
- **Limits:** 12 rounds at a time. 2 open rounds for a wallet, 5 for a network address, 20 new ones an hour. 100 USDC from each side.
- **When it is full**, the page says so, with the time until a round ends at the latest.
- **When somebody leaves**, the bot pays the round out for them once trading has ended. If there was no result, it sends both stakes back after the timeout. Either takes up to 15 minutes.
- **When the server starts anew**, open rounds stop. The contract still holds the stakes, and the page offers the refund after the timeout.
- **When something is wrong**, `/health` says what (`ok`, `why`) and the log says it once. It still answers with 200: Docker marks a container with a failing check, the proxy then takes it off its address, and the page could no longer tell anybody why. If the sequencer does not answer for a minute, the container ends and Docker starts it again.
- It starts anew by itself when nobody plays and it is 20 hours old or has had 300 rounds. The sequencer keeps every round in memory.

## Put a commit online

The server first, then the page. Both from a clean checkout.

```bash
LATHRA_HOST=lathra-api.201-18-198-162.sslip.io LATHRA_ORIGIN=https://lathra-stellar.vercel.app \
  deploy/practice/deploy.sh root@SERVER
```

It lets the rounds being played finish, replaces the container and asks `/health` from outside.

```bash
deploy/practice/page.sh
```

It builds the page here, looks for keys and paths in it, and uploads only the built files.

## Look and stop

On the server, in `/opt/hk/lathra`:

```bash
docker compose logs --tail 50     # each bot's transactions, no addresses of visitors
docker compose stop               # the page then says that the server does not answer
docker compose up -d
```
