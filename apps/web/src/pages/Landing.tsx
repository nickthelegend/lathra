import { Link } from "react-router-dom";
import { Art } from "../components/Art";
import { Ext, Tray } from "../components/Ui";
import { NET, RUNS, readBeacon, readHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short } from "../lib/format";

const QUOTE_TX = RUNS.find((r) => r.label.startsWith("verify_quote"));
const REFUND_TX = RUNS.find((r) => /^refund #\d+: no attested settle before the timeout; 5 USDC/.test(r.label));
const PQ_TX = RUNS.find((r) => r.label.startsWith("check_hybrid_signature"));
const MARK_TX = RUNS.find((r) => r.label.startsWith("verify_mark"));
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
      <div>
        <div className="n">ML-DSA-65</div>
        <div className="k">checked on chain next to ed25519 at every settle</div>
      </div>
    </div>
  );
}

export function Landing() {
  return (
    <main>
      <section className="hero">
        <div className="hero-media">
          <img
            src="/art/hero.webp"
            width={1536}
            height={1024}
            alt="A black-glass enclave chip with a glowing pink core: scrambled light enters one side and leaves the other as straight beams"
            fetchPriority="high"
            decoding="async"
          />
        </div>
        <div className="wrap hero-in">
          <div className="hero-copy">
            <span className="kicker">Stellar testnet · Protocol 30</span>
            <h1>
              Post-quantum private sessions for <em>Stellar</em>.
            </h1>
            <p className="lede">
              Traders deposit USDC once on Soroban. Their perps orders are sealed to an Intel TDX enclave and matched there,
              unseen. The contract itself checks the enclave's attestation, its ed25519 and ML-DSA-65 signatures, and the
              oracle price, then settles everyone in one transaction.
            </p>
            <div className="ctas">
              <Link className="btn primary" to="/trade">Trade XLM-PERP privately</Link>
              <Link className="btn" to="/docs">Start building</Link>
            </div>
          </div>
          <LiveStrip />
        {QUOTE_TX?.tx && (
          <p className="dim" style={{ fontSize: 13.5, marginTop: 14 }}>
            5.1% = 20,412,952 of 400,000,000 instructions, measured on testnet in{" "}
            <a href={txUrl(NET, QUOTE_TX.tx)} target="_blank" rel="noreferrer" className="mono">{short(QUOTE_TX.tx, 8, 6)}</a>{" "}
            (Intel's sample quote, not ours).
          </p>
        )}
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <h2>Four rails, each checked where it can be checked.</h2>
            <p>Private sessions built on Soroban's own host functions: P-256 for Intel's quote, BLS12-381 for drand, ed25519 and Protocol 30's ML-DSA for settlement.</p>
          </div>
          <div className="rails">
            <Tray title="TEE sessions" count="live" className="rail">
              <Art name="enclave-chip" alt="Pink-chrome enclave chip" />
              <p>
                <b>register_enclave</b> parses a TDX DCAP quote and verifies, on chain, the quote signature, the QE report,
                the PCK chain up to the pinned Intel SGX Root CA, the measurement allowlist, and that report_data binds
                both the ed25519 and the ML-DSA-65 key.
              </p>
              <div className="facts">
                <div className="fact"><span>Quote check</span><span>20.4M instr</span></div>
                <div className="fact"><span>ed25519 + ML-DSA-65 check</span><span>3.85M instr</span></div>
                <div className="fact"><span>Mark price</span><span>Reflector, re-read at settle</span></div>
              </div>
            </Tray>
            <Tray title="Post-quantum signatures" count="live" className="rail">
              <Art name="pq-seal" alt="Pink-chrome post-quantum seal with a lattice face" />
              <p>
                Every settlement and checkpoint carries an ed25519 <b>and</b> an ML-DSA-65 (FIPS 204) signature over the
                same digest. SessionHub verifies both with Protocol 30's <b>ml_dsa_65_verify</b>; a forger has to break both.
              </p>
              <div className="facts">
                <div className="fact"><span>Signature</span><span>3,309 bytes</span></div>
                <div className="fact"><span>On testnet</span><span>4.27M instr</span></div>
                <div className="fact"><span>Key bound in</span><span>TDX report_data</span></div>
              </div>
            </Tray>
            <Tray title="Beacon randomness" count="live" className="rail">
              <Art name="beacon-orb" alt="Chrome beacon orb with pink rings" />
              <p>
                drand quicknet rounds are checked with a BLS12-381 pairing inside the beacon contract. Each batch is
                filled in an order fixed by a verified round, so nobody (the sequencer included) picks who fills first.
              </p>
              <div className="facts">
                <div className="fact"><span>Scheme</span><span>BLS12-381 G1 sigs</span></div>
                <div className="fact"><span>Use</span><span>fair batch ordering</span></div>
                <div className="fact"><span>Credits</span><span>Drand-Relay · NebulaVRF</span></div>
              </div>
            </Tray>
            <Tray title="FHE rail" count="experimental" className="rail">
              <Art name="fhe" alt="Glass cube holding a pink lattice: encrypted state" />
              <p>
                Inside the enclave every position, cost basis and margin is a tfhe-rs FheInt64 ciphertext. Fills, funding,
                margin and liquidation checks run homomorphically; only yes/no answers are decrypted. The contract cannot
                check this maths.
              </p>
              <div className="facts">
                <div className="fact"><span>Margin check</span><span>10.1 s (M4)</span></div>
                <div className="fact"><span>2-trader batch</span><span>54.4 s (M4)</span></div>
                <div className="fact"><span>Trust</span><span>same as the TEE</span></div>
              </div>
            </Tray>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <Art name="order-ticket" alt="Sealed order ticket in pink chrome" size={72} />
            <h2>One deposit. Sealed orders. One settle.</h2>
            <p>Only the first and last steps touch the chain. Orders, fills and positions never leave the enclave in the clear.</p>
          </div>
          <div className="flow">
            <div>
              <span className="step">01 · OPEN</span>
              <h4>Open a market</h4>
              <p>Traders, USDC margin, the enclave key, a future drand round and the Reflector XLM/USD feed for the mark.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
            <div>
              <span className="step">02 · DEPOSIT</span>
              <h4>Deposit margin</h4>
              <p>Each trader moves USDC into SessionHub through its SAC. The timeout starts now.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
            <div>
              <span className="step">03 · TRADE</span>
              <h4>Sealed orders, batch clearing</h4>
              <p>Long or short up to 10x. Orders are encrypted to the enclave; batches clear at one price against the oracle.</p>
              <div className="where"><span className="chip ok">in the enclave</span></div>
            </div>
            <div>
              <span className="step">04 · SETTLE</span>
              <h4>Settle, or refund</h4>
              <p>The contract pays PnL only on a result with both signatures and the exact oracle price. After the timeout, anyone can refund.</p>
              <div className="where"><span className="chip hot">on chain</span></div>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <Art name="attest" alt="Shield with a check: verified on chain" size={72} />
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
                    <td>ed25519 + ML-DSA-65 hybrid signature verified in a transaction (CAP-87)</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{PQ_TX?.tx && <Ext href={txUrl(NET, PQ_TX.tx)}><span className="mono">{short(PQ_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>Mark price checked against Reflector XLM/USD by SessionHub</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{MARK_TX?.tx && <Ext href={txUrl(NET, MARK_TX.tx)}><span className="mono">{short(MARK_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>USDC margin session open → deposit → refund after timeout</td>
                    <td><span className="chip ok">live</span></td>
                    <td>{REFUND_TX?.tx && <Ext href={txUrl(NET, REFUND_TX.tx)}><span className="mono">{short(REFUND_TX.tx)}</span></Ext>}</td>
                  </tr>
                  <tr>
                    <td>Our sequencer's own enclave registered; a perps market settled by its hybrid signature</td>
                    <td><span className="chip bad">blocked</span></td>
                    <td className="muted" style={{ whiteSpace: "normal" }}>Needs a Phala Cloud account to run the TDX CVM</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Tray>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="cta-band">
            <Art name="perps" alt="Pink candles behind a privacy veil" size={120} className="cta-art" />
            <h2>Build a private session on Stellar.</h2>
            <p>
              One SDK for the hub, the beacon, hybrid signatures, the oracle and sealed orders. The private XLM-PERP market
              is the showcase; the same escrow fits auctions, games and any flow that should stay unseen until it settles.
            </p>
            <div className="ctas">
              <Link className="btn primary" to="/docs/sdk">Read the SDK docs</Link>
              <Link className="btn" to="/trade">Open the terminal</Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
