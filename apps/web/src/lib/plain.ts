/** The server speaks to programs. The same in words for a person. */
const SAID: Record<string, string> = {
  "it is over": "This round is over.",
  "the session failed": "This round stopped.",
  "every seat is taken": "Every seat is taken.",
  "unknown session": "Our server doesn’t know this round.",
  "unknown market": "Our server doesn’t know this round.",
};
export const plain = (why: string): string => SAID[why] ?? (/^https?:/.test(why) ? why : why.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[^.!?…]$/, "$&."));
