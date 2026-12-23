import type { Attestation } from "@lathra/sdk";
import { utc } from "../lib/format";
import { Sheet, type SheetRow } from "./Sheet";

/** Every field the contract returned for a quote, and what it does not check. */
export function AttestationSheet({ att, error, simulated, whose, hex, extra = [], close }: { att: Attestation | null; error?: string; simulated?: boolean; /** whose machine the quote is from */ whose?: string; hex?: string; extra?: SheetRow[]; close: () => void }) {
  const rows: SheetRow[] = att ? [
    ["Code measurement", att.measurement],
    ["Firmware · MRTD", att.mrtd],
    ["Config · RTMR0", att.rtmr0],
    ["Kernel · RTMR1", att.rtmr1],
    ["Boot · RTMR2", att.rtmr2],
    ["App · RTMR3", att.rtmr3],
    ["Report data", att.reportData],
    ["Quote hash", att.quoteHash],
    null,
    ["Debug", att.debug ? "Yes" : "No"],
    ["Platform · FMSPC", att.fmspc],
    ["TD attributes", att.tdAttributes],
    ["TEE TCB SVN", att.teeTcbSvn],
    ["QE / PCE / ISV SVN", `${att.qeSvn} / ${att.pceSvn} / ${att.qeIsvsvn}`],
    ["Certificate until", utc(att.pckNotAfter)],
    ["Quote version", `TDX v${att.version}`],
    ...extra,
  ] : [["Contract said", error ?? ""]];
  return (
    <Sheet title={att ? "Quote" : "Refused"} rows={[...rows, null, ["Checked off chain", "Patch level (TCB), revocation lists, event log"], ...(simulated ? [["This check", "Simulated call, no fee, nothing recorded"] as SheetRow] : []), ...(hex ? [["Bytes", (hex.length / 2).toLocaleString("en-US")] as SheetRow] : [])]} close={close}>
      <p className="row4">
        {whose && <span className="c4">{whose}</span>}
        <a className="c4" href="/docs/architecture#the-attestation-check-what-runs-on-chain-what-runs-off-chain">What is checked</a>
      </p>
    </Sheet>
  );
}
