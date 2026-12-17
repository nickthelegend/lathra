use std::{net::SocketAddr, sync::Arc};

use lathra_sequencer::{
    chain::Rpc,
    digest,
    fhe::FheEngine,
    keys::EnclaveKeys,
    server::{router, AppState, Config, Enclave, Readiness},
    tee,
};
use sha2::{Digest, Sha256};

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

/// Boots the TEE path. Any failure leaves the sequencer in "Setup required".
async fn attest(cfg: &Config, rpc: &Rpc) -> Readiness {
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
        Err(e) => return Readiness::Setup(format!("{}. GetQuote on {socket} failed: {e}", tee::SETUP_REQUIRED)),
    };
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
    tracing::info!("TDX quote verified by the hub; generating FHE keys");
    let fhe = tokio::task::spawn_blocking(FheEngine::generate).await.expect("FHE keygen");
    Readiness::Ready(Arc::new(Enclave {
        keys,
        quote,
        measurement,
        quote_hash,
        fhe: Arc::new(fhe),
    }))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let cfg = Config {
        hub: env("LATHRA_HUB", "CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF"),
        beacon: env("LATHRA_BEACON", "CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7"),
        rpc_url: env("LATHRA_RPC_URL", "https://soroban-testnet.stellar.org"),
        passphrase: env("LATHRA_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"),
        read_account: env("LATHRA_READ_ACCOUNT", "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS"),
        // testnet USDC (Circle issuer GBBD47IF…LFLA5) as a Stellar Asset Contract
        token: env("LATHRA_TOKEN", "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"),
        // Reflector testnet feed, XLM/USD, 14 decimals
        oracle: env("LATHRA_ORACLE", "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"),
        oracle_asset: env("LATHRA_ORACLE_ASSET", "XLM"),
        batch_secs: env("LATHRA_BATCH_SECS", "10").parse()?,
        dstack_socket: std::env::var("DSTACK_SOCKET").ok(),
        port: env("PORT", "8790").parse()?,
    };
    let rpc = Rpc::new(&cfg.rpc_url, &cfg.read_account)?;
    let readiness = attest(&cfg, &rpc).await;
    match &readiness {
        Readiness::Setup(reason) => tracing::error!("{reason}. Sessions are refused until this is fixed."),
        Readiness::Ready(e) => tracing::info!(
            "attested: enclave key {} measurement {}",
            hex::encode(e.keys.ed_public),
            e.measurement
        ),
    }
    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    let state = AppState::new(cfg, readiness, rpc);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("lathra-sequencer listening on {addr}");
    axum::serve(listener, router(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
