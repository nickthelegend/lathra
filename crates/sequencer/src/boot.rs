//! Starts a server: settings, keys, the quote, the port.
use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
};

use crate::{
    accounts::shared,
    app::Apps,
    chain::Rpc,
    digest,
    keys::EnclaveKeys,
    server::{router, AppState, Config, Enclave, Proof, Readiness, Timing},
    tee::{self, Trust},
};
use sha2::{Digest, Sha256};

/// Stellar testnet (deployments/testnet.json).
const HUB: &str = "CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P";
const PRACTICE_HUB: &str = "CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O";
const BEACON: &str = "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G";

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

/// Boots the TEE path. Any failure leaves the sequencer in "Setup required".
async fn attest(cfg: &Config, rpc: &Rpc, trust: Trust) -> Readiness {
    let socket = match tee::find_socket(cfg.dstack_socket.as_deref()) {
        Ok(s) => s,
        Err(reason) => return Readiness::Setup(reason),
    };
    // ed25519 + ML-DSA-65 (hybrid settle signatures) and the X25519 order key,
    // all bound into the quote's report_data
    let keys = EnclaveKeys::generate();
    let report_data = keys.report_data();
    let quote = match tee::get_quote(&socket, &report_data).await {
        Ok(q) => q,
        Err(e) => return Readiness::Setup(format!("{}. No quote from {socket}: {e}", tee::SETUP_REQUIRED)),
    };
    if let Err(e) = trust.check_signer(&quote.quote) {
        return Readiness::Setup(format!("{}. {e}", tee::SETUP_REQUIRED));
    }
    // the same verifier the contract runs, by simulation, before we accept sessions
    let hub = digest::contract_id_bytes(&cfg.hub).expect("LATHRA_HUB is a contract id");
    if let Err(e) = rpc.check_quote(&hub, &quote.quote).await {
        return Readiness::Setup(format!("TDX quote rejected by the SessionHub verifier: {e}"));
    }
    let q = &quote.quote;
    let at = if u16::from_le_bytes([q[0], q[1]]) == 4 { 48 } else { 54 };
    let mut m = Sha256::new();
    m.update(&q[at + 136..at + 184]); // MRTD
    m.update(&q[at + 328..at + 520]); // RTMR0..3
    let measurement = hex::encode(m.finalize());
    let quote_hash = hex::encode(Sha256::digest(q));
    tracing::info!("the hub accepts the quote ({})", quote.api);
    let accounts = tokio::task::spawn_blocking(shared).await.expect("the accounts' keys");
    Readiness::Ready(Arc::new(Enclave {
        keys,
        proof: Proof::Tdx { quote, measurement, quote_hash },
        accounts,
    }))
}

/// `--unattested-dev` is the only other argument, and only the practice build knows it.
fn practice_flag(args: &[String]) -> anyhow::Result<bool> {
    match args {
        [] => Ok(false),
        #[cfg(feature = "practice")]
        [f] if f == crate::practice::FLAG => Ok(true),
        #[cfg(not(feature = "practice"))]
        [f] if f == "--unattested-dev" => anyhow::bail!(
            "this is the attested build: it has no practice mode. Build with --no-default-features --features practice"
        ),
        other => anyhow::bail!("unknown arguments: {}", other.join(" ")),
    }
}

/// Runs a server with these apps until Ctrl-C. Its arguments and settings are the process's own: docs/BUILD.md, docs/RUN.md.
pub fn run(apps: Apps) -> anyhow::Result<()> {
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(serve(apps))
}

/// Stellar takes a key for 7 days, and a quote registers one only once. So after `secs` (6 days), as soon as no stake is in play,
/// the program ends, and Docker starts it again with new keys and a new quote. After 20 more hours it no longer waits.
async fn new_keys(state: Arc<AppState>, secs: u64) {
    let pause = |s| tokio::time::sleep(std::time::Duration::from_secs(s));
    pause(secs).await;
    for _ in 0..20 * 360 {
        if !state.busy() {
            break;
        }
        pause(10).await;
    }
    tracing::warn!("{secs} s are over: ending, to be started again with new keys");
    std::process::exit(0);
}

async fn serve(apps: Apps) -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let mut args = std::env::args().skip(1).collect();
    let trust = Trust::from_args(&mut args);
    let practice = practice_flag(&args)?;
    let mut timing = if practice { Timing::SHORT } else { Timing::ATTESTED };
    if let Ok(v) = std::env::var("LATHRA_BATCH_SECS") {
        timing.batch_secs = v.parse()?;
    }
    // a practice server where people wait for the only place gives each round less time (deploy/practice)
    if practice {
        timing.timeout_secs = env("LATHRA_TIMEOUT_SECS", &timing.timeout_secs.to_string()).parse()?;
        timing.settle_window_secs = env("LATHRA_SETTLE_SECS", &timing.settle_window_secs.to_string()).parse()?;
        anyhow::ensure!(timing.settle_window_secs < timing.timeout_secs, "LATHRA_SETTLE_SECS has to be less than LATHRA_TIMEOUT_SECS");
    }
    let cfg = Config {
        hub: if practice { env("LATHRA_PRACTICE_HUB", PRACTICE_HUB) } else { env("LATHRA_HUB", HUB) },
        beacon: env("LATHRA_BEACON", BEACON),
        rpc_url: env("LATHRA_RPC_URL", "https://soroban-testnet.stellar.org"),
        passphrase: env("LATHRA_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"),
        read_account: env("LATHRA_READ_ACCOUNT", "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS"),
        // testnet USDC (Circle issuer GBBD47IF…LFLA5) as a Stellar Asset Contract
        token: env("LATHRA_TOKEN", "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"),
        // Reflector testnet feed, XLM/USD, 14 decimals
        oracle: env("LATHRA_ORACLE", "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"),
        oracle_asset: env("LATHRA_ORACLE_ASSET", "XLM"),
        timing,
        dstack_socket: std::env::var("DSTACK_SOCKET").ok(),
        port: env("PORT", "8790").parse()?,
    };
    #[cfg(feature = "rehearsal")]
    if trust == Trust::TestRoot {
        tee::rehearsal::check_network(&cfg.passphrase)?;
        tracing::warn!("{}", tee::rehearsal::WARNING);
    }
    let rpc = Rpc::new(&cfg.rpc_url, &cfg.read_account)?;
    #[cfg(feature = "practice")]
    let readiness = if practice {
        crate::practice::start(&cfg, &rpc, std::env::var("LATHRA_HOUSE").ok()).await?
    } else {
        attest(&cfg, &rpc, trust).await
    };
    #[cfg(not(feature = "practice"))]
    let readiness = attest(&cfg, &rpc, trust).await;
    match &readiness {
        Readiness::Setup(reason) => tracing::error!("{reason}. Sessions are refused until this is fixed."),
        Readiness::Ready(e) => match &e.proof {
            #[cfg(feature = "rehearsal")]
            Proof::Tdx { measurement, .. } if trust == Trust::TestRoot => {
                tracing::warn!("rehearsal, not attested: key {} measurement {measurement}", hex::encode(e.keys.ed_public))
            }
            Proof::Tdx { measurement, .. } => {
                tracing::info!("attested: enclave key {} measurement {measurement}", hex::encode(e.keys.ed_public))
            }
            #[cfg(feature = "practice")]
            Proof::Practice(_) => tracing::warn!("{}", crate::practice::WARNING),
        },
    }
    // the practice venue listens on this computer only, unless told otherwise
    let host: IpAddr = env("LATHRA_BIND", if practice { "127.0.0.1" } else { "0.0.0.0" }).parse()?;
    let addr = SocketAddr::from((host, cfg.port));
    let evidence = tee::evidence_route(&readiness);
    let random = crate::vrf::routes(&cfg);
    let state = AppState::with(cfg, readiness, rpc, apps);
    if !practice {
        // without a quote (no TEE, or Stellar did not answer while it started) it tries again after 5 minutes
        let secs = if matches!(state.readiness, Readiness::Ready(_)) { env("LATHRA_KEYS_SECS", "518400").parse()? } else { 300 };
        tokio::spawn(new_keys(state.clone(), secs));
    }
    if let (true, Readiness::Ready(e)) = (crate::pace::SLOW, &state.readiness) {
        let accounts = e.accounts.clone();
        tokio::task::spawn_blocking(move || crate::pace::measure(&accounts));
    }
    let app = router(state).merge(evidence).merge(random);
    #[cfg(feature = "rehearsal")]
    let app = if trust == Trust::TestRoot { tee::rehearsal::label(app) } else { app };
    let listener = tokio::net::TcpListener::bind(addr).await.map_err(|e| anyhow::anyhow!("can't listen on {addr}: {e}. PORT names another port, as in PORT=8791"))?;
    tracing::info!("listening on {addr}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
