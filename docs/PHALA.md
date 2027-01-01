# Lathra on a secure machine

This page takes you from nothing to a private round on Stellar testnet, on a machine whose owner can't look inside. You don't write any code. You run one script, one step at a time.

**Where things stand:** no machine is running. We rented a real one twice: on 23 December 2026 with private perps only, and on 25 December for 49 minutes with an auction, a game, private perps with encrypted accounts and two handed-in apps (commit [`9574b42`](https://github.com/nickthelegend/lathra/tree/9574b42)). Both passed every check, were used and deleted: [what that showed](#what-the-real-machine-added).

| | |
|---|---|
| Time | about 25 minutes to the first round, most of it waiting |
| Money | the smallest machine is enough, and slow at private perps: **$0.061 an hour, $1.46 a day**. [Bigger ones, and 5, 10 or 20 days](#what-it-costs) |
| Its end | GitHub deletes it on [the day you set](#the-brake), whatever happens to your computer |
| Who can do it | the person whose computer holds the hub's admin key |

## Words used here

- **Secure machine:** a rented computer with an Intel chip that locks its memory (Intel calls this TDX). It is built so that the company that runs it can switch it off, but not read it. We rent it from **Phala Cloud**.
- **Hub:** our contract on Stellar testnet. It holds the deposits and pays them out.
- **Quote:** a note the machine makes, signed by Intel's keys. It says which program was started, and carries our program's public keys.
- **Measurement:** a fingerprint of the machine's system and of our program, taken from the quote. Change one letter of the program and it changes.
- **Image:** our program, packed so any machine can start it. Its **digest** is its fingerprint.

## Before you start

1. **This computer.** Use the one that deployed the hub: step 6 needs the hub's admin key, which the `stellar` program keeps there under the name `lathra-deployer`. Nobody else can do that step.

2. **Programs.** You need Node 22 or newer, [Rust](https://rustup.rs), [GitHub's program](https://cli.github.com) and [Stellar's program](https://developers.stellar.org/docs/tools/cli/install-cli). Then, in the project's folder:

   ```bash
   corepack enable && pnpm install
   ```

   ```bash
   npm install --global phala@1.3.1
   ```

3. **A Phala account.** Sign up at [cloud.phala.com/register](https://cloud.phala.com/register). Add money on the Billing page; the smallest amount is $1, and $5 is plenty. If you add a card, Phala charges $1 to check it and gives it back. Phala's rules: [billing](https://cloud.phala.com/about/billing). The page should call your account **prepaid**, with **auto top-up off**: [the brake](#the-brake) says why.

4. **The key.** Run this and follow it. It opens your browser.

   ```bash
   phala login
   ```

   Phala's program keeps the key in its own file in your home folder (`~/.phala-cloud`). Never paste it into this project, a chat or a commit. If you must use a variable, it is `PHALA_CLOUD_API_KEY`, set in your shell only.

5. **A second key, for GitHub,** so that it can delete the machine on its last day. Make one in Phala's dashboard under API Tokens. The next command asks for it; paste it there. GitHub shows it to nobody, and only the workflow on `main` that ends the machine gets it.

   ```bash
   gh secret set PHALA_CLOUD_API_KEY --repo nickthelegend/lathra
   ```

## The steps

Every step says what it will do and what it costs before it does it. Steps that spend or delete ask you to type `yes`. You can run any step again: if its work is done, it says so and stops.

Long codes are shortened here. Yours will differ.

### 1. Check

```bash
scripts/phala.sh check
```

Free, and changes nothing. The first time, only the last day and the image should be missing:

```text
  ok      the hub on testnet answers and only takes attested keys (CDM23UVU…VVPQ2P)
  ok      this computer has the hub's admin key ("lathra-deployer")
  ok      GitHub can build the image
  ok      Phala's program is signed in
  MISSING the machine's last day
          scripts/phala.sh until 2027-01-29     (or another day; costs nothing by itself)
  ok      tdx.small (1 vCPU, 2 GB) with 20 GB of disk costs $0.061 an hour, $1.46 a day; stopped, $0.067 a day
  ok      testnet's storage price is within reach: allow costs about 0.0331 XLM and register about 1.0 XLM, in free test money
  MISSING the image
          scripts/phala.sh image
```

The XLM is Stellar's test money. It is free and the script gets it by itself. If this line says `MISSING a lower price for testnet storage`, don't start a machine today: see [when testnet is too dear](#when-testnet-is-too-dear). The price can go from 1 XLM to hundreds within a day, so look again right before you rent.

### 2. Build the image

```bash
scripts/phala.sh image
```

GitHub builds the program on two of its machines, each on its own, and stores it at `ghcr.io/nickthelegend/lathra-sequencer`. It takes about 10 minutes, most of it the program that calculates on encrypted accounts. For a public repository that is free. The first time GitHub also prepares the checker for step 5.

```text
  building: https://github.com/nickthelegend/lathra/actions/runs/…
  ok      ghcr.io/nickthelegend/lathra-sequencer@sha256:…
  ok      two of GitHub's machines built it, each on its own, and got this same digest
```

The digest is the image's fingerprint. If the last line says the two digests differ, the image still works, but nobody can check it by building it again.

**Phala has to be able to fetch it.** Built from a public repository, the image is public at once. GitHub makes it private when the repository is private. The script then prints the address of its settings page: open it, choose **Change visibility**, then **Public**. The image holds the compiled program on a plain Debian, and no key. Prefer to keep it private? See [below](#if-the-image-stays-private).

### 3. Set its last day

```bash
scripts/phala.sh until 2027-01-29
```

Free. The step says what the machine costs until then, and lets GitHub ask Phala once with its own key, so you know that the key works. `deploy` doesn't start anything without a last day. Run it again to choose another one. [How it ends](#the-brake).

```text
  From now until 2027-01-29, 23:00 UTC, a tdx.small costs $…
Set it? Type yes: yes
  ok      the machine ends at 2027-01-29 23:00 UTC
  ok      GitHub has just asked Phala about the machine with that key: https://github.com/…
```

### 4. Start the machine

**This starts costing money:** $0.061 an hour.

```bash
scripts/phala.sh deploy
```

```text
  ok      the registry serves the image
  ok      GitHub deletes it at 2027-01-29 23:00 UTC: $… until then
Start the machine and start paying? Type yes: yes
  ok      Phala has it as 04ad11e0…114423
  ok      the machine runs
  waiting for https://…-8790.….phala.network (the machine starts, then the program makes its keys)
  ok      the sequencer is up, with keys made inside: 5f0c2a91…7be4d3

Address: https://…-8790.….phala.network
Next: scripts/phala.sh attest
```

By now the program has made its keys, asked the machine for a quote, and had the hub check it. If the hub had refused, the program would take no rounds, and this step would say why.

The step waits 10 minutes for a new machine. If it gives up then, **the machine still exists and costs money**. Run the step again: it finds the machine and goes on.

**"Not found" doesn't mean gone.** On 25 December 2026 Phala's program (1.3.1) knew our machine no more by its name while it ran and cost money, because it had begun to ask for a newer version of Phala's answers. So our script asks for a fixed version, `2026-06-23`, and believes only the list: `phala cvms list`. If you delete a machine by hand, look at that list, too.

### 5. Check its proof

```bash
scripts/phala.sh attest
```

Free. The first time it compiles our checker, about 3 minutes. Every line must say `ok`:

```text
  ok      the hub accepts the quote: Intel signed it, and the machine is not in debug mode
  ok      the quote covers all three keys: both signing keys and the one orders are locked to
  ok      the boot record adds up to the quote's RTMR3 (… events)
  ok      Intel's lists say the machine's hardware is up to date and none of its certificates is revoked
  ok      the machine measured our compose file, which names exactly our image (…)
  ok      the machine also runs a script of Phala's that checks Phala's signature on the machine's settings file and empties the file if it is wrong (read on 23 December 2026)
  ok      nothing else was given to the machine to run
  ok      dstack's own verifier recomputed the operating system's measurements and they match (https://github.com/…)

Measurement: …
Next: scripts/phala.sh allow
```

### 6. Tell the hub to accept it

```bash
scripts/phala.sh allow
```

Only the hub's admin can do this. It is one transaction. The admin's key signs it, and a throwaway account pays for it with free testnet money. The step prints the price first: 0.12 XLM at 18:46 UTC on 22 December.

```text
Allow measurement 3f96aee4…c21043, checked …? Type yes: yes
  ok      allowed as "Phala lathra-sequencer src-…": https://stellar.expert/explorer/testnet/tx/…
```

### 7. Register its keys

```bash
scripts/phala.sh register
```

Sends the quote to the hub in a real transaction. The hub checks Intel's signatures itself and accepts the machine's keys for 7 days.

This is the dearest step: **0.9 test XLM on 23 December**. At 17:28 UTC the day before it would have been about 2,900: see [when testnet is too dear](#when-testnet-is-too-dear). Nearly all of it is rent for the 8 KB the hub stores for 60 days. A test account starts with 10,000. If the step costs more, the script gets more by itself, up to about 50,000 XLM. It costs no real money.

```text
Costs about 3.6 XLM of testnet money, paid by a throwaway account made for this.

  ok      registered until … UTC: https://stellar.expert/explorer/testnet/tx/…
```

### 8. Play every app

```bash
scripts/phala.sh round
```

Throwaway accounts play one auction, one game, one round of perps, and [the guide's app](BUILD.md), which the step hands in first. They pay in, send sealed messages and get paid, the auction [on a proof](SDK.md#auction). It took 7 minutes with one of GitHub's processors; on the smallest secure machine it took 14. Nearly all of it is the round of perps, which is [calculated on encrypted accounts](RUN.md#with-encrypted-accounts).

```text
  ok      a secure machine, checked the way a player's page does it: its keys are in the quote … that the hub registered
  ok      auction: open on Stellar with 3 stakes of 20 XLM: https://stellar.expert/…
  ok      auction: 2 sealed bids, a proof made in … s that the contract checked, one payout of 29, 11, 20 XLM: https://stellar.expert/…
  ok      rps: 2 sealed messages, one payout of 20, 0 XLM: https://stellar.expert/…
  ok      perps: round … is open: https://stellar.expert/…
  …
  ok      settled: 98.… and 101.… USDC paid out: https://stellar.expert/…
  …
  ok      hands@…: 2 sealed messages, one payout of 20, 0 XLM: https://stellar.expert/…

Those were real private sessions. The app shows them at /explorer.
```

Keep these links. They are the proof.

### 9. Let players in

The public page has one address, our public server's. That server sends players on to the machine while it runs ([how](../deploy/practice/README.md#a-secure-machine-beside-it)). `register` prints this line with the machine's address in it:

```bash
LATHRA_MACHINE=https://…-8790.….phala.network deploy/practice/deploy.sh …
```

From then on nobody has to look after it: [what happens by itself](#living-with-it).

### 10. Stop paying

```bash
scripts/phala.sh delete
```

Deletes the machine and its disk. After that it costs nothing. Nothing on it is needed again: a new machine makes new keys. The page goes on by itself on the public server, and says "Not attested" again.

There is also `scripts/phala.sh stop`. It keeps the disk, and **a stopped machine still costs about $0.07 a day**. Use it only for a break of a day or two.

It takes about half a minute until Phala's list is empty, and the step waits for that. Make sure that nothing is left:

```bash
phala cvms list
```

The hub would go on accepting the machine's key until its seven days are over. That is harmless, because the key is gone with the machine, but the explorer would call it "Active". The admin can end it at once, for next to nothing; `…` is the key from step 4:

```bash
stellar contract invoke --id CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P --source lathra-deployer --network testnet -- revoke_enclave --session_key …
```

Finished rounds stay settled. A round that is still open can't be settled after this: its deposits go back when its time is over.

To see at any time what runs and what it costs:

```bash
scripts/phala.sh status
```

## The brake

**The last day.** `scripts/phala.sh until 2027-01-29` writes the day into this repository on GitHub. From 23:00 UTC of that day on, GitHub deletes the machine ([the workflow](../.github/workflows/phala-end.yml)). It looks at 17 and 47 minutes past every hour, and goes on until Phala lists the machine no more. No computer of ours has to be on. `scripts/phala.sh until now` makes the next look the last.

Try it before you rent. Without a machine, this shows that the clock, GitHub and the key work, and costs nothing:

```bash
scripts/phala.sh until now
```

After 17 or 47 past, [the workflow's page](https://github.com/nickthelegend/lathra/actions/workflows/phala-end.yml) has to show a green run "The machine's last day" that says `there is no machine called "lathra-sequencer"`.

**If GitHub fails that day,** nothing is lost, it only gets later. GitHub says itself that such runs can start late, or be left out when it is busy ([schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)). The next one, half an hour later, does the same. A whole day without GitHub costs $1.46. If Phala refuses or the key has expired, the run is red and GitHub writes an email to whoever set the workflow up. Then delete it from any browser, a phone too: [cloud.phala.com/dashboard](https://cloud.phala.com/dashboard).

**Without a key at GitHub: one sitting.** For a trial of a few hours, while you stay at the computer, one step takes the place of 3 and 4:

```bash
scripts/phala.sh one-sitting 3
```

It starts a `tdx.small` for at most 4 hours, and **nobody but this computer deletes it**. Before the machine starts, a program starts here that waits for the end, deletes the machine and goes on until Phala lists it no more. If it can't reach Phala, no machine is started. If that program is ever gone, `status` says so, and `one-sitting` starts it again for the same end. It keeps a Mac from falling asleep by itself, but not with its lid closed. If the computer is off, asleep or offline at that time, the machine goes on and costs $1.46 a day until somebody deletes it, here with `scripts/phala.sh delete` or in any browser at [cloud.phala.com/dashboard](https://cloud.phala.com/dashboard). So set an alarm of your own. [The trial of all this](../deploy/phala/rehearsal/sitting.ts) uses a stand-in for Phala.

**The money itself is the last brake.** Phala's [billing page](https://cloud.phala.com/about/billing) says:

- **Prepaid:** the machines stop when the balance is empty. So put on it what the days cost and leave auto top-up off, and more than that can't be spent.
- **Post-paid:** the balance is used first, and what comes after it you owe. The machine runs on, and your card is charged when the debt reaches a limit that Phala sets.

Phala has no end date of its own for a machine, in its program (1.3.1) or on the pages we read.

**What was spent:** count the hours, and read the balance on the Billing page of Phala's website.

## What it costs

A `tdx.small`, 1 vCPU and 2 GB, with 20 GB of disk, by Phala's price list on December 24, 2026. `scripts/phala.sh check` reads the price anew.

| | |
|---|---:|
| An hour | $0.061 |
| A day | $1.46 |
| 5 days | $7.30 |
| 10 days | $14.59 |
| 20 days | $29.18 |
| Stopped, disk kept, a day | $0.067 |
| Deleted | $0 |

**Which size?** The program needs 244 MB of memory, so every size has enough. What a bigger one buys is time: a match of private perps is calculated on encrypted accounts, on every core there is. The auction and the other apps are quick on all of them.

| Size | vCPU | An hour | A day | One match |
|---|---:|---:|---:|---|
| `tdx.small` | 1 | $0.061 | $1.46 | 344 and 450 seconds, measured on 25 December. On the 23rd, 266 and about 290 |
| `tdx.medium` | 2 | $0.119 | $2.85 | not measured |
| `tdx.large` | 4 | $0.235 | $5.63 | not measured |
| `tdx.xlarge` | 8 | $0.467 | $11.20 | not measured |
| `tdx.2xlarge` | 16 | $0.931 | $22.34 | not measured |

Four of GitHub's threads needed 53 seconds and one 86, so don't expect half the time for twice the cores. The size comes with the step: `LATHRA_PHALA_TYPE=tdx.large scripts/phala.sh deploy`. To change the size of a machine that exists, delete it first. The size is part of the measurement, so `attest` and `allow` come again.

## How to know it really worked

A green word on our own page proves nothing, so step 5 follows a chain in which each link checks the next:

1. **Intel signed the quote.** The hub on Stellar checks this itself, against Intel's root key, which is written into the contract. Nobody can change it, us included.
2. **The quote names our keys.** It carries a fingerprint of the two keys that sign results and of the key your orders are locked to. A key made anywhere else doesn't match.
3. **The machine started our program.** The quote's last register (RTMR3) adds up only if the machine was started with exactly the settings we checked: our compose file, which names the image by its digest, and [one script of Phala's](#the-script-phala-adds). The quote doesn't say which source the image was built from. That is in the log of GitHub's build, which names the commit and the digest. `deploy/phala/build.sh image.tar` builds it again and prints the digest, for anyone who wants to compare. It is made to give the same digest everywhere; step 2 shows whether it did on two machines.
4. **The system under it is the real one.** dstack's own verifier, run by GitHub and not by us, recomputes the operating system's measurements and compares them with the quote.
5. **The hub took it.** `/explorer?tab=attestations` in the app shows the machine, its measurement and the transaction.

If you want someone else's opinion, paste the `quote` from the sequencer's `/attestation` page into Phala's own checker at [proof.t16z.com](https://proof.t16z.com).

One thing no check shows: that the chip itself has no flaw. You trust Intel for that. [Security](SECURITY.md) says what else you trust.

### The script Phala adds

Phala puts a small script of its own beside our compose file, without being asked. We saw it on 23 December 2026, and had read nothing about it in the pages listed [at the end](#where-the-facts-come-from). It is part of what the machine measures, and anyone can read it in the machine's settings ([ours](proof/2026-12-23/app-compose.json), under `init_script`).

It looks at one file, `.user-config`, which can be sent to a machine later and is not measured. If the file has Phala's signature for this machine, the script keeps its contents. If not, it replaces them with `{}`. It does nothing else.

By the source of dstack 0.6.7, the system does nothing with that file unless the settings contain `launch_token_hash`, and ours don't. Our container can't see the file either: it is only given dstack's socket. We checked this for the image `dstack-0.6.7`, the production one: dstack's own description of it says `is_dev: false`. With another version, or a development image, somebody has to look again.

`attest` knows the script by its SHA-256 (31bdb7e7…). Any other script stops the step.

## What a player sees

**While the machine runs,** the page asks it for its proof, in the player's own browser: the quote names the machine's keys, it is the very quote Stellar checked, the machine is not in debug mode, its program is on the contract's list, and its key is good for another hour. Only then it says **Attested**, with a link to what Stellar has of it, and seals the message to that machine. It checks again every five minutes, and whenever the machine shows other keys. If anything is wrong, the player simply plays on the public server, and the page says **Not attested**.

**On the trading page** the player also sees their own account the way the machine holds it, as bytes, and each step on it as it runs. Of the other player nothing is shown. How long a match takes still tells both of them roughly how many orders were checked. The machine has room for one round of private perps at a time, 30 minutes to trade and 15 to be paid out; whoever comes meanwhile is told when the place is free at the latest. The other apps go on beside it.

**If it dies in the middle of a session,** the page says "The server went quiet. Your 20 XLM come back in 6:12" and counts down. When the time is over it gives the stakes back by itself, all of them. Nobody can win or lose such a session. New sessions go to the public server at once. The rehearsal pulls the plug on an auction, a game and a round of perps and [waits until every stake is back](#what-the-rehearsal-proves).

The chain knows that a machine's key was accepted, but not that the machine was deleted. So the app keeps a list of our machines, `apps/web/src/lib/machines.ts`. After step 10, add the machine there with its day, or the explorer goes on calling it "Active" until its seven days are over.

## When a step fails

The script stops at the first problem and names it. Nothing after that point has happened.

| It says | What to do |
|---|---|
| `Setup required: a Phala account` | `phala login`. If you did, the key has expired: log in again |
| `Setup required: the hub's admin key` | You are on the wrong computer. Only the one that deployed the hub has it |
| `Setup required: a way for Phala to fetch the image` | Make the image public: step 2 |
| `GitHub's main is not the commit you have here` | `git pull` or `git push`, then again. The image must be built from what you see |
| `The build failed` | Open the link. A runner that ran out of disk or time: run the step again |
| `… is not answering` (the image registry) | Nothing was started, nothing was charged. Wait and try again |
| `Setup required: the machine's last day` | Step 3 |
| `Setup required: Phala's key at GitHub` | [Before you start](#before-you-start), 5 |
| `Phala refused … No available nodes` | No machine of this size is free now. Wait, or take a bigger one: `LATHRA_PHALA_TYPE=tdx.xlarge scripts/phala.sh deploy` |
| `Phala refused … ` about money or a limit | Top up on the Billing page. A new account may run 8 machines and 16 vCPU |
| `No answer from the sequencer in 10 minutes` | **It still costs money.** Look at what it says: `phala logs --serial --cvm-id lathra-sequencer`. If you can't fix it now, delete it |
| `The machine runs, but the sequencer takes no rounds` | It gives the reason. `Setup required: no TDX quote`: the machine has no secure hardware or its socket is missing; delete it and deploy again. `rejected by the SessionHub verifier`: copy the text into an issue; that is our bug or a new kind of Intel certificate |
| `Intel's lists do not clear this machine` | A certificate of this machine was withdrawn. Delete it and deploy again to get another |
| `NOTE Intel says this machine's hardware is "…"` | Phala has not installed Intel's newest fix. The hub still takes it. It is weaker proof: say so if you show it, or try another machine |
| `The machine runs another compose file than ours` | You changed something since the deploy. Run `deploy` again, then `attest` |
| `Nobody has read this yet, so the machine is not allowed` | The machine was given a script that `attest` doesn't know: Phala changed [the one it adds](#the-script-phala-adds), or you used a private image. Read all of what is shown. If it opens a door into the machine (a login service such as `ssh`, a second program, a download), delete the machine. If not, write its SHA-256 and what it does into `KNOWN_SCRIPTS` in `deploy/phala/checks.ts`, and run `attest` again |
| `dstack's verifier does not accept the machine's operating system` | Open the link for the reason. Do **not** go on to `allow` |
| `Setup required: the hub's permission for this machine` | Run `attest`, then `allow` |
| `Setup required: a lower price for testnet storage`, or `Stellar storage is unusually expensive right now` | [When testnet is too dear](#when-testnet-is-too-dear). Nothing was sent |
| `this costs more than one test account holds: getting more test XLM` | Nothing. The script brings what is missing, which takes about 10 seconds for each 10,000 XLM |
| `This key's 7 days are over` | [Living with it](#living-with-it) |
| `No … after … s` during a round | The deposits are safe. When the round's time is over, anyone returns them: `scripts/phala.sh refund <round number>` |

## When testnet is too dear

**On 22 December 2026 at 18:42 UTC it was cheap, and it can change within hours.** Stellar's test network charges test money for storing data, and the price jumps when the network is fuller than the target in its settings. That happened on 22 December:

| UTC | `allow` | `register` |
|---|---:|---:|
| 17:28 | 93.8 XLM | about 2,900 XLM |
| 18:40 | the network raised its target from 7 to 9 GB | |
| 18:46 | 0.12 XLM | about 3.6 XLM |

When testnet holds more than 9 GB, the price climbs again. The tokens are free, but one step can bring together about 50,000 at most: 10,000 for a new account, and four more times 10,000.

`check` prints today's price for the two steps that need the machine. `deploy` looks again before it starts anything, so you don't pay Phala for a day on which you can't register.

If the price climbs past the limit **while the machine runs**:

1. Nothing was sent and nothing is broken. The machine keeps its keys, and `attest` and `allow` stay done.
2. Look at the price again after half an hour:

   ```bash
   scripts/phala.sh check
   ```

3. Falling? Wait, and run `register` again. The machine costs $0.061 an hour meanwhile. Not falling? Stop paying, and come back another day. A new machine needs `attest` and `allow` again:

   ```bash
   scripts/phala.sh delete
   ```

Don't let the machine restart while you wait: it would make new keys.

How we know the price without a machine: nobody can ask the hub to price a registration without a real quote over our own keys. But rent is paid by the byte, and we know what a registration stores. The rehearsal measures it: 7,836 bytes, about 31 times as much as `allow` stores. So `check` asks the hub for the price of `allow` and multiplies. Later registrations on the same hub cost about half, because two lists are made only once.

## Living with it

- **After a restart the keys are new.** They exist only in the machine's memory. The public server sees that, registers the new ones (about 1 test XLM, from a throwaway account; anybody may do it, because the contract checks the quote) and sends players there again. Without the public server: `attest`, then `register`.
- **Every 6 days the program starts anew by itself**, because the hub forgets a key after 7. It waits for a moment in which no stake is in play, at most until the last hour of the key. So the machine can run for weeks.
- **A session caught by a restart can't be settled any more.** Its stakes go back to the players, in full, once its time is over. The page and our bots do that; by hand it is `scripts/phala.sh refund <round number>`.
- **When it doesn't answer** for 20 seconds, new players stay on the public server until it does.
- **A new version of the program** has a new measurement. Run `image`, `deploy`, `attest`, `allow`, `register`.
- **A new machine** has a new measurement too, even with the same program, because the measurement includes the machine's own number.

## If the image stays private

Phala then needs a key that can read it. Make one at GitHub under Settings, Developer settings, Personal access tokens, with the single right `read:packages`. Put it in a file **outside this project** with these three lines:

```text
DSTACK_DOCKER_USERNAME=
DSTACK_DOCKER_PASSWORD=
DSTACK_DOCKER_REGISTRY=ghcr.io
```

Then name the file, and only its name, before the deploy step:

```bash
export LATHRA_REGISTRY_ENV=/path/to/that/file
```

Our script never opens the file; it hands the path to Phala's program, which encrypts it for the machine ([Phala's page](https://docs.phala.com/phala-cloud/cvm/create-with-private-docker-image.md)). The machine then also runs Phala's own start script, which logs in to the registry, and is sent the registry's name and key. Step 5 knows the login by its name, but not that script: it shows it to you and stops. Read it, and add its SHA-256 as the table above says. A public image is simpler and leaves less to trust.

## What a secure machine protects, and what it costs

| | |
|---|---|
| How | The program with every app runs inside the locked machine |
| Who could read your order | Someone who breaks Intel's chip |
| What the line to it still tells | Who speaks, how often and when, and when a match of perps begins and ends. Not what is said, and not how long it is ([sizes](SECURITY.md)) |
| Who you trust | Intel, and Phala to run its machines properly |
| Money | One tdx.small: $1.46 a day. [For 5, 10 or 20 days](#what-it-costs) |
| State | Private perps ran in one on 23 December 2026; an auction, a game, private perps and two handed-in apps on 25 December. Both are deleted. The auction with a proof has not run in one |

## What the rehearsal proves

GitHub ran all of this on 25 December 2026 ([the run](https://github.com/nickthelegend/lathra/actions/runs/51750181153)): the image that ships, dstack's own simulator in place of the machine, and a private Stellar network for the parts the real hub must refuse. No secure machine was there, so **nothing in it is attested**.

**Shown, with nothing pretended:**

| What | Result |
|---|---|
| The shipped program without a secure machine | Starts, says `Setup required: no TDX quote`, refuses every round |
| The shipped program on the simulator, new and old version | Refused. The hub on testnet says `Error(Crypto, InvalidInput): failed secp256r1 verification`: Intel's signature doesn't cover our data |
| The shipped program on a simulator with working test signatures | Refused by the program, and by the hub: `PckRootNotIntel` |
| The shipped program asked to rehearse | It doesn't know the word. The switch isn't in it |
| The hub on testnet with a quote from a real dstack 0.6 machine (someone else's, recorded) | Accepted. So the hub needs no change for today's Phala machines |
| dstack's verifier and ours, on that real quote and on the simulator's | Accept the first, refuse the second |
| Step `deploy` with no Phala account, with a missing image, with a registry that is down | Stops before anything costs money, and says why |

**Shown with a test key in Intel's place.** The private network's hub is built from the same source, with the test key where Intel's root is. That change is made in a temporary copy, never in this project. It calls itself `rehearsal`, and nothing about it is attested.

| What | Result |
|---|---|
| Steps `attest`, `allow`, `register`, `round`, `status` and `refund`. `allow` and `register` also twice; `register` and `refund` also too early | They work, say it is already done, or name what is missing |
| An auction, a game, a round of perps and an app handed in, each opened, paid in, played with sealed messages and paid out | Done in 7 minutes, with one core and 243 MB of memory. A match of perps on encrypted accounts needed 84 seconds |
| An app handed to the public server only, opened by two players at the machine | The machine got it from the public server. They played and were paid, and the result that the machine signed names the app's sha256 |
| What registering stores | 7,836 bytes the first time. The second registration cost half as much |
| The public server with the machine beside it | Told only the machine's address, it sends players there. Their own programs check the machine and play there |
| The trading page in Chrome, at the machine | A whole round against its bot: opened, paid in, an order sealed and matched, paid out |
| Everything that passes our server and Phala's during an auction and a game of the app handed in, both ways, searched | The auction's bid is nowhere. After the login every piece on the lines has 8,224 characters |
| Somebody on the way puts in a key of their own, also with a quote over it that is signed as well as ours | Refused in the player's program before anything is sent. The player plays on the public server |
| A program that brings no key for its line | Refused, and told what to do |
| **The machine ends while people play** an auction, a game and a round of perps | The next player lands on the public server at once and plays a whole game there. The pages say that the server went quiet and count down to the refund. The pages and `refund` then give every stake back |
| It starts again with new keys | The public server registers them itself, and players go there again. Nobody ran a step |
| Its keys get old | It starts anew by itself when nobody plays (after 4 minutes here, after 6 days as it ships) |
| The last day: the workflow's own text, the script and Phala's program, with a stand-in for Phala | Before it nothing happens. After it the machine is deleted. When Phala doesn't answer or refuses the key, the run is red and the next one tries again |
| A machine nobody allowed; someone else's key with our quote; an expired certificate | Refused: `MeasurementNotAllowed`, `ReportDataMismatch`, `PckCertificateExpired` |

`check` ran on the project's own computer the same day: it found everything except the last day and the image.

**The image.** GitHub builds it on two machines, and `image` stores it only under the digest it got. The one with every app is built when the step runs. A trial on 24 December gave [the same digest twice](https://github.com/nickthelegend/lathra/actions/runs/51550599244), in 2 minutes. The one that ran in the real machine on 23 December ([its build](https://github.com/nickthelegend/lathra/actions/runs/51260461027)) can still be pulled by anybody:

```text
ghcr.io/nickthelegend/lathra-sequencer@sha256:5850107635615465aaf823869470713747c9abb38ea80e70bda77cdf3b71b82d
```

## What the real machine added

On 23 December 2026 we started, checked, registered, used and deleted a real `tdx.small`. [Its proof](proof/2026-12-23/README.md) is kept, and `pnpm proof` checks it without the machine.

- Our image runs on a real machine, and a real quote names *our* compose file.
- The hub on testnet accepted the quote of our own machine and paid two rounds on its signature: one from the step `round`, and one between two browsers.
- Phala adds a script nobody had told us about. `attest` stopped to show it, and we read it before going on.
- `register` really cost 0.9 test XLM, and that day's program needed 266 and about 290 seconds for a match.
- The page as it was took a match for a broken connection and could not say what it waits for. It can now.
- `delete` said that the machine was still there, because Phala needs half a minute. It waits for that now.

On 25 December 2026 a second `tdx.small` ran for 49 minutes, with commit [`9574b42`](https://github.com/nickthelegend/lathra/tree/9574b42). It cost about $0.05.

| What it did | On Stellar |
|---|---|
| Its proof passed every check of step 5, dstack's own verifier among them ([the run](https://github.com/nickthelegend/lathra/actions/runs/51757933973)) | [allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21) |
| Private perps on encrypted accounts: a match in 344 seconds | [98.573 and 101.427 USDC](https://stellar.expert/explorer/testnet/tx/f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad) |
| The same from the trading page, against our bot: a match in 450 seconds, the payout 75 seconds after **Cash out** | [99.99 USDC](https://stellar.expert/explorer/testnet/tx/60871e8c4f68f6e1ea93c307e83398cb5b8b887e5cabb4a18b0dbfb4e7b5a8f9) |
| Two auctions, one by script and one from the page | [29, 11, 20 XLM](https://stellar.expert/explorer/testnet/tx/8d3fbad9cc1c100745176323ed7fa01744d419a2be59786b5f115091a65c88f7), [the page's](https://stellar.expert/explorer/testnet/tx/4ea96694af294aab4ec5944bccb18a4a0c57b0ef5aaa9bf53074482b9ed93316) |
| Rock paper scissors, and the guide's app, handed in | [20, 0 XLM](https://stellar.expert/explorer/testnet/tx/b0c73f869a09685492b13a979a7f59a6b6bae0418d851dc29c1d4ec4556ac9b9), [20, 0 XLM](https://stellar.expert/explorer/testnet/tx/49c9c668839690fdc09bd139832728ef810f1d93a3da79a217066c904eda961f) |
| [The sealed tender](../examples/tender/README.md), handed in | [15.5, 20, 24.5, 20 XLM](https://stellar.expert/explorer/testnet/tx/b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2) |
| Deleted after 49 minutes, with no round open | [its key revoked](https://stellar.expert/explorer/testnet/tx/fb922d6977daf19196feaa57b8863ce7a14fff25599cda0b3ff9f4b48722ff20) |

It also showed that ["not found" doesn't mean gone](#4-start-the-machine).

**Not shown yet,** because only a rented machine can show it:

- whether the measurement stays the same after a stop and a start, and after the program ends itself and Docker starts it again;
- how long Phala's gateway keeps a quiet line open. If it cuts one, the SDK opens it again;
- `deploy` refusing to change a machine's size, tried only against a stand-in for Phala's program.

Run it again by hand from the repo's Actions page: **Phala**, **Run workflow**, `rehearse`.

## Where the facts come from

Read on 22 December 2026. Prices and versions change; `scripts/phala.sh check` reads the machine's price live.

- Prices and what a stopped machine costs: [cloud.phala.com/about/pricing](https://cloud.phala.com/about/pricing), [billing](https://cloud.phala.com/about/billing)
- System versions: [reference values](https://cloud.phala.com/reference-values/os-images). We ask for `dstack-0.6.7`, the newest that day
- Commands: [deploy](https://docs.phala.com/phala-cloud/phala-cloud-cli/deploy.md), [all of them](https://docs.phala.com/phala-cloud/phala-cloud-cli/overview.md)
- When a machine won't start: [troubleshooting](https://docs.phala.com/phala-cloud/troubleshooting/troubleshooting.md)
- What a quote holds: [attestation fields](https://docs.phala.com/phala-cloud/attestation/attestation-fields.md)
- The simulator, and why its quotes are worth nothing: [dstack local development](https://docs.phala.com/dstack/local-development.md)
- Not stated anywhere we read: whether a machine keeps its measurement when it is stopped and started again
