import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTdxQuote } from "../../src/index.js";

const read = (f: string) => new Uint8Array(readFileSync(new URL(`../../../../fixtures/dcap/${f}`, import.meta.url)));

describe("TDX quote reader (real dcap-qvl samples)", () => {
  it("reads a v4 quote", () => {
    const q = parseTdxQuote(read("tdx_quote"));
    expect(q.version).toBe(4);
    expect(q.mrtd.startsWith("91eb2b44d141d4ec")).toBe(true);
    expect(q.debug).toBe(false);
    // the same value the contract recorded on testnet (tx 7b5712b3…)
    expect(q.measurement).toBe("8ef444fda246f7e0d5f9a3ba0a2822ae0be7dbec5e321277d03b73b198fa2545");
    expect(q.quoteHash).toBe("c42f9164325024bca2757bc8819b11879a0a369132ea4e2b7c85df4805ea72db");
  });

  it("reads v5 quotes (TDX 1.5 and 1.5ex bodies)", () => {
    expect(parseTdxQuote(read("tdx_quote_outdated")).version).toBe(5);
    const ex = parseTdxQuote(read("tdx_quote_td15ex"));
    expect(ex.rtmr3.startsWith("556d4986")).toBe(true);
  });

  it("refuses things that are not TDX quotes", () => {
    const q = read("tdx_quote");
    const sgx = q.slice();
    sgx[4] = 0;
    expect(() => parseTdxQuote(sgx)).toThrow(/not a TDX quote/);
    const v3 = q.slice();
    v3[0] = 3;
    expect(() => parseTdxQuote(v3)).toThrow(/unsupported quote version/);
    expect(() => parseTdxQuote(q.slice(0, 100))).toThrow(/too short/);
  });
});
