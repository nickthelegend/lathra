/** What the columns of /fhe show is made of what the worker heard, call by call, also when two calls run at once. */
import { expect, it } from "vitest";
import { EXAMPLES } from "../src/lib/fhe/examples";
import { REST, hear, planned, said } from "../src/lib/fhe/run";
import type { Heard } from "../src/lib/fhe/run.worker";

const play = (code: string, heard: Heard[]) => heard.reduce((r, m) => hear(r, m, code.split("\n"), 1000 + m.at), REST);
const bytes = (piece: string, n = 10) => ({ sha256: "00", bytes: n, piece });

it("knows the places of each example before it runs", () => {
  const names = (id: string) => planned(EXAMPLES.find((e) => e.id === id)!.code).map((r) => [r.name, r.typed ?? r.how]);
  expect(names("add")).toEqual([["salary", "4200"], ["bonus", "900"], ["total", "salary + bonus"]]);
  expect(names("compare")).toEqual([["first", "1250000"], ["second", "900000"], ["larger", "first > second"]]);
  expect(names("afford")).toEqual([["balance", "5000"], ["price", "1450"], ["cost", "price × 3"], ["left", "balance − cost"], ["enough", "left ≥ 600"]]);
  expect(planned("// const a = await fhe.encrypt(1);")).toEqual([]);
});

it("puts every step in the row of its own number", () => {
  const code = "const [a, b] = await Promise.all([fhe.encrypt(7), fhe.encrypt(8)]);\nconst m = await fhe.max(a, b);\nawait fhe.decrypt(m);";
  const r = play(code, [
    { at: 0, t: "call", id: 1, line: 1, method: "encrypt", args: [7] },
    { at: 1, t: "step", call: 1, s: { at: 0, by: "you", what: "encrypt", value: "7", ms: 1, ...bytes("aa") } },
    { at: 1, t: "step", call: 1, s: { at: 0, by: "relayer", what: "carry", to: "engine", bytes: 26, piece: "ab" } },
    { at: 2, t: "call", id: 2, line: 1, method: "encrypt", args: [8] },
    { at: 3, t: "step", call: 2, s: { at: 0, by: "you", what: "encrypt", value: "8", ms: 1, ...bytes("bb") } },
    { at: 3, t: "step", call: 2, s: { at: 0, by: "relayer", what: "carry", to: "engine", bytes: 26, piece: "bc" } },
    // the second one is back first
    { at: 9, t: "step", call: null, s: { at: 0, by: "engine", what: "input", id: "two", ms: 5, ...bytes("b2") } },
    { at: 9, t: "done", id: 2, secret: "two" },
    { at: 12, t: "step", call: null, s: { at: 0, by: "engine", what: "input", id: "one", ms: 8, ...bytes("a1") } },
    { at: 12, t: "done", id: 1, secret: "one" },
    { at: 13, t: "call", id: 3, line: 2, method: "max", args: ["#one", "#two"] },
    { at: 13, t: "step", call: 3, s: { at: 0, by: "relayer", what: "carry", to: "engine", bytes: 15, piece: "cc" } },
  ] as Heard[]);
  expect(r.rows.map((x) => [x.typed, x.sealed?.piece, x.held?.piece])).toEqual([["7", "aa", "a1"], ["8", "bb", "b2"], [null, undefined, undefined]]);
  expect(r.rows[2]).toMatchObject({ name: "m", how: "max(7, 8)", since: 1013, from: "a1", carried: { bytes: 15 } });
  const end = ([
    { at: 40, t: "step", call: null, s: { at: 0, by: "engine", what: "max", id: "three", ms: 25, ...bytes("c3") } },
    { at: 40, t: "done", id: 3, secret: "three" },
    { at: 41, t: "call", id: 4, line: 3, method: "decrypt", args: ["#three"] },
    { at: 41, t: "step", call: 4, s: { at: 0, by: "you", what: "sign", message: "m" } },
    { at: 50, t: "step", call: null, s: { at: 0, by: "engine", what: "open", id: "three", bytes: 9, piece: "dd" } },
    { at: 50, t: "step", call: null, s: { at: 0, by: "relayer", what: "carry", to: "you", bytes: 9, piece: "dd" } },
    { at: 50, t: "step", call: null, s: { at: 0, by: "you", what: "decrypt", value: "8" } },
    { at: 50, t: "done", id: 4 },
    { at: 51, t: "end" },
  ] as Heard[]).reduce((x, m) => hear(x, m, code.split("\n"), 1000 + m.at), r);
  expect(end.rows.map((x) => x.opened)).toEqual([null, null, "8"]);
  expect(end.rows[2]).toMatchObject({ signed: true, since: null, held: { piece: "c3", ms: 25 }, carried: { to: "you" } });
  expect([end.is, end.marks[2], end.marks[3]?.ms]).toEqual(["done", { is: "done", from: 13, ms: 27 }, 9]);
});

it("waits for a busy engine, and goes on at the same line", () => {
  const code = "const a = await fhe.encrypt(7);";
  const sent = [
    { at: 0, t: "call", id: 1, line: 1, method: "encrypt", args: [7] },
    { at: 1, t: "step", call: 1, s: { at: 0, by: "you", what: "encrypt", value: "7", ms: 1, ...bytes("aa") } },
    { at: 1, t: "step", call: 1, s: { at: 0, by: "relayer", what: "carry", to: "engine", bytes: 26, piece: "ab" } },
  ] as Heard[];
  const r = play(code, [...sent, { at: 60, t: "wait", id: 1, freeIn: 47 }]);
  expect([r.is, r.waits, r.marks[1]?.is, r.bad]).toEqual(["on", { id: 1, until: 48_060 }, "now", null]);
  expect(r.rows).toHaveLength(1);
  expect(r.rows[0]).toMatchObject({ sealed: { piece: "aa" }, carried: null, since: null });
  const on = [...sent.slice(1), { at: 47_900, t: "step", call: null, s: { at: 0, by: "engine", what: "input", id: "one", ms: 8, ...bytes("a1") } }, { at: 47_900, t: "done", id: 1, secret: "one" }] as Heard[];
  const end = on.reduce((x, m) => hear(x, m, [code], 1000 + m.at), r);
  expect([end.waits, end.rows.length, end.rows[0]?.held?.piece, end.marks[1]?.is]).toEqual([null, 1, "a1", "done"]);
});

it("says what went wrong in plain words, at its line", () => {
  const r = play("a\nb", [{ at: 0, t: "call", id: 1, line: 2, method: "add", args: [1, 2] }, { at: 5, t: "failed", id: 1 }, { at: 5, t: "error", line: null, message: "b is not defined" }]);
  expect([r.is, r.bad?.line, r.marks[2]?.is, r.rows[0]?.since]).toEqual(["bad", 2, "bad", null]);
  expect(["b is not defined", "Can't find variable: b"].map((m) => said(m))).toEqual(["There is no “b”.", "There is no “b”."]);
  expect(said("Stopped")).toBe("Stopped.");
  expect(said("fhe.plus is not a function")).toBe("There is no function fhe.plus.");
  expect(said("That was a lot from your network: more than 20 steps in a minute. Try again in a minute.", 60)).toBe("That was a lot in one minute. Try again in a minute.");
  expect(said("busy", 11.2)).toBe("The engine is busy. Try again in 12 s.");
});
