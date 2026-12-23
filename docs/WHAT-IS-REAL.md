# What is real, and what is not

| Part | State |
|---|---|
| Matching, deposits, settlement and refunds on the practice venue | **Real**, on testnet with test USDC |
| Your order, hidden from the network and from everybody reading Stellar | **Real**: they see ciphertext, the price of each match and, at the end, the payouts. [What stays public](SECURITY.md#what-stays-public) |
| Your order, hidden from the other trader | **Until it is matched, and it rests on the operator.** In a round of two, a match tells the other side what you did. Peek asks for your signature and shows you your own orders and the bot's, never another person's. The sequencer has them all, so nothing proves this to you |
| Your order, hidden from the operator | **Not on the practice venue**: the sequencer opens each order to match it. Only the attested venue hides orders from its operator |
| The attested venue | **Ran on December 23, not running now.** See [what it did](PROOF.md#the-secure-machine-december-23) |
| The TDX quote check | **Real**, run on Intel's sample quote and on [our own machine's](proof/2026-12-23/README.md) |
| Accounts as encrypted numbers (FHE) | **Used on December 23, nowhere today.** Only the attested build has it. One match took 266 to 290 seconds on one core. The practice venue keeps plain numbers |
| Your opponent when you play alone | **A bot**, labelled in the app. It deposits real test USDC and can lose |
| Session numbers | Random 64-bit ids since v3. Older contracts counted 1, 2, 3 |
| Audit | None |

What the operator can see in each venue, line by line: [Security](SECURITY.md#what-can-the-operator-see).

## Who checks what

| Rail | What it does | Checked by |
|---|---|---|
| **Practice venue (what you run today)** | A sequencer on your computer opens the sealed orders, matches them and signs the result with an ed25519 and an ML-DSA-65 key. | **The Soroban contract**: both signatures, the deadline, the oracle price, and that the payouts are the pot. Nobody checks what the sequencer reads. |
| **TEE sessions (ran on December 23, not running now)** | An Intel TDX sequencer holds orders and positions. Its quote binds an ed25519 key, an ML-DSA-65 key and an X25519 order key. | **The Soroban contract**: quote signature, QE report, PCK chain to the pinned Intel root, QE identity, debug bit, measurement allowlist, key binding. TCB, CRLs and the event log are checked off chain by `lathra-verifier` (dcap-qvl). |
| **Beacon randomness** | drand quicknet rounds order fills inside each batch and are signed into the settlement. This is beacon randomness, **not a VRF**. | **The beacon contract**: BLS12-381 pairing plus a G1 subgroup check. |
| **FHE rail (experimental, ran on December 23, not running now)** | In the attested build, positions and margin are tfhe-rs `FheInt64` ciphertexts inside the enclave. Orders are not: the enclave opens them to match them. | Nobody on chain. Trust equals the TEE's; see [SECURITY.md](SECURITY.md). |

The market is XLM-PERP: test USDC margin, up to 10x, long or short, market or limit, funding toward the Reflector mark, liquidations against it, and every batch cleared at one price.

## Fees on testnet can jump

On Dec 22, 2026 Stellar's testnet held more data than its settings aim for, and opening a round went from about 1 XLM in the morning to 239 XLM in the afternoon. At 18:40 UTC the network raised that limit from 7 to 9 GB, and a first round cost 1.4 XLM again. It can come back when testnet passes 9 GB. The Trade page shows the live fee before you start. A big fee goes inside a fee bump, and if the wallet runs short the app gets more free test XLM by itself. Our contracts and past rounds are paid until June 20, 2027. Numbers: [TESTING.md](../TESTING.md#storage-rent-on-testnet-dec-22-2026).
