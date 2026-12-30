/**
 * What the bots send in the apps they know. A bot is a player like any other: it is told what every player is told, and its message is
 * sealed like yours. Nothing here looks at anybody else's.
 */

/** sha256 of examples/tender as `pnpm example` compiles it: the end of its address on every server. */
export const TENDER = "629d198d49e0c6c13860ca73a98d6c25b48f55e5c08eb46d7b40ae4406e3ce0d";
/** Which app is it? One that was handed in is known by its code, so nobody's app of the same name can take a bot's stake. */
const rules = (app: string) => (app.endsWith(`@${TENDER}`) ? "our tender" : app);
/** Do the bots know how to play it? */
export const plays = (app: string) => ["auction", "rps", "our tender"].includes(rules(app));

/** A number from 0 up to 1 that nobody can guess. */
export const chance = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** A bot thinks for 2 to 8 seconds, so that its answer tells nothing about yours. */
export const thinkMs = (luck = chance()) => 2000 + luck * 6000;

/**
 * How long a bot lets somebody else pay the result out, in seconds. The page of the agents' demo shows a tender's result before it is paid,
 * and Stellar holds the stakes for two minutes.
 */
export const patience = (app: string) => (rules(app) === "our tender" ? 90 : 45);

/** Null: there is nothing for this seat to send. */
export function play(app: string, seat: number, stake: string, luck = chance()): { bid?: string; hand?: string; price?: string } | null {
  if (["auction", "our tender"].includes(rules(app))) {
    if (seat === 0) return null; // it sells, or has the job to give
    // what the thing is worth to this bot, or what it wants for the work: between 20% and 90% of the stake
    const some = (Number(stake) * (0.2 + 0.7 * luck)).toFixed(2);
    const amount = Number(some) > 0 ? some : stake;
    return app === "auction" ? { bid: amount } : { price: amount };
  }
  if (app === "rps") return { hand: ["rock", "paper", "scissors"][Math.floor(luck * 3)] };
  return null;
}
