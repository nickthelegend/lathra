/** The server speaks to programs. The same in words for a person. */
const SAID: Record<string, string> = {
  "it is over": "This round is over.",
  "the session failed": "This round stopped.",
  "every seat is taken": "Every seat is taken.",
  "unknown session": "Our server doesn’t know this round.",
  "unknown market": "Our server doesn’t know this round.",
};
export const OFFLINE = "Not connected";
export function plain(why = ""): string {
  if (!why) return OFFLINE;
  if (/preflight queue full|too many requests|status code 429/i.test(why)) return "Stellar’s test node is busy. Try again in a minute.";
  if (/(?:https?|wss?):\/\/|failed to fetch|fetch failed|network ?error|load failed|^our server does(?:n['’]t| not) answer|^stellar did not answer|ECONN|ENOTFOUND|timed? ?out|offline|not connected/i.test(why)) return OFFLINE;
  if (/^The bots here don't know/.test(why)) return "Our server’s bots don’t know this job yet.";
  return SAID[why] ?? why.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[^.!?…]$/, "$&.");
}
