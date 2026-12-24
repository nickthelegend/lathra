//! As many sessions as a server runs at once, each with the largest app there can be: they fit in the public server's container
//! (deploy/practice/compose.yaml) next to the gate and the bots. Alone in its file, because it measures the whole process.
#![cfg(target_os = "linux")]
use lathra_sequencer::{
    app::App,
    hosted::{Shelf, LARGEST, MEMORY, RUNNING},
};
use serde_json::json;

/// MB this process has in memory (`VmRSS:`), or had at the most (`VmHWM:`).
fn memory(which: &str) -> usize {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let kb = status.lines().find_map(|l| l.strip_prefix(which)).unwrap();
    kb.trim().trim_end_matches(" kB").parse::<usize>().unwrap() >> 10
}

/// Uses all its memory, a full table and a deep stack, and is as long as a file may be: 9,900 functions full of the shortest step that
/// the interpreter turns into a long one of its own.
fn worst() -> Vec<u8> {
    let filled = |steps: usize| {
        let body = "i32.const 7 global.set 0 ".repeat(steps);
        let functions = format!("(func {body})").repeat(9_900);
        wat::parse_str(format!(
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
        .unwrap()
    };
    let wasm = filled(11);
    assert!(wasm.len() <= LARGEST && wasm.len() > LARGEST * 9 / 10, "{}", wasm.len());
    wasm
}

#[test]
fn the_largest_apps_fit_in_the_container() {
    let wasm = worst();
    std::fs::write("/proc/self/clear_refs", "5").unwrap(); // the most it had until now was for making this file
    let before = memory("VmRSS:");
    let shelf = Shelf::new(None).unwrap();
    let t = std::time::Instant::now();
    let code = shelf.hand_in(&wasm).unwrap();
    println!("the largest app: {:?} to look at, {} MB more at the most", t.elapsed(), memory("VmHWM:") - before);
    // many people at the same moment: one after another, or each of them would take the memory of a session
    std::thread::scope(|s| (0..32).for_each(|_| drop(s.spawn(|| shelf.open(code, &json!({}), 6, 1).unwrap()))));
    let more = memory("VmHWM:") - before;
    println!("32 opened at once: {more} MB more at the most");
    assert!(more < 25, "{more} MB");

    let mut all: Vec<_> = (0..RUNNING).map(|_| shelf.open(code, &json!({}), 6, 1).unwrap()).collect();
    for app in &mut all {
        app.on_start(7);
    }
    let more = memory("VmRSS:") - before;
    println!("{RUNNING} running: {more} MB more");
    assert!(more < 85, "{more} MB");
}
