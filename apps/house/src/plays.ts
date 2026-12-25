/**
 * What the bots send in the apps they know. A bot is a player like any other: it is told what every player is told, and its message is
 * sealed like yours. Nothing here looks at anybody else's.
 */

/** A number from 0 up to 1 that nobody can guess. */
export const chance = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** A bot thinks for 2 to 8 seconds, so that its answer tells nothing about yours. */
export const thinkMs = (luck = chance()) => 2000 + luck * 6000;

/** Null: there is nothing for this seat to send. */
export function play(app: string, seat: number, stake: string, luck = chance()): { bid?: string; hand?: string } | null {
  if (app === "auction") {
    if (seat === 0) return null; // it sells
    // what the thing is worth to this bot: between 20% and 90% of the stake
    const bid = (Number(stake) * (0.2 + 0.7 * luck)).toFixed(2);
    return Number(bid) > 0 ? { bid } : { bid: stake };
  }
  if (app === "rps") return { hand: ["rock", "paper", "scissors"][Math.floor(luck * 3)] };
  return null;
}
