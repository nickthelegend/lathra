# The public server

The page is https://lathra-stellar.vercel.app and its server is https://lathra-api.201-18-198-162.sslip.io. It runs the same program as `pnpm start`, with the three apps: the sealed auction, rock paper scissors and private perps, and with the apps people hand in ([docs/BUILD.md](../../docs/BUILD.md)). **It is not attested: we run it, so we could read what the players send.** Test money only.

`pnpm start` never uses this server. It starts its own on your computer.

## What runs there

The main container, without root, with a read-only disk, with a writable volume for pending payouts and one for the apps people hand in (the volume `apps`, 32 files of 512 KB at most), and two secrets, both for [random numbers](#random-numbers): the sequencer, four bots, and the gate (`apps/house/src/gate.ts`). The sequencer is the program GitHub Actions built from this source; the image build compares its sha256 with `scripts/lib/prebuilt.json`. `/health` says which commit runs.

- **Keys** are made in memory at every start and written nowhere. The first visitor after a start registers the new key on the practice contract, which takes any key.
- **Who may use it:** a page on any address may use the apps (`/apps`, `/sessions`, `/vrf`, `/status`, `/attestation`). The trading page's own routes (`/markets`) and the operator's window answer our page only.
- **Limits:** 12 sessions at a time, 2 for a wallet, 5 for a network address, 20 new ones an hour. At most 100 XLM or 100 USDC from each player, and 15 minutes. The whole list: `docs/SDK.md`, Limits.
- **Apps from outside:** anybody can hand one in, 20 an hour from a network address. Each is a wasm file that an interpreter runs, with no way to anything outside its session and an end to all it may use ([the numbers](../../docs/SDK.md#limits)). They survive a new start. The bots play none of them but our own tender, which they know by its code: any other could take their stake every time. To take one away: delete its file from the volume and start the container anew; whoever has the file can hand it in again.
- **When it is full**, the page says so, with the time until a session ends at the latest.
- **When somebody leaves**, the practice gate saves the public settlement arguments for rock paper scissors, auctions and our sealed tender in the `payouts` volume. It normally gives players 30 seconds (75 for a tender), checks Stellar and submits any outstanding result from a temporary fee account. A bot in the session can still pay or refund.
- **When the server starts anew**, it retries saved results until the contract closes or the payout window expires. Keep the volume across upgrades. It contains no wallet, losing offer or player message. An unfinished session or a result lost before the gate saved it can still end in a refund after timeout.
- **When something is wrong**, `/health` says what (`ok`, `why`) and the log says it once. It still answers with 200: Docker marks a container with a failing check, the proxy then takes it off its address, and the page could no longer tell anybody why. If the sequencer does not answer for a minute, the container ends and Docker starts it again.
- It starts anew by itself when nobody plays and it is 20 hours old or has had 300 sessions. The sequencer keeps every session in memory.

## The second container: a round on encrypted accounts

It runs only when `deploy.sh` is told to (`LATHRA_ENCRYPTED=1`). It is the same image with the program of `pnpm start:encrypted`: private perps whose accounts stay encrypted while the server calculates on them. The proxy passes `/encrypted/` on to it, and on `/trade` people choose between **Quick** and **Encrypted**.

- **One round at a time.** A match takes one processor for minutes. The page says how long one takes before the start, from the server's own measurement, and when the place is taken it says when it is free at the latest: 10 minutes to trade and 10 to pay out.
- **The last encrypted round** is there for everybody else. After each new version the server plays one round itself, with a throwaway account against its own bot, and keeps what its own player was sent, with the times and the transactions (`apps/house/src/record.ts`, the volume `rounds`). A visitor's round is never recorded. The main container serves the file, so it is there without the second one, too.
- **It stays out of the way.** One processor, but only while nobody else on the server wants it (`cpu_shares: 2`), and 600 MB. If it needs more, it ends alone and starts anew.
- **It watches a neighbour.** With `LATHRA_NEIGHBOUR=https://…`, an event stream with one event every few seconds, it takes no new round while those come more than 3 seconds late or not at all, and for 5 minutes after. A round that is on goes on.
- **It is not attested,** and its key is on the same server: we could read these accounts as well.
- **It keeps what players won.** `/accounts/<player>/pay` adds a payout from Stellar to that player's encrypted total ([how](../../docs/FHE.md#what-a-player-has-won)). /demos/agents uses it.
- **It calculates on numbers that visitors encrypt** ([how](../../docs/FHE.md#fhe-in-code)), one step at a time, at `/encrypted/fhe`. A match goes first: until it is done, steps are told when to come back. It keeps 48 ciphertexts of 263 KB at most, each for 10 minutes, and forgets them all when it starts anew.
- **Of the apps it has private perps only.** Apps, sessions and random numbers are the main container's, and only that one gets the two files for random numbers.

GitHub tries both containers with every change here, with real rounds: [`practice-both.yml`](../../.github/workflows/practice-both.yml).

## A secure machine beside it

When one runs ([docs/PHALA.md](../../docs/PHALA.md)), name its address once, in front of the deploy command below:

```bash
LATHRA_MACHINE=https://…-8790.….phala.network
```

The server then passes `/machine` on to it and says so in `/status`. It can't read what passes there. Every player's browser checks the machine itself; this server's word counts for nothing.

- **It looks at the machine every few seconds.** No answer for 20 seconds: new players stay here. It answers again: they go there again.
- **The machine has new keys** after every start. This server registers them on the attested contract from a throwaway account; anybody could, because the contract checks Intel's quote.
- **The machine is gone for good:** nothing to do. To take the address out, deploy again with `LATHRA_MACHINE=`.
- `/health` says what it sees of the machine.

## Random numbers

The server proves draws of [Lathra VRF](../../docs/VRF.md) and pays for two transactions of each. For that the main container reads two files, which are in no image, in no environment variable and not in the second container: the VRF's key, and the accounts that pay, one secret seed a line. Both have mode 600 and belong to the container's user (1000). If one is missing or others may read it, `deploy.sh` says "Setup required" before it sends, builds or stops anything. Hand them over by pipe, so that they are on no screen:

```bash
ssh root@SERVER 'install -d -m 700 -o 1000 -g 1000 /opt/hk/lathra/vrf'
ssh root@SERVER 'cd /opt/hk/lathra/vrf && install -m 600 -o 1000 -g 1000 /dev/stdin key' < "$LATHRA_VRF_KEY_FILE"
ssh root@SERVER 'cd /opt/hk/lathra/vrf && install -m 600 -o 1000 -g 1000 /dev/stdin payers' < "$LATHRA_VRF_PAYER_FILE"
```

`pnpm exec tsx scripts/vrf-payers.ts <file>` makes the paying accounts on testnet and prints their addresses. The key belongs to one contract and can't be exchanged there: a server with another key says so and proves nothing.

- `GET /vrf` tells whether the server proves draws now, and if not, why.
- **Limits:** 30 draws an hour for a network address, 120 for a caller, 20 XLM of fees a day, 5 XLM for one transaction. Whoever meets one reads which it was, and when it goes on.
- **Somebody steals the key:** they can hand in proofs as we do. They can't know a number early or choose one, because half of it is drand's. They could take the paying accounts' test XLM, too.
- **We lose the key:** no draw gets a number any more. That needs a new contract.

## Put a commit online

The server first, then the page. Both from a clean checkout.

```bash
LATHRA_HOST=lathra-api.201-18-198-162.sslip.io LATHRA_ORIGIN=https://lathra-stellar.vercel.app \
  deploy/practice/deploy.sh root@SERVER
```

It lets the sessions being played finish, replaces the container and asks `/health` from outside. With the second container:

```bash
LATHRA_ENCRYPTED=1 LATHRA_NEIGHBOUR=https://mochlos-api.201-18-198-162.sslip.io/api/ticks/stream \
LATHRA_HOST=lathra-api.201-18-198-162.sslip.io LATHRA_ORIGIN=https://lathra-stellar.vercel.app \
  deploy/practice/deploy.sh root@SERVER
```

Every setting is said anew each time: without `LATHRA_ENCRYPTED=1` the second container is taken away.

```bash
deploy/practice/page.sh
```

It builds the page here, looks for keys and paths in it, and uploads only the built files.

## Going back

**Only the second container.** On the server, in `/opt/hk/lathra`. The page then says that there is no live round, and still shows the recorded one:

```bash
docker compose --profile encrypted stop encrypted
```

`start` instead of `stop` brings it back.

**The server.** `deploy.sh` keeps the image that ran before as `hk-lathra-api:before`, so going back is a restart and not a build. On the server, in `/opt/hk/lathra`, when `/health` says `"playing":0`:

```bash
docker compose --profile encrypted rm --stop --force encrypted
sed -i -e 's/^LATHRA_COMMIT=.*/LATHRA_COMMIT=before/' -e 's/^LATHRA_ENCRYPTED=.*/LATHRA_ENCRYPTED=/' -e 's/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=/' .env
docker compose up -d --wait
```

`/health` then names the older commit. Going further back is `deploy.sh` from a clean checkout of that commit, but not before 1a50731 while the page has the auction and the game: older servers have neither.

**The page.** Run `page.sh` from a clean checkout of the commit you want back. a69205d is the first page with the apps, and a420105 is the last one before them; that one works with the newer server as well. `vercel rollback` should be quicker. Not tried, and Vercel's free plan may only go one step back.

**The release.** It stays. The page and `docs/BUILD.md` name its files, and older versions remain installable. A mistake is fixed in the next version.

## Look and stop

On the server, in `/opt/hk/lathra`:

```bash
docker compose logs --tail 50     # each bot's transactions, no addresses of visitors
docker compose stop               # the page then says that the server does not answer
docker compose up -d
```
