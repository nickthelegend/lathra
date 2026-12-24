/** What stands around the machine in the rehearsal: the public server, somebody in the middle, and players at the page. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { connect as dial } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";
import { REHEARSAL, ROOT, WORK, containers, end, run, sh, until } from "./tools.js";

/** The texts in one direction of a WebSocket, out of its bytes. */
function texts(tell: (text: string) => void, head: boolean) {
  let b: Buffer = Buffer.alloc(0);
  return (d: Buffer) => {
    b = Buffer.concat([b, d]);
    if (head) {
      const end = b.indexOf("\r\n\r\n");
      if (end < 0) return;
      [b, head] = [b.subarray(end + 4), false];
    }
    while (b.length >= 2) {
      const [kind, masked, short] = [b[0] & 15, b[1] >> 7, b[1] & 127];
      const wide = short === 126 ? 2 : short === 127 ? 8 : 0, at = 2 + wide + 4 * masked;
      if (b.length < at) return;
      const n = wide === 2 ? b.readUInt16BE(2) : wide ? Number(b.readBigUInt64BE(2)) : short;
      if (b.length < at + n) return;
      const mask = b.subarray(at - 4, at), data = Buffer.from(b.subarray(at, at + n)).map((x, i) => (masked ? x ^ mask[i % 4] : x));
      b = b.subarray(at + n);
      if (kind === 1) tell(Buffer.from(data).toString());
    }
  };
}

/**
 * Another address of the machine, https like the one Phala gives it, held by somebody who writes down what passes and can change its
 * answers: where our gate stands, and Phala's. Its certificate is made for this run (phala.yml), and Node is told to trust it.
 */
export class Middle {
  /** every request and answer, and every text on a line, both ways */
  passed: { from: "player" | "machine"; line: boolean; text: string }[] = [];
  lie: ((answer: string) => string) | null = null;
  readonly url: string;
  private readonly server;
  constructor(port: number, private readonly to: number) {
    this.url = `https://localhost:${port}`;
    const cert = process.env.NODE_EXTRA_CA_CERTS;
    if (!cert) throw new Error("Setup required: NODE_EXTRA_CA_CERTS, a certificate for localhost, with its key beside it (.key)");
    this.server = createServer({ cert: readFileSync(cert), key: readFileSync(cert.replace(/crt$/, "key")) }, (q, a) => {
      let asked = "";
      q.on("data", (d) => (asked += d)).on("end", () => this.passed.push({ from: "player", line: false, text: `${q.method} ${q.url} ${asked}` }));
      const up = request({ port: to, path: q.url, method: q.method, headers: q.headers }, (r) => {
        let text = "";
        r.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => {
          this.passed.push({ from: "machine", line: false, text });
          a.writeHead(r.statusCode!, { "content-type": r.headers["content-type"] ?? "application/json" }).end(this.lie ? this.lie(text) : text);
        });
      });
      up.on("error", () => a.destroy());
      q.pipe(up);
    });
    this.server.on("upgrade", (q, player, head) => {
      const up = dial(this.to, "localhost", () => {
        up.write(`GET ${q.url} HTTP/1.1\r\n${q.rawHeaders.reduce((t, h, i) => t + h + (i % 2 ? "\r\n" : ": "), "")}\r\n`);
        up.write(head);
        player.pipe(up).pipe(player);
      });
      const note = (from: "player" | "machine") => texts((text) => this.passed.push({ from, line: true, text }), from === "machine");
      const [out, back] = [note("player"), note("machine")];
      out(head);
      player.on("data", out);
      up.on("data", back);
      for (const [x, y] of [[up, player], [player, up]]) x.on("error", () => y.destroy()).on("close", () => y.destroy());
    });
    this.server.listen(port);
  }
  close() {
    this.server.close();
    this.server.closeAllConnections();
  }
}

const programs: ChildProcess[] = [];
const words: { said: string }[] = [];
/** What the programs beside this one said last. */
export const lastWords = () => words.map((w) => w.said.slice(-3000));
/** A program that runs beside this one until the end, and what it said. */
function beside(cmd: string, args: string[], env: Record<string, string>, cwd = ROOT) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const it = { pid: p.pid!, said: "" };
  for (const out of [p.stdout!, p.stderr!]) out.on("data", (d) => (it.said += d));
  programs.push(p);
  words.push(it);
  return it;
}

/** scripts/online.ts, as deploy/practice runs it on the public server, with the practice program that GitHub built. */
export function publicServer(machine: string, page: string) {
  run("docker", ["create", "--name", "look", REHEARSAL]);
  containers.add("look");
  run("docker", ["cp", "look:/usr/local/bin/lathra-practice", `${WORK}/lathra-practice`]);
  end("look");
  // one file, as deploy/practice/Dockerfile makes it
  run("node_modules/.bin/esbuild", ["scripts/online.ts", "--bundle", "--platform=node", "--format=esm", "--target=node22", `--outfile=${WORK}/online.mjs`,
    '--banner:js=import { createRequire } from "node:module"; const require = createRequire(import.meta.url);']);
  const it = beside(process.execPath, [`${WORK}/online.mjs`], {
    PORT: "8780", LATHRA_SEQUENCER_BIN: `${WORK}/lathra-practice`, LATHRA_ORIGIN: page, LATHRA_MACHINE: machine, LATHRA_NET: `${WORK}/network.json`, LATHRA_APPS_DIR: `${WORK}/apps`, NODE_OPTIONS: "--max-old-space-size=140",
  });
  return {
    url: "http://localhost:8780",
    get said() { return it.said; },
    megabytes: () => ["VmHWM", "VmRSS"].map((what) => (Number(new RegExp(`${what}:\\s+(\\d+)`).exec(readFileSync(`/proc/${it.pid}/status`, "utf8"))![1]) * 1024) / 1e6),
  };
}

const pages: Page[] = [];
/** Lathra's page, built for the private network, in Chrome. */
export class Players {
  private constructor(private readonly browser: Browser, readonly base: string) {}
  static async open(server: string, base: string): Promise<Players> {
    const built = sh("node_modules/.bin/vite", ["build"], { VITE_SEQUENCER_URL: server, VITE_NET: readFileSync(`${WORK}/network.json`, "utf8") }, `${ROOT}apps/web`);
    if (built.code !== 0) throw new Error(`the page did not build: ${built.all.slice(-1500)}`);
    beside("node_modules/.bin/vite", ["preview", "--host", "localhost", "--strictPort", "--port", new URL(base).port], {}, `${ROOT}apps/web`);
    await until("page", async () => (await fetch(base)).ok, 30);
    mkdirSync(`${WORK}/shots`, { recursive: true });
    return new Players(await chromium.launch({ channel: "chrome" }), base);
  }
  async at(path: string, wide: boolean): Promise<Page> {
    const c = await this.browser.newContext(wide ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await c.newPage();
    pages.push(p);
    p.setDefaultTimeout(120_000);
    await p.goto(this.base + path);
    return p;
  }
  close() {
    return this.browser.close();
  }
}
/** The words on the page, and a picture of it. */
export async function look(p: Page, name: string): Promise<string> {
  await p.waitForTimeout(1200); // what moves has arrived
  await p.screenshot({ path: `${WORK}/shots/${name}.png` });
  return p.evaluate<string>(`document.querySelector("main").innerText.replace(/\\s+/g, " ").trim()`);
}

/** What every open page shows when something went wrong. */
export const lastLooks = () => Promise.all(pages.map((p, i) => look(p, `failed-${i}`).then((words) => `${p.url()}: ${words}`, () => "")));
export const stopBeside = () => programs.forEach((p) => p.kill());
