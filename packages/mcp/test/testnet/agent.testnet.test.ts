/** An agent's day, for real: a number, a check of it, an auction and a tender on testnet, through the public server or LATHRA_SERVER. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { record } from "../../../sdk/test/testnet/helpers.js";
import { agent, type Answer } from "../agent.js";

let a: Awaited<ReturnType<typeof agent>>;
beforeAll(async () => void (a = await agent()), 60_000);
afterAll(() => a.close());

const note = (what: string, tx: string, result: unknown) => record(`an agent over MCP: ${what}`, tx.split("/").pop()!, result);
/** Asks again as the answers say, until there is something to pay. */
async function follow(first: Answer): Promise<Record<string, any>> {
  let { bad, said } = first;
  for (let i = 0; i < 8 && !bad && !said.payouts; i++) ({ bad, said } = await a.call("sealed_round", { id: said.id }));
  expect(bad, JSON.stringify(said)).toBe(false);
  const end = await a.call("settle_sealed_round", { id: said.id });
  expect(end.bad, JSON.stringify(end.said)).toBe(false);
  return end.said.paid_out ? end.said : (await a.call("settle_sealed_round", { id: said.id })).said;
}

it("draws a number that anybody can check, and a lie about it fails", async () => {
  let r = await a.call("random_number", { min: 1, max: 6 });
  if (r.said.status) r = await a.call("random_number", { min: 1, max: 6 });
  expect(r.bad, JSON.stringify(r.said)).toBe(false);
  expect(r.said.number).toBeGreaterThanOrEqual(1);
  expect(r.said.number).toBeLessThanOrEqual(6);
  const c = await a.call("check_random_number", { id: r.said.id, min: 1, max: 6 });
  expect(c.said.number).toBe(r.said.number);
  expect((await a.call("check_random_number", { id: "0".repeat(64), min: 1, max: 6 })).bad).toBe(true);
  note("draws a random number", r.said.transactions.finish ?? r.said.transactions.draw, c.said.number);
});

it("bids in a sealed auction, which a proof settles", async () => {
  const r = await a.call("place_sealed_bid", { amount: "7.5" });
  expect(r.said.private).toContain("could read the amounts");
  const end = await follow(r);
  expect(end.settled_by).toContain("zero-knowledge proof");
  expect(end.paid_out).toMatch(/\/tx\/[0-9a-f]{64}$/);
  note(`auction ${end.id}, paid on a proof`, end.paid_out, end.payouts);
});

it("gives a job in a sealed tender, where the lowest offer wins", async () => {
  const end = await follow(await a.call("open_sealed_round", { kind: "tender", what: "200 chairs for a school", others: "test", seats: 3 }));
  expect(end.winner.seat).toBeGreaterThan(0);
  expect(end.settled_by).toContain("the server's signature");
  const price = Number(end.winner.price.split(" ")[0]);
  expect(end.payouts.map(Number)[0]).toBeCloseTo(20 - price, 7);
  expect(end.payouts.map(Number)[end.winner.seat]).toBeCloseTo(20 + price, 7);
  note(`tender ${end.id}, the lowest offer is paid`, end.paid_out, end.payouts);
});

it("lets another agent into its round by the id alone, and shows it no key and no other offer", async () => {
  const b = await agent();
  try {
    const opened = await a.call("open_sealed_round", { kind: "auction", what: "A lamp", seats: 1, reserve: "2", stake: "10" });
    expect(opened.said.status).toBe("waiting for the other seats");
    const { id } = opened.said;
    expect((await b.call("place_sealed_bid", { id, amount: "11" })).said.error).toContain("more than the stake");
    const joined = await b.call("place_sealed_bid", { id, amount: "9" });
    expect(joined.bad, JSON.stringify(joined.said)).toBe(false);
    expect(joined.said).toMatchObject({ your_seat: 1, what_as_its_opener_wrote_it: "A lamp" });
    const end = await follow(await a.call("sealed_round", { id }));
    // one bid: it pays the reserve, and the seller never learns the 9
    expect(end.winner).toMatchObject({ seat: 1, price: "2 test XLM" });
    expect(JSON.stringify(end)).not.toMatch(/"9"|\b9 test/);
    note(`auction ${id}, opened by one agent and won by another`, end.paid_out, end.payouts);
  } finally {
    await b.close();
  }
});

it("says what isn't private", async () => {
  const { said } = await a.call("what_is_private");
  expect(said.attested).toBe(false);
  expect(said.not_hidden.join(" ")).toContain("could read the amounts");
});
