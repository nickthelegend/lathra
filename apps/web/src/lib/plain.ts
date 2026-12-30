/** The server speaks to programs. The same in words for a person. */
const SAID: Record<string, string> = {
  "it is over": "This round is over.",
  "the session failed": "This round stopped.",
  "every seat is taken": "Every seat is taken.",
  "unknown session": "Our server doesn’t know this round.",
  "unknown market": "Our server doesn’t know this round.",
};
export const plain = (why: string): string => /^The bots here don't know/.test(why) ? "Our server’s bots don’t know this job yet." : /preflight queue full|too many requests|status code 429/i.test(why) ? "Stellar’s test node is busy. Try again in a minute." : SAID[why] ?? (/^https?:/.test(why) ? why : why.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[^.!?…]$/, "$&."));
