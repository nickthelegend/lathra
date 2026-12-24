/** Who is who in a round, as far as this browser knows: itself, and the bots of the practice server. */
import { Keypair } from "@stellar/stellar-sdk";
import { SequencerClient } from "@lathra/sdk";
import { ownWallet } from "./lathra";
import { SEQUENCER_URL } from "./net";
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
export function useNames(players: string[], practice: boolean): string[] {
  const bots = useAsync(async () => {
    if (!practice) return [];
    const s = await new SequencerClient(SEQUENCER_URL).status().catch(() => null);
    return s?.houses ?? (s?.house ? [s.house] : []);
  }, [practice]).data;
  return nameAll(players, me(players), bots ?? []);
}
