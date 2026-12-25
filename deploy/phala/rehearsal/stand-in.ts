/** Phala, stood in for by a server here that knows one machine. The script and Phala's program are the real ones. Nothing is rented and no real key is used. */
import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { ROOT } from "./tools.js";

export const NAME = "lathra-sequencer";
export const APP = "0a".repeat(20);

export function standIn() {
  const now = {
    /** What Phala answers. */
    phala: "well" as "well" | "down" | "key refused",
    machine: null as "running" | "deleting" | null,
    /** the machine starts, but nobody is told */
    lost: false,
    /** it doesn't list its machines */
    listless: false,
    /** it lists the machine, but finds none by that id: only the list counts */
    blind: false,
    asked: [] as string[],
  };
  const home = mkdtempSync(`${tmpdir()}/stand-in-`);
  const server = createServer((q, a) => {
    let sent = "";
    q.on("data", (d) => (sent += d));
    q.on("end", () => {
      now.asked.push(`${q.method} ${q.url}`);
      const say = (status: number, body: object) => a.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      const at = q.url!.split("?")[0];
      if (at.startsWith("/v2/")) return say(200, {}); // the registry has the image
      if (at.startsWith("/app-8790.")) return say(200, { ready: true, enclaveKey: "ab".repeat(32) }); // our program is up
      if (now.phala !== "well") return say(now.phala === "down" ? 503 : 401, { detail: now.phala });
      const cvm = { id: "1", name: NAME, app_id: APP, vm_uuid: "u", status: now.machine, resource: { instance_type: "tdx.small", vcpu: 1, memory_in_mb: 2048, disk_in_gb: 20 }, gateway: { base_domain: "phala.invalid" }, endpoints: [{ app: `${url}/app-8790.`, instance: "" }] };
      if (at === "/api/v1/apps" && now.listless) return say(503, { detail: "listless" });
      if (at === "/api/v1/apps") {
        const app = { id: "a", name: NAME, app_id: APP, created_at: new Date().toISOString(), kms_type: "phala", current_cvm: cvm, cvms: [cvm], cvm_count: 1 };
        return say(200, { dstack_apps: now.machine ? [app] : [], page: 1, page_size: 50, total: now.machine ? 1 : 0, total_pages: now.machine ? 1 : 0 });
      }
      if (at === "/api/v1/status/batch") return say(200, now.machine ? { u: { vm_uuid: "u", status: now.machine, uptime: "1m", in_progress: false } } : {});
      if (at === "/api/v1/os-images") return say(200, { items: [{ name: "dstack-0.6.7", slug: "dstack-0.6.7", version: "0.6.7", os_image_hash: "cd".repeat(32), is_dev: false, requires_gpu: false }], total: 1, page: 1, page_size: 100, pages: 1 });
      if (at === "/api/v1/cvms" && q.method === "POST" && sent.includes("compose_file")) return say(200, { app_id: cvm.app_id, compose_hash: "ef".repeat(32), token: "t", instance_type: "tdx.small", node_id: 1, os_image_hash: "cd".repeat(32), app_env_encrypt_pubkey: "ab".repeat(32) });
      if (at === "/api/v1/cvms" && q.method === "POST") {
        now.machine = "running";
        return now.lost ? say(503, { detail: "the answer got lost" }) : say(200, { ...cvm, status: "running", teepod_id: 1, teepod: null, vm_uuid: "u", instance_id: "i".repeat(40), base_image: "dstack-0.6.7", vcpu: 1, memory: 2048, disk_size: 20, manifest_version: 2, user_id: "1", docker_compose_file: "", created_at: new Date().toISOString() });
      }
      // the newest version of the real one knows no machine by its name, so this one never does
      if (!at.startsWith("/api/v1/cvms/") || at.includes(NAME) || !now.machine || now.blind) return say(404, { detail: "CVM not found" });
      if (q.method === "DELETE") {
        now.machine = "deleting"; // for a while it is still listed, like the real one of December 23
        setTimeout(() => (now.machine = null), 8000);
        return a.writeHead(204).end();
      }
      say(200, cvm);
    });
  }).listen(0);
  const port = (server.address() as AddressInfo).port;
  const url = `http://localhost:${port}`;
  const env = {
    PATH: process.env.PATH!, HOME: home, PHALA_CLOUD_DIR: `${home}/phala`, LATHRA_PHALA_STATE: `${home}/state`, PHALA_DISABLE_UPDATE_CHECK: "1",
    PHALA_CLOUD_API_KEY: "no-real-key", PHALA_CLOUD_API_PREFIX: `${url}/api/v1`,
  };
  const go = (cmd: string, args: string[], more: Record<string, string> = {}) =>
    new Promise<{ code: number; all: string }>((done) => execFile(cmd, args, { cwd: ROOT, env: { ...env, ...more } }, (e, out, err) => done({ code: e ? Number(e.code) || 1 : 0, all: `${out}${err}`.trim() })));
  return { now, home, port, go, step: (words: string, more?: Record<string, string>) => go("scripts/phala.sh", words.split(" "), more) };
}
