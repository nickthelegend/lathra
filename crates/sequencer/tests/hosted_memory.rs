//! As many sessions as a server runs at once, each with the largest app there can be: they fit in the public server's container
//! (deploy/practice/compose.yaml) next to the gate and the bots. Alone in its file, because it measures the whole process.
#![cfg(all(target_os = "linux", target_env = "gnu"))]
use std::time::{Duration, Instant};

use lathra_sequencer::{
    app::App,
    hosted::{Shelf, LARGEST, MEMORY, RUNNING},
};
use serde_json::json;

/// KB this process has in memory (`VmRSS:`), or had at the most (`VmHWM:`).
fn memory(which: &str) -> usize {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let kb = status.lines().find_map(|l| l.strip_prefix(which)).unwrap();
    kb.trim().trim_end_matches(" kB").parse().unwrap()
}

/// An app that uses all its memory, a full table and a deep stack, and has these functions on top. They are what the interpreter
/// turns into code of its own.
fn app(functions: &str) -> Vec<u8> {
    let wasm = wat::parse_str(format!(
        r#"(module (memory (export "memory") {pages}) (table 10000 funcref) (global (mut i32) (i32.const 0)) (data (i32.const 1024) "{{}}")
        (func $deep (param i32) (local i64 i64 i64 i64 i64 i64 i64 i64)
            (if (local.get 0) (then (call $deep (i32.sub (local.get 0) (i32.const 1))))))
        (func $start (memory.fill (i32.const 4096) (i32.const 1) (i32.const {rest})) (call $deep (i32.const 900)))
        (start $start) {functions}
        (func (export "lathra_room") (param i32) (result i32) (i32.const 4096))
        (func (export "lathra_v1") (result i64) (i64.const {answer})))"#,
        pages = MEMORY >> 16,
        rest = MEMORY - 4096,
        answer = (1024u64 << 32) + 2,
    ))
    .unwrap();
    assert!(wasm.len() <= LARGEST && wasm.len() > LARGEST * 9 / 10, "{}", wasm.len());
    wasm
}

/// Files made to cost as much as they can, each as long as a file may be.
fn worst() -> [(&'static str, Vec<u8>); 5] {
    let jumps = "0 1 ".repeat(31_500);
    [
        ("short steps", app(&format!("(func {})", "i32.const 7 global.set 0 ".repeat(11)).repeat(9_900))),
        ("jumps", app(&format!("(func (param i32) block block local.get 0 br_table {jumps} end end)").repeat(8))),
        (
            "jumps that carry a number",
            app(&format!("(func (param i32) (result i64) block (result i64) i64.const 5 block (result i64) i64.const 1 local.get 0 br_table {jumps} end drop end)").repeat(8)),
        ),
        ("blocks in blocks", app(&format!("(func {} {})", "block ".repeat(43_000), "end ".repeat(43_000)).repeat(4))),
        ("numbers in a row", app(&format!("(func {} {})", "i64.const 1 ".repeat(40_000), "drop ".repeat(40_000)).repeat(4))),
    ]
}

#[test]
fn the_largest_apps_fit_in_the_container() {
    let shelf = Shelf::new(None).unwrap();
    for (what, wasm) in worst() {
        if let Ok(dir) = std::env::var("LOOK") { std::fs::write(format!("{dir}/{what}.wasm"), &wasm).unwrap(); }
        // what was freed so far goes back first, or the next file would be measured in memory this process still has
        unsafe { libc::malloc_trim(0) };
        let before = memory("VmRSS:");
        let t = Instant::now();
        let code = shelf.hand_in(&wasm).unwrap();
        let took = t.elapsed();
        // many people at the same moment: one after another, or each of them would take the memory of a session
        std::fs::write("/proc/self/clear_refs", "5").unwrap();
        std::thread::scope(|s| (0..32).for_each(|_| drop(s.spawn(|| shelf.open(code, &json!({}), 6, 1).unwrap()))));
        let opened = memory("VmHWM:").saturating_sub(before) >> 10;
        let mut all: Vec<_> = (0..RUNNING).map(|_| shelf.open(code, &json!({}), 6, 1).unwrap()).collect();
        all.iter_mut().for_each(|app| drop(app.on_start(7)));
        let running = memory("VmRSS:").saturating_sub(before) >> 10;
        println!("{what}: {took:?} to look at, {opened} MB for 32 opened at once, {running} MB for {RUNNING} running");
        if std::env::var("LOOK").is_err() { assert!(took < Duration::from_secs(1) && opened < 25 && running < 100, "{what}"); }
    }
}
