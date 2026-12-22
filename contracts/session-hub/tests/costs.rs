//! Measures the CPU instructions of the deployed WASM (not the native build),
//! so the parsing, base64 and DER work inside the contract is metered the way
//! the network meters it. Needs `stellar contract build` first:
//!
//!   cd contracts && stellar contract build && cargo test --release --test costs -- --ignored --nocapture
#![cfg(not(feature = "practice"))]
use ed25519_dalek::{Signer, SigningKey};
use lathra_session_hub::{SessionHubClient, MAX_QUOTE_LEN, PQ_CONTEXT};
use ml_dsa::{MlDsa65, SigningKey as PqSigningKey};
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
        let _ = hub.try_register_enclave(&Bytes::from_slice(&env, &raw), &key, &BytesN::from_array(&env, &[0u8; 1952]));
        let r = env.cost_estimate().resources();
        println!("COST register_enclave {name} (rejected at the allowlist): {} instructions", r.instructions);
    }
}

#[test]
#[ignore]
fn measure_hybrid_signature_in_wasm() {
    let (env, hub) = setup();
    let digest = [7u8; 32];
    let ed = SigningKey::from_bytes(&[1u8; 32]);
    let pq = PqSigningKey::<MlDsa65>::from_seed(&[2u8; 32].into());
    let pk = pq.expanded_key().verifying_key().encode();
    let pq_sig = pq.expanded_key().sign_deterministic(&digest, PQ_CONTEXT).unwrap().encode();
    let args = (
        BytesN::from_array(&env, &digest),
        BytesN::from_array(&env, &ed.verifying_key().to_bytes()),
        BytesN::from_array(&env, &ed.sign(&digest).to_bytes()),
        BytesN::<1952>::from_array(&env, &<[u8; 1952]>::try_from(pk.as_slice()).unwrap()),
        BytesN::<3309>::from_array(&env, &<[u8; 3309]>::try_from(pq_sig.as_slice()).unwrap()),
    );
    // ed25519 only, then hybrid: the difference is the ML-DSA-65 check
    let none: Option<BytesN<3309>> = None;
    let _ = hub.try_check_hybrid_signature(&args.0, &args.1, &args.2, &args.3, &none);
    let missing = env.cost_estimate().resources().instructions;
    assert!(hub.check_hybrid_signature(&args.0, &args.1, &args.2, &args.3, &Some(args.4.clone())));
    let r = env.cost_estimate().resources();
    println!("COST check_hybrid_signature (ed25519 + ML-DSA-65, whole call): {} instructions, {} memory bytes", r.instructions, r.mem_bytes);
    println!("COST same call rejected before verifying (no PQ signature): {missing} instructions");
}
