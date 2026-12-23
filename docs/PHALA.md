# Lathra on a secure machine

This page takes you from nothing to a private round on Stellar testnet, on a machine whose owner can't look inside. You don't write any code. You run one script, one step at a time.

**Where things stand:** no machine is running. On 23 December 2026 we ran every step on a real one, played on it and deleted it: [what that showed](#what-the-real-machine-added).

| | |
|---|---|
| Time | about 45 minutes, half of it waiting. The machine runs for about 25 of them |
| Money | about 3 cents on the smallest machine, which is enough. Put $5 on the account |
| If you forget to stop it | $1.46 a day, and [nothing at Phala may stop it](#the-brake) |
| Who can do it | the person whose computer holds the hub's admin key |

## Words used here

- **Secure machine:** a rented computer with an Intel chip that locks its memory (Intel calls this TDX). The company that runs it can switch it off, but can't read it. We rent it from **Phala Cloud**.
- **Hub:** our contract on Stellar testnet. It holds the deposits and pays them out.
- **Quote:** a note the machine makes, signed by Intel's keys. It says which program was started, and carries our program's public keys.
- **Measurement:** a fingerprint of the machine's system and of our program, taken from the quote. Change one letter of the program and it changes.
- **Image:** our program, packed so any machine can start it. Its **digest** is its fingerprint.

## Before you start

1. **This computer.** Use the one that deployed the hub: step 5 needs the hub's admin key, which the `stellar` program keeps there under the name `lathra-deployer`. Nobody else can do that step.

2. **Programs.** You need Node 22 or newer, [Rust](https://rustup.rs), [GitHub's program](https://cli.github.com) and [Stellar's program](https://developers.stellar.org/docs/tools/cli/install-cli). Then, in the project's folder:

   ```bash
   corepack enable && pnpm install
   ```

   ```bash
   npm install --global phala@1.3.1
   ```

3. **A Phala account.** Sign up at [cloud.phala.com/register](https://cloud.phala.com/register). Add money on the Billing page; the smallest amount is $1, and $5 is plenty. If you add a card, Phala charges $1 to check it and gives it back. Phala's rules: [billing](https://cloud.phala.com/about/billing). Look at whether the page calls your account **prepaid** or **post-paid**: [the brake](#the-brake) says why.

4. **The key.** Run this and follow it. It opens your browser.

   ```bash
   phala login
   ```

   Phala's program keeps the key in its own file in your home folder (`~/.phala-cloud`). Never paste it into this project, a chat or a commit. If you must use a variable, it is `PHALA_CLOUD_API_KEY`, set in your shell only.

## The steps

Every step says what it will do and what it costs before it does it. Steps that spend or delete ask you to type `yes`. You can run any step again: if its work is done, it says so and stops.

Long codes are shortened here. Yours will differ.

Choose the smallest machine first. This holds for the window you type it in:

```bash
export LATHRA_PHALA_TYPE=tdx.small
```

### 1. Check

```bash
scripts/phala.sh check
```

Free, and changes nothing. The first time, only the image should be missing:

```text
  ok      the hub on testnet answers and only takes attested keys (CDM23UVU…VVPQ2P)
  ok      this computer has the hub's admin key ("lathra-deployer")
  ok      GitHub can build the image
  ok      Phala's program is signed in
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

GitHub builds the program on two of its machines, each on its own, and stores it at `ghcr.io/nickthelegend/lathra-sequencer`. It takes about 20 minutes. For a public repository that is free. A private one uses the GitHub account's build minutes: about 45 the first time, because GitHub also prepares the checker for step 4, and 30 after that.

```text
  building: https://github.com/nickthelegend/lathra/actions/runs/…
  ok      ghcr.io/nickthelegend/lathra-sequencer@sha256:…
  ok      two of GitHub's machines built it, each on its own, and got this same digest
```

The digest is the image's fingerprint. If the last line says the two digests differ, the image still works, but nobody can check it by building it again.

**Phala has to be able to fetch it.** Built from a public repository, the image is public at once. GitHub makes it private when the repository is private. The script then prints the address of its settings page: open it, choose **Change visibility**, then **Public**. The image holds the compiled program on a plain Debian, and no key. Prefer to keep it private? See [below](#if-the-image-stays-private).

### 3. Start the machine

**This starts costing money:** $0.061 an hour. Start [the brake](#the-brake) in a second window first.

```bash
scripts/phala.sh deploy
```

```text
  ok      the registry serves the image
Start the machine and start paying? Type yes: yes
  ok      the machine runs
  waiting for https://…-8790.….phala.network (it makes its encryption keys first, a minute or two)
  ok      the sequencer is up, with keys made inside: 5f0c2a91…7be4d3

Address: https://…-8790.….phala.network
Next: scripts/phala.sh attest
```

By now the program has made its keys, asked the machine for a quote, and had the hub check it. If the hub had refused, the program would take no rounds, and this step would say why.

Phala's program waits 5 minutes for a new machine. If it gives up then, **the machine still exists and costs money**. Run the step again: it finds the machine and goes on.

### 4. Check its proof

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

### 5. Tell the hub to accept it

```bash
scripts/phala.sh allow
```

Only the hub's admin can do this. It is one transaction. The admin's key signs it, and a throwaway account pays for it with free testnet money. The step prints the price first: 0.12 XLM at 18:46 UTC on 22 December.

```text
Allow measurement 3f96aee4…c21043, checked …? Type yes: yes
  ok      allowed as "Phala lathra-sequencer src-…": https://stellar.expert/explorer/testnet/tx/…
```

### 6. Register its keys

```bash
scripts/phala.sh register
```

Sends the quote to the hub in a real transaction. The hub checks Intel's signatures itself and accepts the machine's keys for 7 days.

This is the dearest step: **0.9 test XLM on 23 December**. At 17:28 UTC the day before it would have been about 2,900: see [when testnet is too dear](#when-testnet-is-too-dear). Nearly all of it is rent for the 8 KB the hub stores for 60 days. A test account starts with 10,000. If the step costs more, the script gets more by itself, up to about 50,000 XLM. It costs no real money.

```text
Costs about 3.6 XLM of testnet money, paid by a throwaway account made for this.

  ok      registered until … UTC: https://stellar.expert/explorer/testnet/tx/…
```

### 7. Play a round

```bash
scripts/phala.sh round
```

Two throwaway accounts open a round, deposit 100 test USDC each, trade against each other and get paid. It took us 9 minutes on the smallest machine, and can take 15. The first two are a wait for the round's public random number; the rest is matching on encrypted accounts.

```text
  ok      round … is open: https://stellar.expert/…
  ok      both deposited 100 USDC: https://stellar.expert/… https://stellar.expert/…
  ok      trading is open; the round's random number is on chain: https://stellar.expert/…
  ok      two orders sent, locked to the machine's key
  ok      matched: 1000 XLM at $…; each trader sees only their own side
  ok      the machine needed about … s for that match, on TFHE (tfhe-rs, …) accounts
  ok      settled: 98.… and 101.… USDC paid out: https://stellar.expert/…

That was a real private round. The app shows it at /explorer.
```

Keep these links. They are the proof.

### 8. Stop paying

```bash
scripts/phala.sh delete
```

Deletes the machine and its disk. After that it costs nothing. Nothing on it is needed again: a new machine makes new keys.

There is also `scripts/phala.sh stop`. It keeps the disk, and **a stopped machine still costs about $0.07 a day**. Use it only for a break of a day or two.

It takes about half a minute until Phala's list is empty, and the step waits for that. Make sure that nothing is left:

```bash
phala cvms list
```

The hub would go on accepting the machine's key until its seven days are over. That is harmless, because the key is gone with the machine, but the explorer would call it "Active". The admin can end it at once, for next to nothing; `…` is the key from step 3:

```bash
stellar contract invoke --id CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P --source lathra-deployer --network testnet -- revoke_enclave --session_key …
```

Finished rounds stay settled. A round that is still open can't be settled after this: its deposits go back when its time is over.

To see at any time what runs and what it costs:

```bash
scripts/phala.sh status
```

## The brake

**Phala may not stop a machine when your money is used up.** Its [billing page](https://cloud.phala.com/about/billing) says:

- **Prepaid:** the machines stop when the balance is empty.
- **Post-paid:** the balance is used first, and what comes after it you owe. The machine runs on, and your card is charged when the debt reaches a limit that Phala sets.

So start this in a second window, in the project's folder, before step 3. It deletes the machine after two hours, and tries again until Phala says it is gone. If you were done earlier, it finds no machine and ends.

```bash
caffeinate -is zsh -c 'end=$(( $(date +%s) + 7200 )); while [ $(date +%s) -lt $end ]; do sleep 30; done; until scripts/phala.sh delete --yes; do sleep 60; done'
```

`caffeinate` is part of macOS and keeps the Mac from falling asleep by itself. It can't help against a closed lid or an empty battery: then the machine runs on, and the brake deletes it when the Mac wakes. Is the Mac gone for longer? Delete the machine from any browser at [cloud.phala.com/dashboard](https://cloud.phala.com/dashboard). On the smallest machine a night of ten hours costs $0.61, and $4 are used up after 65 hours.

To keep the machine on purpose, end the brake with Ctrl-C and write down the day on which you will delete it.

**What was spent:** count the hours, and read the balance on the Billing page of Phala's website. `phala api /auth/me -q .credits` names a balance too, but it can say 0 when the key from `phala login` isn't allowed to read it.

## Which machine

Take the smallest, `tdx.small`: 1 vCPU and 2 GB. Matching on encrypted accounts is the only heavy work. On Phala's smallest machine **one match of two orders took 266 seconds, and in a second round about 290** (on 23 December 2026). Before, we had measured two matches per size on GitHub's computers. Phala's core was about twice as slow:

| Cores | One match, two traders, at GitHub | Phala machine of that size | An hour, disk included |
|---:|---|---|---|
| 1 | 114 and 143 seconds | `tdx.small` | $0.061 |
| 2 | 99 and 132 seconds | `tdx.medium` | $0.119 |
| 4 | not measured; step 7 prints it | `tdx.large` | $0.235 |

**Is one core fast enough?** Yes. These are the limits a round has to keep, and what the real machine needed:

| Limit | Allowed | Our machine needed |
|---|---|---|
| Keys made and the first answer | 10 minutes | about 4 seconds |
| Start of trading | 420 seconds | 119, waiting for the public random number |
| Both orders filled | 1,500 seconds | 311; about 650 if they had missed the first match |
| A quiet connection through Phala's gateway | 600 seconds, by the source of dstack 0.6.7 | about 350: the pause of 60, then the match |
| The signed result after both cashed out | 600 seconds | 63, payout included |
| The whole round on chain | 60 minutes | 8.5 |

The gateway's limit is the tightest: a match could take 540 seconds, not quite twice what we measured. With a third trader on one core it could get close, so take a bigger machine for that.

While it matches, a one-core machine answers nothing else. The app knows that: it says that a match "Takes a few minutes", counts the time and waits.

Memory is no limit. A whole round used 0.24 GB at most. With only 128 MB the program is stopped while it makes its keys, and nothing answers.

Without `LATHRA_PHALA_TYPE` the script rents a `tdx.large`.

To change the size of a machine that exists, delete it first. The size is part of the measurement, so `attest` and `allow` come again.

## How to know it really worked

A green word on our own page proves nothing, so step 4 follows a chain in which each link checks the next:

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

## What changes in the app

Start the app against the machine. Use the address from step 3:

```bash
VITE_SEQUENCER_URL=https://…-8790.….phala.network pnpm --filter @lathra/web dev
```

- The yellow line "Not attested. The operator can see your orders" is gone from the trade page.
- **Peek** shows only what the network sees. There is no operator's view to show.
- There is no bot to play against. The bot belongs to the practice venue. Choose **Play a friend** and use a second browser.
- Orders wait longer. The machine pauses a minute between matches, and a match itself took four and a half minutes on the smallest one. The practice venue pauses 6 seconds.
- A round pays out on the attested contract, not the practice one, and the explorer drops its "Not attested" label.

The chain knows that a machine's key was accepted, but not that the machine was deleted. So the app keeps a list of our machines, `apps/web/src/lib/machines.ts`. After step 8, add the machine there with its day, or the explorer goes on calling it "Active" until its seven days are over.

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
| `This key's 7 days are over` | See the next section |
| `No … after … s` during a round | The deposits are safe. After the round's hour anyone returns them: `scripts/phala.sh refund <round number>` |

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

- **After a restart the keys are new.** They exist only in the machine's memory. If the program or the machine restarts, run `attest`, `allow` and `register` again. `allow` will most likely say it is already done.
- **A round caught by a restart can't be settled any more.** Its deposits go back to the traders, in full, once its hour is over: `scripts/phala.sh refund <round number>`.
- **After 7 days** the hub forgets the keys. A quote works only once, so restart the machine, then `attest` and `register`.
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

Our script never opens the file; it hands the path to Phala's program, which encrypts it for the machine ([Phala's page](https://docs.phala.com/phala-cloud/cvm/create-with-private-docker-image.md)). The machine then also runs Phala's own start script, which logs in to the registry, and is sent the registry's name and key. Step 4 knows the login by its name, but not that script: it shows it to you and stops. Read it, and add its SHA-256 as the table above says. A public image is simpler and leaves less to trust.

## Three ways to keep an order private

| | A. Secure machine | B. Encryption only | C. Both |
|---|---|---|---|
| How | The matcher runs inside the locked machine | The matcher works on encrypted numbers. Three guards hold the key in parts; two must agree to open anything | The matcher in one locked machine, each guard in its own, with three different owners |
| Who could read your order | Someone who breaks Intel's chip | Two dishonest guards together | Someone who breaks the chip **and** two guards |
| Who you trust | Intel, and Phala to run its machines properly | Two of three guards | Neither alone |
| Speed | Four and a half minutes a match on the smallest machine, and a minute's pause between two. Plain numbers inside would be much faster; not measured | Slow too, because the numbers stay encrypted. Not measured here | Like B |
| Can a judge run it at home? | No | It would need no special machine | No |
| Machines | one tdx.small: $0.061 an hour, $1.46 a day, $44 for 30 days | none on your own computer; three ordinary servers for three real owners | one tdx.large and three tdx.small: $0.42 an hour, $10 a day, $300 for 30 days, if a guard fits the smallest machine (not measured) |
| State | Ran on 23 December 2026, deleted since | Not in this version | Not built |

**Today's image already keeps accounts encrypted inside the locked machine. That is not C.** The key sits in the same machine, so whoever breaks the machine has both. It adds no privacy and makes every match slower. For A, plain numbers inside the machine would be better, because they are much faster to match. The program does not allow that yet.

**Recommendation.**

1. **For the contest: the practice venue for everyone to play, and one real round on A.** The practice venue needs no account and no money, but whoever runs it can read the orders. A cost a few cents, and turned "the contract can check a secure machine" into a round that really did. Leaving it on for the judges costs $10 a week and needs a restart and two steps every 7 days.
2. **For a product: C.** A trusts one chip maker, B trusts that two of three people don't talk to each other. Together one failure reveals nothing. The hub on testnet should be able to take it as it is: the matcher's quote would carry the guards' joint signing key. Nobody has built or tested that.
3. Don't build C before the contest ends. It needs three owners more than it needs code.

## What the rehearsal proves

GitHub ran all of this on 22 December 2026 ([the run](https://github.com/nickthelegend/lathra/actions/runs/51123935311)): the image that ships, dstack's own simulator in place of the machine, and a private Stellar network for the parts the real hub must refuse.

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
| A whole round on encrypted accounts | Opened, matched, signed twice, paid out |
| What registering stores | 7,836 bytes the first time. The second registration cost half as much |
| A machine nobody allowed; someone else's key with our quote; an expired certificate | Refused: `MeasurementNotAllowed`, `ReportDataMismatch`, `PckCertificateExpired` |
| The machine restarts in the middle of a round | New keys. The old round can't be settled; after its time both traders get their full deposit back |

`check` ran on the project's own computer the same day: it found everything except the account and the image.

**The image.** On 23 December two of GitHub's machines built it, each on its own, and got the same digest ([the run](https://github.com/nickthelegend/lathra/actions/runs/51260461027)). It is stored where Phala fetches it, and anybody can pull it without an account:

```text
ghcr.io/nickthelegend/lathra-sequencer@sha256:5850107635615465aaf823869470713747c9abb38ea80e70bda77cdf3b71b82d
```

Since the rehearsal it takes its list of certificate authorities from the pinned build image instead of Debian's newest package, and every file in it has a fixed date. The program's source is the same.

## What the real machine added

On 23 December 2026 we ran steps 3 to 8 on a real `tdx.small`. [Its proof](proof/2026-12-23/README.md) is kept, and `pnpm proof` checks it without the machine.

- The image in its present form runs on a real machine, and a real quote names *our* compose file.
- The hub on testnet accepted the quote of our own machine and paid two rounds on its signature: one from step 7, and one between two browsers.
- Phala adds a script nobody had told us about. `attest` stopped to show it, and we read it before going on.
- `register` really cost 0.9 test XLM, and one match took 266 seconds, the other about 290.
- The page as it was took a match for a broken connection and could not say what it waits for. It can now.
- `delete` said that the machine was still there, because Phala needs half a minute. It waits for that now.

**Not shown yet:**

- whether the measurement stays the same after a stop and a start;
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
