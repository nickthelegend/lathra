/** What stands around the machine in the rehearsal: the public server, somebody in the middle, and players at the page. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect as dial } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";
import { REHEARSAL, ROOT, WORK, containers, end, run, sh, until } from "./tools.js";

/** Another address of the machine, held by somebody who writes down what passes and can change its answers. */
export class Middle {
  /** everything the machine sent, headers of lines included */
  heard = "";
  lie: ((answer: string) => string) | null = null;
  readonly url: string;
  private readonly server;
  constructor(port: number, private readonly to: number) {
    this.url = `http://localhost:${port}`;
    this.server = createServer((q, a) => {
      const up = request({ port: to, path: q.url, method: q.method, headers: q.headers }, (r) => {
        let text = "";
        r.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => {
          this.heard += text;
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
      up.on("data", (d) => (this.heard += d.toString("latin1")));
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
/** A program that runs beside this one until the end, and what it said. */
function beside(cmd: string, args: string[], env: Record<string, string>, cwd = ROOT) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const it = { pid: p.pid!, said: "" };
  for (const out of [p.stdout!, p.stderr!]) out.on("data", (d) => (it.said += d));
  programs.push(p);
  return it;
}

/** scripts/online.ts, as deploy/practice runs it on the public server, with the practice program that GitHub built. */
export function publicServer(machine: string, page: string) {
  run("docker", ["create", "--name", "look", REHEARSAL]);
  containers.add("look");
  run("docker", ["cp", "look:/usr/local/bin/lathra-practice", `${WORK}/lathra-practice`]);
  end("look");
  const it = beside(process.execPath, ["--import", "tsx", "scripts/online.ts"], {
    PORT: "8780", LATHRA_SEQUENCER_BIN: `${WORK}/lathra-practice`, LATHRA_ORIGIN: page, LATHRA_MACHINE: machine, LATHRA_NET: `${WORK}/network.json`, NODE_OPTIONS: "--max-old-space-size=140",
  });
  return {
    url: "http://localhost:8780",
    get said() { return it.said; },
    megabytes: () => Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${it.pid}/status`, "utf8"))![1]) / 1000,
  };
}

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

export const stopBeside = () => programs.forEach((p) => p.kill());
