import { Link } from "react-router-dom";
import { Cup, Die } from "../components/Art";
import { Ext, Tray } from "../components/Ui";
import { NET, RUNS, readBeacon, readHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short } from "../lib/format";

const QUOTE_TX = RUNS.find((r) => r.label.startsWith("verify_quote"));
const REFUND_TX = RUNS.find((r) => /^refund #\d+: timeout passed/.test(r.label));
const REVEAL_TX = RUNS.find((r) => r.label.startsWith("beacon.reveal"));
const SUBMIT_TX = RUNS.find((r) => /beacon\.submit/.test(r.label));

function LiveStrip() {
  const live = useAsync(async () => {
    const [hub, beacon] = await Promise.all([readHub(), readBeacon()]);
    const [sessions, latest] = await Promise.all([hub.sessionCount(), beacon.latest()]);
    return { sessions, latest };
  });
  const v = (x?: string | number) => (live.loading ? "…" : live.error ? "—" : String(x));
  return (
    <div className="live" aria-live="polite">
      <div>
        <div className="n">{v(live.data?.sessions)}</div>
        <div className="k">Sessions opened on SessionHub</div>
      </div>
      <div>
        <div className="n">{v(live.data?.latest.toString())}</div>
        <div className="k">Latest drand round verified on chain</div>
      </div>
      <div>
        <div className="n">5.1%</div>
        <div className="k">of a tx budget to verify a TDX quote</div>
      </div>
    </div>
  );
}

export function Landing() {
  return (
    <main>
      <section className="hero wrap">
        <div className="cup-stage" aria-hidden="true">
          <Cup size={74} />
          <div style={{ display: "grid", justifyItems: "center", gap: 6 }}>
            <Cup size={92} lifted />
          </div>
          <Cup size={74} />
        </div>
        <h1>
          Private sessions for <em>Stellar</em>.
        </h1>
        <p className="lede">
          Players deposit once on Soroban. Their moves happen privately inside an Intel TDX enclave, and the contract
          checks the enclave's attestation itself. One signed result settles the pot.
        </p>
        <div className="ctas">
          <Link className="btn primary" to="/docs">Start building</Link>
          <Link className="btn" to="/explorer">Open explorer</Link>
        </div>
        <LiveStrip />
        {QUOTE_TX?.tx && (
          <p className="dim" style={{ fontSize: 13.5, marginTop: 14 }}>
            5.1% = 20,412,952 of 400,000,000 instructions, measured on testnet in{" "}
            <a href={txUrl(NET, QUOTE_TX.tx)} target="_blank" rel="noreferrer" className="mono">{short(QUOTE_TX.tx, 8, 6)}</a>{" "}
            (Intel's sample quote, not ours).
          </p>
        )}
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <h2>Three rails, each checked where it can be checked.</h2>
            <p>MagicBlock-style private sessions, rebuilt for Soroban's host functions: P-256, BLS12-381, ed25519.</p>
          </div>
          <div className="rails">
            <Tray title="TEE sessions" count="live" className="rail">
              <p>
                <b>register_enclave</b> parses a TDX DCAP quote and verifies, on chain, the quote signature, the QE report,
                the PCK chain up to the pinned Intel SGX Root CA, the measurement allowlist and the session key bound in
                report_data.
              </p>
              <div className="facts">
                <div className="fact"><span>Quote check</span><span>20.4M instr</span></div>
                <div className="fact"><span>Off chain (dcap-qvl)</span><span>TCB · CRLs · event log</span></div>
                <div className="fact"><span>Settle needs</span><span>enclave ed25519 sig</span></div>
              </div>
            </Tray>
            <Tray title="Beacon randomness" count="live" className="rail">
              <p>
                drand quicknet rounds are checked with a BLS12-381 pairing inside the beacon contract. A commitment must
                name a future round, so nobody (including us) can pick the dice after seeing the seed.
              </p>
              <div className="facts">
                <div className="fact"><span>Scheme</span><span>BLS12-381 G1 sigs</span></div>
                <div className="fact"><span>Commit lead</span><span>≥ 2 rounds (6 s)</span></div>
                <div className="fact"><span>Credits</span><span>Drand-Relay · NebulaVRF</span></div>
              </div>
            </Tray>
            <Tray title="FHE rail" count="experimental" className="rail">
              <p>
                Inside the enclave, dice and chip stacks are tfhe-rs ciphertexts; challenges are resolved with real
                homomorphic counts and compares. Defence in depth for state at rest. The contract cannot check this maths.
              </p>
              <div className="facts">
                <div className="fact"><span>Count 10 dice</span><span>1.63 s (M4)</span></div>
                <div className="fact"><span>One challenge</span><span>2.41 s (M4)</span></div>
                <div className="fact"><span>Trust</span><span>same as the TEE</span></div>
              </div>
            </Tray>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <h2>One deposit. Private moves. One settle.</h2>
            <p>Only the first and last steps touch the chain. Everything between is instant and never leaves the enclave.</p>
          </div>
          <div className="flow">
            <div>
              <span className="step">01 · OPEN</span>
              <h4>Open a session</h4>
              <p>Players, stake, the enclave key, a future drand round and the hash of the enclave's secret seed.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
            <div>
              <span className="step">02 · DEPOSIT</span>
              <h4>Escrow the stake</h4>
              <p>Each player moves the stake into SessionHub through the token's SAC. Timeout starts now.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
            <div>
              <span className="step">03 · PLAY</span>
              <h4>Bid and call, privately</h4>
              <p>Dice come from the verified round and the seed. Each player sees only their own cup.</p>
              <div className="where"><span className="chip ok">in the enclave</span></div>
            </div>
            <div>
              <span className="step">04 · SETTLE</span>
              <h4>Settle, or refund</h4>
              <p>The contract pays out only on a result signed by a registered enclave. After the timeout, anyone can refund.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <h2>What runs today, and what does not yet.</h2>
            <p>Every row links to a testnet transaction you can check yourself.</p>
          </div>
          <Tray title="Status on Stellar testnet" flush className="status-list">
            <div className="table-scroll">
              <table className="t">
                <thead>
                  <tr><th>Piece</th><th>Status</th><th>Proof</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>drand rounds verified by pairing check in the beacon contract</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{SUBMIT_TX?.tx && <Ext href={txUrl(NET, SUBMIT_TX.tx)}><span className="mono">{short(SUBMIT_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>Commit to a future round, reveal from the verified signature</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{REVEAL_TX?.tx && <Ext href={txUrl(NET, REVEAL_TX.tx)}><span className="mono">{short(REVEAL_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>TDX quote verified in Soroban (Intel's sample quote from dcap-qvl, not our enclave)</td>
                    <td><span className="chip warn">sample</span></td>
                    <td>{QUOTE_TX?.tx && <Ext href={txUrl(NET, QUOTE_TX.tx)}><span className="mono">{short(QUOTE_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>Session open → deposit → refund after timeout</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{REFUND_TX?.tx && <Ext href={txUrl(NET, REFUND_TX.tx)}><span className="mono">{short(REFUND_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>Our sequencer's own enclave registered; a game settled by its signature</td>
                    <td><span className="chip bad">blocked</span></td>
                    <td className="muted" style={{ whiteSpace: "normal" }}>Needs a Phala Cloud account to run the TDX CVM</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Tray>
          <div style={{ display: "flex", gap: 10, marginTop: 28, alignItems: "center", flexWrap: "wrap" }}>
            <Die face={1} size={36} />
            <Die face={4} size={36} />
            <Die face={6} size={36} />
            <span className="muted" style={{ marginLeft: 8 }}>
              The showcase is heads-up Liar's Dice: <Link to="/play" style={{ color: "#ff9a7a" }}>see how it plays</Link>.
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
