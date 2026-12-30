/** What is and isn't private, as an agent has to pass it on. docs/SECURITY.md has the reasons. */
export const PRIVATE = {
  hidden: [
    "From the other seats, from Stellar and from everybody else: your bid or offer, before and after the end. It leaves this computer sealed.",
    "An auction tells the price, which is the second highest bid, but not whose it was. A tender tells the lowest offer and its seat. The other amounts are never told.",
  ],
  not_hidden: [
    "From whoever runs the server, when it isn't attested: they could read the amounts. Lathra's public server isn't.",
    "Who takes part, which stake each seat puts in, when, the item or job, and the payouts: all of that is public on Stellar.",
    "Random numbers are public. They are fair, not secret.",
  ],
  checked_by_stellar: [
    "A random number: the contract checks the server's proof and the signature of drand's round, which was fixed before that round existed.",
    "An auction's end: the contract pays only by a zero-knowledge proof of the winner and the price.",
  ],
  not_checked_by_stellar: ["Who was lowest in a tender: that is the server's signature, and nothing proves it."],
  wallet: "This program made a wallet for itself, on Stellar's testnet, when it started. It is in memory only, gone when the program ends, and holds test money. There is no way to give it a key, so never offer it one.",
} as const;
