//! Measures the CPU instructions of the deployed WASM (not the native build),
//! so the parsing, base64 and DER work inside the contract is metered the way
//! the network meters it. Needs `stellar contract build` first:
//!
//!   cd contracts && stellar contract build && cargo test --release --test costs -- --ignored --nocapture
use lathra_session_hub::{SessionHubClient, MAX_QUOTE_LEN};
use soroban_sdk::{testutils::{Address as _, Ledger}, Address, Bytes, BytesN, Env};

const NOW: u64 = 1_797_465_600;

fn wasm(name: &str) -> Vec<u8> {
    let p = format!("{}/../../target/contracts/wasm32v1-none/release/{name}.wasm", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&p).unwrap_or_else(|_| panic!("{p} missing: run `stellar contract build` in contracts/ first"))
}

fn setup() -> (Env, SessionHubClient<'static>) {
    let env = Env::default();
    env.ledger().set_timestamp(NOW);
    env.cost_estimate().budget().reset_unlimited();
    let admin = Address::generate(&env);
    let beacon = env.register(wasm("lathra_beacon").as_slice(), ());
    let hub = env.register(wasm("lathra_session_hub").as_slice(), (admin, beacon));
    (env.clone(), SessionHubClient::new(&env, &hub))
}

#[test]
#[ignore]
fn measure_quote_verification_in_wasm() {
    for (name, file) in [
        ("TDX v4", "tdx_quote"),
        ("TDX v5 (1.5)", "tdx_quote_outdated"),
        ("TDX v5 (1.5ex)", "tdx_quote_td15ex"),
    ] {
        let (env, hub) = setup();
        let raw = std::fs::read(format!("{}/../../fixtures/dcap/{file}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        assert!(raw.len() <= MAX_QUOTE_LEN);
        hub.verify_quote(&Bytes::from_slice(&env, &raw));
        let r = env.cost_estimate().resources();
        println!(
            "COST verify_quote {name} ({} bytes): {} instructions, {} memory bytes, {} write bytes",
            raw.len(),
            r.instructions,
            r.mem_bytes,
            r.write_bytes
        );
        assert!(r.instructions < 400_000_000);
        let key = BytesN::from_array(&env, &[1u8; 32]);
        let _ = hub.try_register_enclave(&Bytes::from_slice(&env, &raw), &key);
        let r = env.cost_estimate().resources();
        println!("COST register_enclave {name} (rejected at the allowlist): {} instructions", r.instructions);
    }
}
