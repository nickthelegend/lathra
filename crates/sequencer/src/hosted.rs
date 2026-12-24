//! Apps that somebody handed in: one wasm file each, made with the crate `lathra-app` (docs/BUILD.md). An interpreter runs them.
//!
//! An app gets no imports at all: no clock, no network, no disk, no random numbers. What it answers is all that ever leaves it.
//! And it can only hurt its own session: every question to it ends, its memory has an end too, and one that breaks is out (`Broke`).
use std::{
    fs, panic,
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    time::SystemTime,
};

use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use wasmi::{Config, EnforcedLimits, Engine, Linker, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, TrapCode, TypedFunc};

use crate::{
    app::{App, Say, To},
    digest,
    keys::ANSWER,
};

/// Bytes of wasm.
pub const LARGEST: usize = 512 * 1024;
/// Bytes of memory of one session.
pub const MEMORY: usize = 4 << 20;
/// Steps for one question. Lathra's own example takes about 30,000 to open, and as many for a message.
pub const STEPS: u64 = 20_000_000;
/// Bytes and messages an app may say at once. What it says to one player only has an end of its own (`keys::ANSWER`).
pub const SAYS: usize = 32 * 1024;
pub const MESSAGES: usize = 32;
/// Steps for everything one player sends in a session, so that nobody can use up what the others need. A message counts as
/// `A_MESSAGE` steps at least, and each byte of the answer to it as `A_BYTE`: a server keeps the answers for who comes back.
pub const PLAYER: u64 = 1_000_000_000;
pub const A_MESSAGE: u64 = 1_000_000;
pub const A_BYTE: u64 = 10_000;
/// Sessions of such apps that run at the same time. With the largest apps there can be they take about 85 MB (tests/hosted_memory.rs).
pub const RUNNING: usize = 12;
/// Apps a server keeps. One more, and the one that nobody has opened for the longest time goes; handing it in again brings it back.
pub const KEPT: usize = 32;

pub type Code = [u8; 32];

/// `name@code` to the two. The name is for people, the code is the app.
pub fn address(app: &str) -> Option<(&str, Code)> {
    let (name, code) = app.split_once('@')?;
    let fits = (1..=40).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let small = !code.bytes().any(|b| b.is_ascii_uppercase());
    (fits && small).then_some((name, hex::decode(code).ok()?.try_into().ok()?))
}

/// The app broke: it stopped by itself, wanted too much or answered nonsense. Thrown, and caught by `session.rs` like the panic of an
/// app that is compiled in. What the app itself had to say about it stays in here, because it could be a player's secret.
pub struct Broke(pub String);

/// One session's own interpreter.
struct Machine {
    store: Store<StoreLimits>,
    memory: Memory,
    room: TypedFunc<u32, u32>,
    call: TypedFunc<(), u64>,
}

#[derive(Deserialize)]
struct Answer {
    err: Option<String>,
    #[serde(default)]
    say: Vec<(Option<usize>, Value)>,
    #[serde(default)]
    over: bool,
    #[serde(default)]
    pay: Vec<String>,
}

fn why(e: wasmi::Error) -> String {
    match e.as_trap_code() {
        Some(TrapCode::OutOfFuel) => format!("it took more than {} million steps", STEPS / 1_000_000),
        Some(TrapCode::GrowthOperationLimited) => format!("it wanted more than {} MB of memory", MEMORY >> 20),
        Some(TrapCode::UnreachableCodeReached) => "it panicked".into(),
        Some(trap) => trap.to_string(),
        None => e.to_string(),
    }
}

impl Machine {
    /// Refuses whatever isn't an app, before anybody plays it.
    fn new(wasm: &[u8]) -> Result<Self, String> {
        if !wasm.starts_with(b"\0asm") {
            return Err("this is not a wasm file".into());
        }
        let mut config = Config::default();
        config.consume_fuel(true).wasm_multi_memory(false).enforced_limits(EnforcedLimits::strict());
        let engine = Engine::new(&config);
        let module = Module::new(&engine, wasm).map_err(|e| format!("this wasm file doesn't run here: {e}"))?;
        if let Some(i) = module.imports().next() {
            return Err(format!("it wants {}.{} from outside, and an app gets nothing from outside", i.module(), i.name()));
        }
        let limits = StoreLimitsBuilder::new().memory_size(MEMORY).table_elements(10_000).tables(1).trap_on_grow_failure(true).build();
        let mut store = Store::new(&engine, limits);
        store.limiter(|l| l);
        store.set_fuel(STEPS).unwrap();
        let app = Linker::new(&engine).instantiate_and_start(&mut store, &module).map_err(|e| format!("it doesn't start: {}", why(e)))?;
        let no = |_| "this is not a Lathra app: it needs the line lathra_app::app!(YourApp)".to_string();
        let memory = app.get_memory(&store, "memory").ok_or("it has no memory")?;
        let room = app.get_typed_func(&store, "lathra_room").map_err(no)?;
        let call = app.get_typed_func(&store, "lathra_v1").map_err(no)?;
        Ok(Machine { store, memory, room, call })
    }

    /// Asks the app (`lathra_app::wire`). Also says how many steps and bytes the answer took.
    fn ask(&mut self, question: &Value) -> Result<(Answer, u64), String> {
        let question = question.to_string();
        self.store.set_fuel(STEPS).unwrap();
        let at = self.room.call(&mut self.store, question.len() as u32).map_err(why)?;
        self.memory.write(&mut self.store, at as usize, question.as_bytes()).map_err(|_| "it has no room for a question")?;
        let answer = self.call.call(&mut self.store, ()).map_err(why)?;
        let (at, len) = ((answer >> 32) as usize, answer as u32 as usize);
        if len > SAYS {
            return Err(format!("it said more than {} KB at once", SAYS >> 10));
        }
        let said = self.memory.data(&self.store).get(at..at + len).and_then(|b| serde_json::from_slice::<Answer>(b).ok());
        let said = said.ok_or("its answer makes no sense")?;
        if said.say.len() > MESSAGES {
            return Err(format!("it said more than {MESSAGES} things at once"));
        }
        if said.say.iter().any(|(seat, msg)| seat.is_some() && msg.to_string().len() > ANSWER) {
            return Err(format!("it told one player more than {ANSWER} bytes"));
        }
        let steps = STEPS - self.store.get_fuel().unwrap();
        Ok((said, steps.max(A_MESSAGE) + len as u64 * A_BYTE))
    }
}

/// An app somebody handed in, as one session has it.
pub struct Hosted {
    wasm: Arc<[u8]>,
    code: Code,
    open: Value,
    /// steps each player has left
    left: Vec<u64>,
    /// Only while the session runs, so that one that waits for players costs next to nothing. An app has no luck and no clock: opened
    /// a second time it is the same.
    machine: Option<(Machine, OwnedSemaphorePermit)>,
    places: Arc<Semaphore>,
}

impl Hosted {
    fn ask(&mut self, question: &Value) -> (Answer, u64) {
        let answer = match &mut self.machine {
            Some((machine, _)) => machine.ask(question),
            None => Err("it was stopped".into()),
        };
        answer.unwrap_or_else(|why| self.broke(why))
    }
    fn broke(&mut self, why: String) -> ! {
        self.machine = None;
        panic::resume_unwind(Box::new(Broke(format!("the app broke: {why}"))))
    }
}

impl Answer {
    fn say(self) -> Say {
        let to = |seat: Option<usize>| seat.map_or(To::All, To::One);
        Say { messages: self.say.into_iter().map(|(seat, msg)| (to(seat), msg)).collect(), over: self.over }
    }
}

impl App for Hosted {
    fn open(_: &Value, _: usize, _: i128) -> Result<Self, String> {
        Err("an app that was handed in opens by its address".into())
    }
    fn on_start(&mut self, session: u64) -> Say {
        let Ok(place) = self.places.clone().try_acquire_owned() else { self.broke("this server runs as many as it can".into()) };
        match Machine::new(&self.wasm) {
            Ok(m) => self.machine = Some((m, place)),
            Err(why) => self.broke(why),
        }
        self.ask(&self.open.clone());
        self.ask(&json!({ "start": session })).0.say()
    }
    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        if self.left[from] == 0 {
            return Err("the app takes no more messages from you".into());
        }
        let (answer, cost) = self.ask(&json!({ "message": { "from": from, "msg": msg } }));
        self.left[from] = self.left[from].saturating_sub(cost);
        match answer.err {
            Some(why) => Err(why),
            None => Ok(answer.say()),
        }
    }
    fn finish(&mut self, randomness: [u8; 32]) -> (Vec<i128>, Say) {
        let (answer, _) = self.ask(&json!({ "finish": randomness }));
        let pay: Result<Vec<i128>, _> = answer.pay.iter().map(|p| p.parse()).collect();
        let Ok(pay) = pay else { self.broke("its payouts are not numbers".into()) };
        self.machine = None;
        (pay, answer.say())
    }
    fn code(&self) -> Option<Code> {
        Some(self.code)
    }
}

/// The apps a server was handed, the last one used at the end. With a folder they are still there after a restart.
pub struct Shelf {
    dir: Option<PathBuf>,
    apps: Mutex<Vec<(Code, Arc<[u8]>)>>,
    places: Arc<Semaphore>,
    /// Apps that are handed in or opened run one after another, so that all of them together take the memory of one.
    one: Mutex<()>,
}

impl Shelf {
    pub fn new(dir: Option<PathBuf>) -> std::io::Result<Self> {
        // Otherwise every thread has a heap of its own, and each keeps what an app needed that is long gone.
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        unsafe {
            libc::mallopt(libc::M_ARENA_MAX, 2);
        }
        let mut found = Vec::new();
        if let Some(dir) = &dir {
            fs::create_dir_all(dir)?;
            for f in fs::read_dir(dir)? {
                let path = f?.path();
                let wasm = fs::read(&path)?;
                let code = digest::sha256(&[&wasm]);
                // a file that was cut off or changed has another name, and never went through `hand_in`
                if path.file_name() == Some(file(&code).as_ref()) {
                    found.push((fs::metadata(&path)?.modified()?, code, wasm.into()));
                }
            }
            found.sort_by_key(|(handed_in, ..): &(SystemTime, Code, Arc<[u8]>)| *handed_in);
        }
        let apps = Mutex::new(found.into_iter().map(|(_, code, wasm)| (code, wasm)).collect());
        Ok(Shelf { dir, apps, places: Arc::new(Semaphore::new(RUNNING)), one: Mutex::new(()) })
    }

    /// Takes an app that runs here and answers with its code: the sha256 of the file.
    pub fn hand_in(&self, wasm: &[u8]) -> Result<Code, String> {
        if wasm.len() > LARGEST {
            return Err(too_large());
        }
        {
            let _one = self.one.lock().unwrap_or_else(PoisonError::into_inner);
            Machine::new(wasm)?;
        }
        let code = digest::sha256(&[wasm]);
        if self.get(&code).is_none() {
            let mut apps = self.apps.lock().unwrap();
            self.save(&code, wasm).map_err(|e| format!("this server could not keep it: {e}"))?;
            apps.push((code, wasm.into()));
            while apps.len() > KEPT {
                let (old, _) = apps.remove(0);
                if let Some(dir) = &self.dir {
                    let _ = fs::remove_file(dir.join(file(&old)));
                }
            }
        }
        Ok(code)
    }
    fn save(&self, code: &Code, wasm: &[u8]) -> std::io::Result<()> {
        let Some(dir) = &self.dir else { return Ok(()) };
        let part = dir.join(format!("{}.part", hex::encode(code)));
        fs::write(&part, wasm)?;
        fs::rename(part, dir.join(file(code)))
    }

    /// Opens a session, and closes it again until its stakes are in.
    pub fn open(&self, code: Code, params: &Value, players: usize, stake: i128) -> Result<Hosted, String> {
        let wasm = self.get(&code).ok_or("this server doesn't have this app (any more): hand it in once more, its address stays the same")?;
        if self.places.available_permits() == 0 {
            return Err("this server runs as many apps as it can: try again in a few minutes".into());
        }
        let open = json!({ "open": { "params": params, "players": players, "stake": stake.to_string() } });
        let _one = self.one.lock().unwrap_or_else(PoisonError::into_inner);
        let (answer, _) = Machine::new(&wasm)?.ask(&open).map_err(|why| format!("the app broke: {why}"))?;
        match answer.err {
            Some(why) => Err(why),
            None => Ok(Hosted { wasm, code, open, left: vec![PLAYER; players], machine: None, places: self.places.clone() }),
        }
    }

    pub fn get(&self, code: &Code) -> Option<Arc<[u8]>> {
        let mut apps = self.apps.lock().unwrap();
        let at = apps.iter().position(|(c, _)| c == code)?;
        let app = apps.remove(at);
        let wasm = app.1.clone();
        apps.push(app);
        Some(wasm)
    }
}
fn file(code: &Code) -> String {
    format!("{}.wasm", hex::encode(code))
}
pub fn too_large() -> String {
    format!("an app has {} KB at most", LARGEST >> 10)
}
