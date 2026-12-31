/** Who is who in a round, as far as this browser knows: itself, and the bots of our server and its secure machine. */
import { Keypair } from "@stellar/stellar-sdk";
import { ownWallet } from "./lathra";
import { everywhere } from "./place";
import { useAsync } from "./useAsync";

/** Who plays in this browser, without making anybody. `among`: the visitor's own wallet counts if it is one of these. */
export function me(among?: string[]): string | null {
  const own = ownWallet();
  if (own && (!among || among.includes(own))) return own;
  try {
    return Keypair.fromSecret(localStorage.getItem("lathra.burner")!).publicKey();
  } catch {
    return null;
  }
}
export function nameAll(players: string[], mine: string | null, bots: string[]): string[] {
  const known = players.filter((p) => bots.includes(p));
  return players.map((p, i) => (p === mine ? "You" : bots.includes(p) ? (known.length > 1 ? `Bot ${known.indexOf(p) + 1}` : "Bot") : `Trader ${String.fromCharCode(65 + i)}`));
}
/** A name for each player. Without the server the bots are traders like the others. */
export function useNames(players: string[], ours: boolean): string[] {
  const bots = useAsync(async () => {
    if (!ours) return [];
    return ((await everywhere().catch(() => null))?.places ?? []).flatMap(({ status: s }) => s.houses ?? (s.house ? [s.house] : []));
  }, [ours]).data;
  return nameAll(players, me(players), bots ?? []);
}

/**
 * A losing bid in an auction, as far as this person can work it out from the price: it is the second highest bid, so somebody among the losers bid
 * exactly that. `losers` counts the sealed losing bids, this person's too, and `mine` is their own losing bid, null when they won or only look.
 */
export function losingBid(price: string, losers: number, mine: string | null): string {
  if (losers === 1 || (losers === 2 && mine !== null && Number(mine) < Number(price))) return price;
  return `${price} or less`;
}
