//! Apps that somebody hands in: what is refused, and that one that breaks hurts its own session only (src/hosted.rs).
use std::path::PathBuf;

use lathra_sequencer::{
    app::{App, Say, To},
    digest,
    hosted::{address, Broke, Hosted, Shelf, ANSWER, A_BYTE, A_MESSAGE, KEPT, LARGEST, MEMORY, MESSAGES, PLAYER, RUNNING, STEPS},
    keys::{seal, EnclaveKeys, OrderEnvelope, MESSAGE_INFO},
    session::{Cell, Phase, Terms},
};
use serde_json::{json, Value};

/// docs/BUILD.md's app, as the page hands it out.
const HANDS: &[u8] = include_bytes!("../../../apps/web/public/hands.wasm");
const STAKE: i128 = 100_000_000;

/// An app by hand. Every question goes to 4096; `code` puts the answer's place on the stack. `data` lies at 1024.
fn wat(memory: &str, data: &str, code: &str) -> Vec<u8> {
    let data = data.replace('\\', "\\\\").replace('"', "\\\"");
    wat::parse_str(format!(
        r#"(module (memory (export "memory") {memory}) (data (i32.const 1024) "{data}")
        (func (export "lathra_room") (param i32) (result i32) (i32.const 4096))
        (func $say (param i32) (param i32) (result i64)
            (i64.or (i64.shl (i64.extend_i32_u (local.get 0)) (i64.const 32)) (i64.extend_i32_u (local.get 1))))
        (func (export "lathra_v1") (result i64) {code}))"#
    ))
    .unwrap()
}
/// Answers `{}` to everything but messages (`{"m…`), and those with `code`.
fn on_message(memory: &str, data: &str, code: &str) -> Vec<u8> {
    let quiet = "(call $say (i32.const 1024) (i32.const 2))";
    let is_message = "(i32.eq (i32.load8_u (i32.const 4098)) (i32.const 109))";
    wat(memory, &format!("{{}}{data}"), &format!("(if (result i64) {is_message} (then {code}) (else {quiet}))"))
}
fn say(data: &str) -> Vec<u8> {
    on_message("1", data, &format!("(call $say (i32.const 1026) (i32.const {}))", data.len()))
}

fn shelf() -> Shelf {
    Shelf::new(None).unwrap()
}
fn open(wasm: &[u8]) -> Hosted {
    let shelf = shelf();
    shelf.open(shelf.hand_in(wasm).unwrap(), &json!({}), 2, STAKE).unwrap()
}
fn started(wasm: &[u8]) -> Hosted {
    let mut app = open(wasm);
    app.on_start(7);
    app
}
/// Why it broke.
fn broke<T>(f: impl FnOnce() -> T) -> String {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(_) => panic!("it should have broken"),
        Err(why) => why.downcast::<Broke>().expect("an app that broke").0,
    }
}
fn breaks(wasm: &[u8]) -> String {
    let mut app = started(wasm);
    let why = broke(|| app.on_message(0, &json!({})));
    assert_eq!(broke(|| app.on_message(1, &json!({}))), "the app broke: it was stopped", "it is out for good");
    why
}

#[test]
fn the_guides_app_plays() {
    let mut app = started(HANDS);
    let hand = |h: &str| json!({ "hand": h });
    let heard = |seat: usize| Say::all(json!({ "type": "played", "seat": seat }));
    assert_eq!(app.on_message(0, &hand("rock")), Ok(heard(0)));
    assert_eq!(app.on_message(0, &hand("paper")), Err("one hand each".into()));
    assert_eq!(app.on_message(1, &hand("lizard")), Err("rock, paper or scissors?".into()));
    assert_eq!(app.on_message(1, &hand("scissors")), Ok(heard(1).done()));
    let (pay, end) = app.finish([3; 32]);
    assert_eq!(pay, [2 * STAKE, 0]);
    assert_eq!(end.messages, [(To::All, json!({ "type": "shown", "hands": ["rock", "scissors"] }))]);
    assert_eq!(broke(|| app.on_message(0, &hand("rock"))), "the app broke: it was stopped");
}

#[test]
fn an_app_says_no_before_any_money_moves() {
    let shelf = shelf();
    let code = shelf.hand_in(HANDS).unwrap();
    assert_eq!(shelf.open(code, &json!({}), 3, STAKE).err().unwrap(), "this is for two");
}

/// The proof that an app can't leak: it can't be linked to anything.
#[test]
fn whatever_wants_something_from_outside_is_refused() {
    for import in [r#"(import "env" "now" (func))"#, r#"(import "env" "memory" (memory 1))"#, r#"(import "wasi_snapshot_preview1" "fd_write" (func))"#] {
        let wasm = wat::parse_str(format!("(module {import})")).unwrap();
        let why = shelf().hand_in(&wasm).unwrap_err();
        assert!(why.ends_with("from outside, and an app gets nothing from outside"), "{why}");
    }
}

#[test]
fn what_is_no_app_is_refused() {
    for (what, wasm, why) in [
        ("text", b"hello".to_vec(), "this is not a wasm file"),
        ("half a file", HANDS[..5000].to_vec(), "this wasm file doesn't run here"),
        ("an empty module", wat::parse_str("(module)").unwrap(), "it has no memory"),
        ("another program", wat::parse_str(r#"(module (memory (export "memory") 1))"#).unwrap(), "this is not a Lathra app"),
    ] {
        let said = shelf().hand_in(&wasm).unwrap_err();
        assert!(said.starts_with(why), "{what}: {said}");
    }
}

#[test]
fn one_that_is_too_large_is_refused() {
    // a custom section: allowed, and as long as one likes
    let filled = |n: usize| {
        let mut wasm = say("{}");
        let size = n - wasm.len() - 5;
        wasm.push(0);
        wasm.extend([size as u8 | 0x80, (size >> 7) as u8 | 0x80, (size >> 14) as u8 | 0x80, (size >> 21) as u8]);
        wasm.push(0);
        wasm.resize(n, 0);
        wasm
    };
    assert!(shelf().hand_in(&filled(LARGEST)).is_ok());
    assert_eq!(shelf().hand_in(&filled(LARGEST + 1)).unwrap_err(), "an app has 512 KB at most");
}

#[test]
fn memory_ends() {
    let pages = MEMORY >> 16;
    let grow = |n: usize| on_message("1", "", &format!("(drop (memory.grow (i32.const {n}))) (call $say (i32.const 1024) (i32.const 2))"));
    assert!(started(&grow(pages - 1)).on_message(0, &json!({})).is_ok());
    assert_eq!(breaks(&grow(pages)), "the app broke: it wanted more than 4 MB of memory");
    // or at the start
    let why = shelf().hand_in(&on_message(&(pages + 1).to_string(), "", "unreachable")).unwrap_err();
    assert!(why.starts_with("it doesn't start: failed to instantiate memory: a resource limiter denied"), "{why}");
}

#[test]
fn a_loop_ends() {
    assert_eq!(breaks(&on_message("1", "", "(loop (br 0)) unreachable")), "the app broke: it took more than 20 million steps");
    let start = wat::parse_str(r#"(module (memory (export "memory") 1) (func $s (loop (br 0))) (start $s))"#).unwrap();
    assert_eq!(shelf().hand_in(&start).unwrap_err(), "it doesn't start: it took more than 20 million steps");
    // or when a session opens
    let open = wat("1", "", "(loop (br 0)) unreachable");
    let shelf = shelf();
    let code = shelf.hand_in(&open).unwrap();
    assert_eq!(shelf.open(code, &json!({}), 2, STAKE).err().unwrap(), "the app broke: it took more than 20 million steps");
}

#[test]
fn traps_and_deep_calls_end_the_session_only() {
    assert_eq!(breaks(&on_message("1", "", "unreachable")), "the app broke: it panicked");
    let deep = wat::parse_str(
        r#"(module (memory (export "memory") 1) (data (i32.const 1024) "{}")
        (func (export "lathra_room") (param i32) (result i32) (i32.const 4096))
        (func $f (param i64) (result i64) (i64.add (call $f (local.get 0)) (i64.const 1)))
        (func (export "lathra_v1") (result i64)
            (if (result i64) (i32.eq (i32.load8_u (i32.const 4098)) (i32.const 109))
                (then (call $f (i64.const 1))) (else (i64.const 4398046511106)))))"#,
    )
    .unwrap();
    assert_eq!(breaks(&deep), "the app broke: call stack exhausted");
}

#[test]
fn answers_that_make_no_sense_end_the_session() {
    for (what, app) in [
        ("no JSON", say("hello")),
        ("another shape", say(r#"{"say":7}"#)),
        ("a seat below zero", say(r#"{"say":[[-1,"x"]]}"#)),
        ("outside of its memory", on_message("1", "", "(call $say (i32.const 65530) (i32.const 100))")),
        ("far outside", on_message("1", "", "(i64.const -4294967290)")),
        ("nothing", on_message("1", "", "(i64.const 0)")),
    ] {
        assert_eq!(breaks(&app), "the app broke: its answer makes no sense", "{what}");
    }
    // room for a question that isn't there
    let nowhere = wat::parse_str(
        r#"(module (memory (export "memory") 1) (func (export "lathra_room") (param i32) (result i32) (i32.const -1))
        (func (export "lathra_v1") (result i64) (i64.const 0)))"#,
    )
    .unwrap();
    let shelf = shelf();
    let code = shelf.hand_in(&nowhere).unwrap();
    assert_eq!(shelf.open(code, &json!({}), 2, STAKE).err().unwrap(), "the app broke: it has no room for a question");
}

#[test]
fn an_answer_has_an_end() {
    // 4096 is where questions go, so a long answer has to be behind it
    let long = |n: usize| {
        let text = format!(r#"{{"say":[[0,"{}"]]}}"#, "x".repeat(n - 16));
        let data = format!("{}{text}", " ".repeat(8190));
        on_message("2", &data, &format!("(call $say (i32.const {}) (i32.const {n}))", 1024 + 2 + 8190))
    };
    assert!(started(&long(ANSWER)).on_message(0, &json!({})).is_ok());
    assert_eq!(breaks(&long(ANSWER + 1)), "the app broke: it said more than 32 KB at once");
    let many = |n: usize| say(&format!(r#"{{"say":[{}]}}"#, vec!["[0,1]"; n].join(",")));
    assert_eq!(started(&many(MESSAGES)).on_message(0, &json!({})).unwrap().messages.len(), MESSAGES);
    assert_eq!(breaks(&many(MESSAGES + 1)), "the app broke: it said more than 32 things at once");
}

/// One player sends and sends. The other still gets an answer.
#[test]
fn a_player_can_only_use_up_their_own_steps() {
    let mut app = started(&say("{}"));
    let most = PLAYER / (A_MESSAGE + 2 * A_BYTE) + 1;
    let taken = (0..2 * most).take_while(|_| app.on_message(0, &json!({})).is_ok()).count() as u64;
    assert_eq!(taken, most);
    assert_eq!(app.on_message(0, &json!({})), Err("the app takes no more messages from you".into()));
    assert!(app.on_message(1, &json!({})).is_ok());
    // long answers and long thoughts count, too
    let mut app = started(&say(&format!(r#"{{"say":[[0,"{}"]]}}"#, "x".repeat(2000))));
    let long = (0..most).take_while(|_| app.on_message(0, &json!({})).is_ok()).count() as u64;
    assert!(long < PLAYER / (2000 * A_BYTE) + 1, "{long}");
}

#[test]
fn only_so_many_run_at_once() {
    let shelf = shelf();
    let code = shelf.hand_in(&say("{}")).unwrap();
    let open = || shelf.open(code, &json!({}), 2, STAKE);
    let mut late = open().unwrap();
    let mut on: Vec<Hosted> = (0..RUNNING).map(|_| open().unwrap()).collect();
    on.iter_mut().for_each(|a| drop(a.on_start(1)));
    assert_eq!(open().err().unwrap(), "this server runs as many apps as it can: try again in a few minutes");
    assert_eq!(broke(|| late.on_start(1)), "the app broke: this server runs as many as it can");
    // one ends, one breaks: two places
    on[0].finish([0; 32]);
    drop(on.pop());
    assert!(open().is_ok());
    late.on_start(1);
}

fn sealed(n: u8) -> OrderEnvelope {
    seal(&EnclaveKeys::from_seeds([1; 32], [2; 32], [3; 32]).order_public, b"{}", MESSAGE_INFO, b"", [n; 32], [n; 12])
}
fn session(app: Box<dyn App>) -> Cell {
    let players = ["ann", "bob"].map(|p| Some(p.to_string())).to_vec();
    let terms = Terms {
        id: "00000000000000ff".into(), market: false, name: "x".into(), params: json!({}), opener: 0, players,
        stake: STAKE, token: "T".into(), timeout_secs: 420, settle_window: 120,
    };
    let mut c = Cell::new(terms, app);
    c.app.on_start(1);
    c.phase = Phase::Running;
    c
}

/// Nobody plays on with an app that broke, nothing is signed, and the stakes go back (`refund`, on Stellar).
#[test]
fn apps_are_opened_one_after_another() {
    // counts to three million before it answers
    let count = "(local.set 0 (i32.const 3000000)) (loop (br_if 0 (local.tee 0 (i32.sub (local.get 0) (i32.const 1)))))";
    let slow = wat("1", "{}", &format!("(local i32) {count} (call $say (i32.const 1024) (i32.const 2))"));
    let shelf = shelf();
    let code = shelf.hand_in(&slow).unwrap();
    let time = |n: usize| {
        let t = std::time::Instant::now();
        std::thread::scope(|s| (0..n).for_each(|_| drop(s.spawn(|| shelf.open(code, &json!({}), 2, STAKE).unwrap()))));
        t.elapsed()
    };
    let one = time(1).min(time(1));
    assert!(time(4) > one * 3, "four at once took {:?}, one {one:?}", time(4));
}

#[test]
fn an_app_that_breaks_ends_its_session_and_no_other() {
    let mut bad = session(Box::new(open(&on_message("1", "", "unreachable"))));
    let mut good = session(Box::new(open(HANDS)));
    let (rock, paper) = (json!({ "hand": "rock" }), json!({ "hand": "paper" }));
    good.message(0, &sealed(1), &rock).unwrap();
    assert_eq!(bad.message(0, &sealed(1), &rock), Err("the app broke: it panicked".into()));
    assert!(bad.phase == Phase::Failed && bad.log.is_empty() && bad.settlement.is_none());
    assert_eq!(bad.error.as_deref(), Some("the app broke: it panicked"));
    assert_eq!(bad.message(1, &sealed(2), &paper), Err("the session failed".into()));
    good.message(1, &sealed(2), &paper).unwrap();
    assert!(good.phase == Phase::Running && good.log.len() == 2);
}

/// An app of its own for every number.
fn nth(n: usize) -> Vec<u8> {
    say(&format!(r#"{{"say":[[0,{n}]]}}"#))
}

#[test]
fn a_server_keeps_the_apps_that_are_used() {
    let shelf = shelf();
    let codes: Vec<_> = (0..KEPT).map(|n| shelf.hand_in(&nth(n)).unwrap()).collect();
    assert_eq!(shelf.hand_in(&nth(1)), Ok(codes[1]), "the same app twice is one app");
    assert!(shelf.get(&codes[0]).is_some(), "used");
    shelf.hand_in(&nth(KEPT)).unwrap();
    assert!(shelf.get(&codes[0]).is_some() && shelf.get(&codes[1]).is_some());
    assert!(shelf.get(&codes[2]).is_none(), "the one nobody used for the longest time is gone");
    let why = shelf.open(codes[2], &json!({}), 2, STAKE).err().unwrap();
    assert_eq!(why, "this server doesn't have this app (any more): hand it in once more, its address stays the same");
    assert_eq!(shelf.hand_in(&nth(2)), Ok(codes[2]));
}

struct Folder(PathBuf);
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn apps_in_a_folder_are_there_after_a_restart() {
    let dir = Folder(std::env::temp_dir().join(format!("lathra-apps-{}", hex::encode(rand::random::<[u8; 8]>()))));
    let files = || std::fs::read_dir(&dir.0).unwrap().count();
    let start = || Shelf::new(Some(dir.0.clone())).unwrap();
    let shelf = start();
    let codes: Vec<_> = (0..KEPT + 1).map(|n| shelf.hand_in(&nth(n)).unwrap()).collect();
    assert_eq!(files(), KEPT);
    let again = start();
    assert!(again.get(&codes[0]).is_none() && again.get(&codes[KEPT]).is_some());
    // a file somebody changed is not that app any more
    let file = dir.0.join(format!("{}.wasm", hex::encode(codes[KEPT])));
    let mut wasm = std::fs::read(&file).unwrap();
    *wasm.last_mut().unwrap() ^= 1;
    std::fs::write(&file, &wasm).unwrap();
    let again = start();
    assert!(again.get(&codes[KEPT]).is_none() && again.get(&digest::sha256(&[&wasm])).is_none());
}

#[test]
fn an_address_is_a_name_and_a_code() {
    let code = "ab".repeat(32);
    assert_eq!(address(&format!("hands@{code}")), Some(("hands", [0xab; 32])));
    for wrong in ["hands", "hands@", "@", &code, &format!("@{code}"), &format!("Hands@{code}"), &format!("hands@{}", code.to_uppercase()), &format!("hands@{code}00"), &format!("a/b@{code}")] {
        assert_eq!(address(wrong), None, "{wrong}");
    }
}

/// How long a question may keep one core busy, and what the guide's app needs. Run with --nocapture to see the numbers.
#[test]
fn a_question_is_answered_soon() {
    let mut app = started(HANDS);
    let t = std::time::Instant::now();
    app.on_message(0, &json!({ "hand": "rock" })).unwrap();
    println!("the guide's app: {:?} for a message", t.elapsed());
    let mut app = started(&on_message("1", "", "(loop (br 0)) unreachable"));
    let t = std::time::Instant::now();
    broke(|| app.on_message(0, &Value::Null));
    println!("{} million steps: {:?}", STEPS / 1_000_000, t.elapsed());
    assert!(t.elapsed().as_secs() < 5);
}
