/** An agent's side: starts the server just as docs/MCP.md says, a program of its own that talks over stdio. */
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const RUN = fileURLToPath(new URL("../../../scripts/run.mjs", import.meta.url));

export interface Answer { bad: boolean; said: Record<string, any> }
export async function agent(env: Record<string, string> = {}) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [RUN, "mcp"], env: { PATH: process.env.PATH!, ...(process.env.LATHRA_SERVER && { LATHRA_SERVER: process.env.LATHRA_SERVER }), ...env }, stderr: "pipe" });
  let log = "";
  transport.stderr?.on("data", (d) => (log += d));
  const client = new Client({ name: "a test", version: "1" });
  await client.connect(transport);
  return {
    client,
    log: () => log,
    pid: transport.pid,
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { type: string; text: string }[])[0]!.text;
      let said: Record<string, any>;
      try {
        said = JSON.parse(text);
      } catch {
        said = { error: text };
      }
      return { bad: r.isError === true, said };
    },
  };
}
