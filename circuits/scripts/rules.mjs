/** The auction's rules once more, in plain JavaScript: what the circuit is tested against, and how its inputs are made. */
import { poseidon5 } from "poseidon-lite";

export const DOMAIN = BigInt("0x" + Buffer.from("lathra/bid/v1").toString("hex"));
export const BIDDERS = 5;

export const commit = (session, seat, bid, blinding) => poseidon5([DOMAIN, session, BigInt(seat), bid, blinding]);

/** bids[0] is seat 1's */
export function hammer(bids, reserve) {
  const good = bids.map((bid, i) => ({ bid, seat: i + 1 })).filter((b) => b.bid > 0n && b.bid >= reserve);
  good.sort((a, b) => (a.bid === b.bid ? a.seat - b.seat : a.bid > b.bid ? -1 : 1));
  return good.length ? { winner: good[0].seat, price: good[1]?.bid ?? reserve } : { winner: 0, price: 0n };
}

/** The circuit's inputs. `claim` puts another winner or price in, to see it refused. */
export function inputs({ session, stake, reserve, bids, blindings, ...claim }) {
  const full = (list) => [...list, ...Array(BIDDERS - list.length).fill(0n)];
  return {
    session, players: BigInt(bids.length + 1), stake, reserve,
    commitment: full(bids.map((bid, i) => commit(session, i + 1, bid, blindings[i]))),
    ...(({ winner, price }) => ({ winner: BigInt(winner), price }))(hammer(bids, reserve)),
    bid: full(bids), blinding: full(blindings), ...claim,
  };
}
