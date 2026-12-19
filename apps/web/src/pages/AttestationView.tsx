import type { Attestation, TdxQuoteInfo } from "@lathra/sdk";
import { utc } from "../lib/format";

const ROWS: [keyof Attestation, string, string][] = [
  ["quoteHash", "Quote hash", "sha256 of the whole quote"],
  ["measurement", "Measurement", "sha256(MRTD ‖ RTMR0–3), the allowlist key"],
  ["mrtd", "MRTD", "initial TD memory: firmware + image"],
  ["rtmr0", "RTMR0", "virtual firmware config"],
  ["rtmr1", "RTMR1", "OS kernel / boot loader"],
  ["rtmr2", "RTMR2", "kernel command line + initrd"],
  ["rtmr3", "RTMR3", "dstack: app id, compose hash"],
  ["reportData", "Report data", "first 32 bytes bind the enclave's session key"],
  ["teeTcbSvn", "TEE TCB SVN", "TDX module security version"],
  ["tdAttributes", "TD attributes", "bit 0 = debug"],
  ["fmspc", "FMSPC", "platform family, from the PCK certificate"],
];

export function AttestationView({ att, info, sample, hideVerified }: { att: Attestation; info?: TdxQuoteInfo; sample?: boolean; hideVerified?: boolean }) {
  return (
    <div className="stack">
      {!hideVerified && <div className="banner ok">
        <div className="ico">✓</div>
        <div>
          <h4>VERIFIED BY THE SESSIONHUB CONTRACT</h4>
          <p>
            Quote signature, QE report, PCK chain to the pinned Intel SGX Root CA and QE identity all passed inside Soroban.
            {sample ? " This is Intel's sample quote, not Lathra's enclave." : ""}
          </p>
        </div>
      </div>}
      <div className="banner warn">
        <div className="ico">!</div>
        <div>
          <h4>NOT CHECKED ON CHAIN</h4>
          <p>
            TCB status (is the platform patched?), CRLs and the dstack event log are checked off chain with
            <code style={{ margin: "0 4px" }}>lathra-verifier</code>(dcap-qvl). With today's Intel collateral this sample's TCB is OutOfDate.
          </p>
        </div>
      </div>
      <dl className="kv attest-kv">
        {ROWS.map(([k, label, hint]) => (
          <div className="kv-row" key={k}>
            <dt><b>{label}</b><span>{hint}</span></dt>
            <dd>{String(att[k])}</dd>
          </div>
        ))}
        <div className="kv-row"><dt><b>Debug</b><span>debug TDs are refused at registration</span></dt><dd>{att.debug ? "yes" : "no"}</dd></div>
        <div className="kv-row"><dt><b>QE / PCE SVN</b><span>from the quote header</span></dt><dd>{att.qeSvn} / {att.pceSvn} · QE ISVSVN {att.qeIsvsvn}</dd></div>
        <div className="kv-row"><dt><b>PCK cert valid until</b><span>checked against ledger time</span></dt><dd>{utc(att.pckNotAfter)}</dd></div>
        {info && <div className="kv-row"><dt><b>Quote version</b><span>parsed in your browser</span></dt><dd>TDX v{info.version}</dd></div>}
      </dl>
    </div>
  );
}
