/** The code samples of /build, read out of docs/BUILD.md, which a script follows from an empty folder (pnpm test:guide). One text, so the page can't drift from it. */
import guide from "../../../../docs/BUILD.md?raw";

const block = (name: string) => new RegExp("```[a-z]+ " + name.replace(/[./]/g, "\\$&") + "\\n([\\s\\S]*?)```").exec(guide)?.[1].trimEnd() ?? "";
const line = (start: string) => guide.split("\n").find((l) => l.startsWith(start)) ?? "";

export const RULES = block("src/lib.rs");
export const RULES_INSTALL = line("cargo add ");
export const PAGE_INSTALL = line("npm install ");
/** In one line, for a folder that has no SDK yet: a bare `npx lathra` would ask npm's registry for whatever has that name there. */
export const DEPLOY = `npx -p ${PAGE_INSTALL.split(" ").at(-1)} lathra deploy app.wasm`;
