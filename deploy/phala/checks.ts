/**
 * What a machine measured about itself, checked against its signed quote and the
 * compose file we sent. No network and no chain: steps.ts does those.
 */
import { createHash } from "node:crypto";
import { bytesToHex } from "@noble/hashes/utils.js";

export interface BootEvent {
  imr: number;
  event_type: number;
  digest: string;
  event: string;
  event_payload: string;
  version?: number | string;
}

/** The type dstack gives its own events; only those have a digest made from name and payload. */
const DSTACK_EVENT = 0x08000001;
const sha384 = (...parts: (string | Uint8Array)[]) => parts.reduce((h, p) => h.update(p), createHash("sha384")).digest();
export const sha256Hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** dstack's two digest formats (dstack v0.6.8, dstack/cc-eventlog): the older binary one and the JSON one. */
function digests(e: BootEvent): string[] {
  const type = Buffer.alloc(4);
  type.writeUInt32LE(e.event_type);
  return [
    sha384(type, ":", e.event, ":", Buffer.from(e.event_payload, "hex")),
    sha384(JSON.stringify({ name: e.event, payload: e.event_payload, type: e.event_type })),
  ].map((d) => d.toString("hex"));
}

/**
 * The machine's boot events, if they are the ones the quote signs: every event's
 * digest is made from the name and payload shown, and together they give the
 * quote's RTMR3. Throws when either is not so.
 */
export function bootEvents(eventLog: string, rtmr3: string): Map<string, string> {
  const events = (JSON.parse(eventLog) as BootEvent[]).filter((e) => e.imr === 3);
  let value: Uint8Array = new Uint8Array(48);
  const out = new Map<string, string>();
  for (const e of events) {
    if (e.event_type !== DSTACK_EVENT) throw new Error(`the event log has an unknown kind of event in RTMR3 (type ${e.event_type})`);
    // dstack's older format can be split in more than one way if the name holds its separator
    if (e.event.includes(":")) throw new Error(`the event name "${e.event}" holds a ":", so its digest does not say where the payload starts`);
    if (!digests(e).includes(e.digest.toLowerCase())) throw new Error(`the event "${e.event}" shows a value its digest was not made from`);
    if (out.has(e.event)) throw new Error(`the event "${e.event}" is logged twice`);
    value = sha384(value, Buffer.from(e.digest, "hex"));
    out.set(e.event, e.event_payload);
  }
  if (bytesToHex(value) !== rtmr3) throw new Error("the event log does not add up to the quote's RTMR3");
  return out;
}

/** What dstack was told to run. */
export interface AppSettings {
  compose: string;
  /** anything that can change what runs without changing the compose file: scripts before the start, values sent in later */
  extras: Record<string, unknown>;
}

/** Reads the app's settings, if the machine measured exactly this text at boot. */
export function measuredApp(appCompose: string, events: Map<string, string>): AppSettings {
  const measured = events.get("compose-hash");
  if (!measured) throw new Error("the machine logged no compose-hash");
  if (sha256Hex(appCompose) !== measured) throw new Error(`the machine measured compose-hash ${measured}, which is not this app's`);
  const app = JSON.parse(appCompose) as Record<string, unknown>;
  if (typeof app.docker_compose_file !== "string") throw new Error("the app's settings hold no compose file");
  const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim() !== "" : Boolean(v));
  const extras = Object.fromEntries(Object.entries(app).filter(([k, v]) => (k.includes("script") || k === "allowed_envs") && filled(v)));
  return { compose: app.docker_compose_file, extras };
}

/**
 * What registering costs, before there is a machine to register: rent is paid per byte, and the
 * first register_enclave on a hub stores this many times the bytes of an allow_measurement with
 * this label. The rehearsal measures both (rehearsal/run.ts) and fails if this is no longer true.
 */
export const REGISTERING = { times: 31, allowing: "Phala lathra-sequencer src-12345678" };

const PINNED = /^[a-z0-9.:/_-]+@sha256:[0-9a-f]{64}$/;

/** docker-compose.yml with the image written into it. The machine measures this file, so it has to name the exact image. */
export function renderCompose(template: string, image: string): string {
  if (!PINNED.test(image)) throw new Error(`"${image}" does not name one exact image (…@sha256:<64 hex digits>)`);
  const out = template.replace(/^(\s*image:).*$/gm, `$1 ${image}`);
  if (out.split(image).length !== 2) throw new Error("docker-compose.yml must have exactly one image line");
  return out;
}
