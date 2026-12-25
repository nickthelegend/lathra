/** The lines for a random number as docs/VRF.md has them, so the page can't show others. */
import guide from "../../../../docs/VRF.md?raw";

const block = (lang: string) => new RegExp("```" + lang + "\\n([\\s\\S]*?)\\n```").exec(guide)![1]!;
export const PAGE_LINES = block("ts");
/** The calls, without the trait that names them: the page has a link to that. */
export const CONTRACT_LINES = (() => {
  const all = block("rust");
  return all.slice(all.indexOf("// when nobody can bet"));
})();
