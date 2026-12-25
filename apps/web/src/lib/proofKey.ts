/**
 * Who made the key of the auction's proof, and what the page says about it. The one place: circuits/scripts/final.mjs sets it when the
 * finished key goes in, and circuits/test/key.test.mjs fails when it says something else than the key itself.
 */
export const KEY_MADE: "trial" | "A" | "B" = "trial";

export const KEY_WORDS = {
  trial: { chip: "Trial key", say: null },
  /** people from outside took part in the ceremony */
  A: { chip: null, say: "People outside our team made its key with us." },
  /** nobody did */
  B: { chip: null, say: "We made the proof’s key ourselves: on that step you trust us." },
} as const;
