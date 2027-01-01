/** One run of the code on /fhe as the three who take part in it saw it. Made of nothing but what the worker heard from the SDK. */
import type { Heard } from "./run.worker";

export interface Bytes { bytes: number; piece: string }
/** One number, from its first byte to its last. */
export interface Row {
  name: string;
  /** how it was calculated, in the names of the code. null: it was encrypted here */
  how: string | null;
  /** what you typed in */
  typed: string | null;
  /** encrypted in this browser */
  sealed: (Bytes & { ms: number }) | null;
  /** what the relayer carried last, and where to */
  carried: (Bytes & { to: "engine" | "you" }) | null;
  /** the ciphertext at the engine, and how long it took over it */
  held: (Bytes & { ms: number }) | null;
  /** the engine is on it, since this moment on this page's clock, and works with these bytes */
  since: number | null;
  from: string | null;
  signed: boolean;
  /** opened for you */
  opened: string | null;
}
export interface Mark { is: "now" | "done" | "bad"; from: number; ms: number }
export interface Run {
  is: "rest" | "on" | "done" | "bad";
  rows: Row[];
  /** the lines of the code that did something */
  marks: Record<number, Mark>;
  out: string[];
  bad: { line: number | null; message: string; freeIn?: number } | null;
  /** the public key, once it is here */
  key: number | null;
  /** of each call: its line, and the row it makes or opens */
  calls: Record<number, { line: number; row: number | null }>;
  /** of each ciphertext: its row */
  of: Record<string, number>;
  /** steps of the engine that came before anybody knew whose they are */
  early: Record<string, Bytes & { ms: number }>;
  /** the ciphertext that is being opened */
  opening: number | null;
  /** the engine calculates something else first, until this moment on this page's clock */
  waits: { id: number; until: number } | null;
}
export const REST: Run = { is: "rest", rows: [], marks: {}, out: [], bad: null, key: null, calls: {}, of: {}, early: {}, opening: null, waits: null };
const EMPTY: Row = { name: "", how: null, typed: null, sealed: null, carried: null, held: null, since: null, from: null, signed: false, opened: null };

const SIGN: Record<string, string> = { add: "+", sub: "−", mul: "×", gt: ">", ge: "≥", lt: "<" };
const put = (x: string | number) => (typeof x === "number" ? x.toLocaleString("en-US") : x);
const how = (method: string, a: (string | number)[]) =>
  SIGN[method] ? `${put(a[0]!)} ${SIGN[method]} ${put(a[1]!)}` : method === "select" ? `${a[0]} ? ${a[1]} : ${a[2]}` : `${method}(${a.map(put).join(", ")})`;
/** A number without a name is called by what was typed, or by how it was made. */
const called = (r: Row) => r.name || (r.typed !== null ? put(Number(r.typed)) : r.how ? `(${r.how})` : "it");
const nameOn = (code: string[], line: number) => /\b(?:const|let|var)\s+([\w$]+)\s*=/.exec(code[line - 1] ?? "")?.[1] ?? "";
const MAKES = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+[\w$]+\.(encrypt|add|sub|mul|gt|ge|lt|min|max|select)\(([^()]*)\)/;

/** What the code is going to make, before it runs: the empty places. */
export const planned = (code: string): Row[] =>
  code.split("\n").flatMap((l) => {
    const m = MAKES.exec(l.replace(/\/\/.*/, ""));
    if (!m) return [];
    const args = m[3]!.split(",").map((x) => x.trim()).map((x) => (/^-?[\d_]+$/.test(x) ? Number(x.replaceAll("_", "")) : x));
    return [{ ...EMPTY, name: m[1]!, ...(m[2] === "encrypt" ? { typed: typeof args[0] === "number" ? String(args[0]) : null } : { how: how(m[2]!, args) }) }];
  });

/** `now`: the page's clock. */
export function hear(r: Run, m: Heard, code: string[], now: number): Run {
  const edit = (i: number | null | undefined, x: Partial<Row>) => (i === null || i === undefined ? r : { ...r, rows: r.rows.map((row, k) => (k === i ? { ...row, ...x } : row)) });
  const mark = (on: Run, line: number, x: Mark): Run => ({ ...on, marks: { ...on.marks, [line]: x } });
  switch (m.t) {
    case "call": {
      const secrets = m.args.map((a) => (typeof a === "string" && a[0] === "#" ? r.of[a.slice(1)] : undefined));
      const was = r.marks[m.line];
      r = mark({ ...r, is: "on" }, m.line, { is: "now", from: was?.from ?? m.at, ms: 0 });
      if (m.method === "connect") return { ...r, calls: { ...r.calls, [m.id]: { line: m.line, row: null } } };
      if (m.method === "decrypt") return { ...r, calls: { ...r.calls, [m.id]: { line: m.line, row: secrets[0] ?? null } } };
      const args = m.args.map((a, i) => (secrets[i] === undefined ? a : called(r.rows[secrets[i]!]!)));
      const row: Row = { ...EMPTY, name: nameOn(code, m.line), ...(m.method === "encrypt" ? { typed: String(m.args[0]) } : { how: how(m.method, args), from: r.rows[secrets[0] ?? -1]?.held?.piece ?? null }) };
      return { ...r, rows: [...r.rows, row], calls: { ...r.calls, [m.id]: { line: m.line, row: r.rows.length } } };
    }
    case "wait":
      // it got as far as the relayer, which will carry it once more
      return { ...edit(r.calls[m.id]!.row, { carried: null, since: null }), waits: { id: m.id, until: now + m.freeIn * 1000 } };
    case "step": {
      const { s } = m, row = m.call === null ? null : r.calls[m.call]?.row;
      if (r.waits && r.waits.id === m.call) r = { ...r, waits: null };
      if (s.by === "you" && s.what === "encrypt") return edit(row, { sealed: s });
      if (s.by === "you" && s.what === "sign") return edit(row, { signed: true });
      if (s.by === "you") return edit(r.opening, { opened: s.value });
      if (s.by === "relayer") return s.to === "engine" ? edit(row, { carried: s, since: now }) : edit(r.opening, { carried: s });
      if (s.what === "open") return { ...r, opening: r.of[s.id] ?? null };
      return { ...r, early: { ...r.early, [s.id]: s } };
    }
    case "done": {
      const c = r.calls[m.id]!, from = r.marks[c.line]?.from ?? m.at;
      if (m.key) r = { ...r, key: m.key };
      if (m.secret && c.row !== null) r = { ...edit(c.row, { held: r.early[m.secret] ?? null, since: null }), of: { ...r.of, [m.secret]: c.row } };
      return mark(r, c.line, { is: "done", from, ms: m.at - from });
    }
    case "failed": {
      const c = r.calls[m.id]!;
      return mark(edit(c.row, { since: null }), c.line, { is: "bad", from: 0, ms: 0 });
    }
    case "log":
      return { ...r, out: [...r.out, m.text].slice(-20) };
    case "error": {
      const line = m.line ?? (Number(Object.entries(r.marks).find(([, x]) => x.is === "bad")?.[0]) || null);
      return { ...(line ? mark(r, line, { is: "bad", from: 0, ms: 0 }) : r), is: "bad", waits: null, bad: { line, message: m.message, freeIn: m.freeIn } };
    }
    case "end":
      return { ...r, is: "done" };
  }
}

/** What went wrong, for somebody who may have written the line. */
export function said(message: string, freeIn?: number): string {
  if (/a lot from your network/.test(message)) return "That was a lot in one minute. Try again in a minute.";
  if (freeIn) return `The engine is busy. Try again in ${Math.ceil(freeIn)} s.`;
  const not = /^(?:Can't find variable: ([\w$]+)|([\w$]+) is not defined)$/.exec(message);
  if (not) return `There is no “${not[1] ?? not[2]}”.`;
  if (/is not a function/.test(message)) return `There is no function ${message.replace(/ is not a function.*/, "")}.`;
  if (/unreachable|failed to fetch/i.test(message)) return "The engine doesn’t answer.";
  if (/timed? ?out|aborted/i.test(message)) return "The engine took too long.";
  return message.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[^.!?…]$/, "$&.");
}
