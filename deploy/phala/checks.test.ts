import { readFileSync } from "node:fs";
import { hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { parseTdxQuote } from "../../packages/sdk/src/index.js";
import { bootEvents, measuredApp, renderCompose, sha256Hex, type BootEvent } from "./checks.js";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
/** A real TDX machine's answer, from dstack's repository (fixtures/dstack/README.md). */
const real = JSON.parse(read("../../fixtures/dstack/tdx-lite-getquote.json")) as { quote: string; event_log: string };
const { rtmr3 } = parseTdxQuote(hexToBytes(real.quote));
const edited = (f: (e: BootEvent[]) => void) => {
  const log = JSON.parse(real.event_log) as BootEvent[];
  f(log);
  return JSON.stringify(log);
};
const named = (log: BootEvent[], name: string) => log.find((e) => e.imr === 3 && e.event === name)!;

describe("the boot events of a real machine", () => {
  it("add up to the quote's RTMR3", () => {
    const events = bootEvents(real.event_log, rtmr3);
    expect([...events.keys()]).toEqual(expect.arrayContaining(["app-id", "compose-hash", "instance-id", "key-provider"]));
    expect(events.get("compose-hash")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("are refused when a value is changed under its digest", () => {
    const log = edited((l) => (named(l, "compose-hash").event_payload = "00".repeat(32)));
    expect(() => bootEvents(log, rtmr3)).toThrow('"compose-hash" shows a value its digest was not made from');
  });
  it("are refused when a name takes a part of the payload", () => {
    const log = edited((l) => (named(l, "compose-hash").event = "compose-hash:x"));
    expect(() => bootEvents(log, rtmr3)).toThrow('holds a ":"');
  });
  it("are refused when one is missing", () => {
    const log = edited((l) => l.splice(l.indexOf(named(l, "instance-id")), 1));
    expect(() => bootEvents(log, rtmr3)).toThrow("does not add up to the quote's RTMR3");
  });
});

describe("the compose file", () => {
  const image = `ghcr.io/nickthelegend/lathra-sequencer@sha256:${"ab".repeat(32)}`;
  const template = read("docker-compose.yml");

  it("gets the exact image written into it, once", () => {
    const out = renderCompose(template, image);
    expect(out).toContain(`    image: ${image}\n`);
    expect(out).not.toContain("set-by-scripts");
    expect(() => renderCompose(template, "ghcr.io/nickthelegend/lathra-sequencer:latest")).toThrow("does not name one exact image");
  });
  const settings = (more: object = {}) =>
    JSON.stringify({ manifest_version: 2, runner: "docker-compose", docker_compose_file: renderCompose(template, image), allowed_envs: [], ...more });
  const booted = (app: string) => new Map([["compose-hash", sha256Hex(app)]]);

  it("is the one the machine measured, or it is refused", () => {
    const app = settings();
    expect(measuredApp(app, booted(app))).toEqual({ compose: renderCompose(template, image), extras: {} });
    expect(() => measuredApp(app.replace("ab", "cd"), booted(app))).toThrow("which is not this app's");
    expect(() => measuredApp(app, new Map())).toThrow("no compose-hash");
  });
  it("is not everything: a script or a value added beside it is named", () => {
    const app = settings({ pre_launch_script: "echo hi", allowed_envs: ["LATHRA_HUB"], init_script: "" });
    expect(measuredApp(app, booted(app)).extras).toEqual({ pre_launch_script: "echo hi", allowed_envs: ["LATHRA_HUB"] });
  });
});
