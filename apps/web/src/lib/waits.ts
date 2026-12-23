/** How long the page waits for a silent venue. */
import type { SequencerStatus } from "@lathra/sdk";

/** A server that does not answer for this long is not coming back for this round. */
const GIVE_UP_MS = 90_000;
/** On encrypted accounts one match takes minutes (266 and about 290 s on one core of a secure machine), and the venue may answer nothing meanwhile. */
const MATCH_MS = 540_000;

/** `quietMs`: a line that says nothing for longer is dead. `giveUpMs`: the round is lost. `slow`: a match takes minutes. */
export function waits(status: Pick<SequencerStatus, "accounts" | "market"> | null) {
  // every venue names its scheme: the practice one says "none: accounts are plain numbers in this process"
  const slow = !!status?.accounts?.scheme.startsWith("TFHE");
  const match = slow ? MATCH_MS : 0;
  return { slow, quietMs: (status?.market.batchSecs ?? 0) * 1000 + 15_000 + match, giveUpMs: GIVE_UP_MS + match };
}
