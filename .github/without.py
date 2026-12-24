"""Takes away one limit after another and says whether its test noticed. Only on the branch `hosted`."""
import subprocess, sys

H, S, V, G = "crates/sequencer/src/hosted.rs", "crates/sequencer/src/session.rs", "crates/sequencer/src/server.rs", "apps/house/src/gate.ts"
cargo = "cd crates && timeout 400 cargo test -q -p lathra-sequencer --no-default-features --features practice --test {} {} -- --exact"
gate = 'pnpm exec vitest run scripts/test/gate.test.ts -t "{}"'
LIMITS = [
    ("no imports", H, "if let Some(i) = module.imports().next()", "if let (Some(i), false) = (module.imports().next(), true)", "hosted", "whatever_wants_something_from_outside_is_refused"),
    ("size of the file", H, "wasm.len() > LARGEST", "wasm.len() > 2 * LARGEST", "hosted", "one_that_is_too_large_is_refused"),
    ("size of the upload", V, "DefaultBodyLimit::max(hosted::LARGEST)", "DefaultBodyLimit::max(2 * hosted::LARGEST)", "practice", "what_is_no_app_is_not_taken"),
    ("memory", H, "memory_size(MEMORY)", "memory_size(2 * MEMORY)", "hosted", "memory_ends"),
    ("steps", H, "        self.store.set_fuel(STEPS).unwrap();", "        self.store.set_fuel(u64::MAX / 2).unwrap();", "hosted", "a_loop_ends"),
    ("steps at the start", H, "        store.set_fuel(STEPS).unwrap();", "        store.set_fuel(u64::MAX / 2).unwrap();", "hosted", "a_loop_ends"),
    ("the plain loop", "crates/sequencer/Cargo.toml", '"portable-dispatch"', '"auto-dispatch"', "hosted --profile practice", "a_loop_ends"),
    ("bytes of an answer", H, "len > SAYS", "len > 2 * SAYS", "hosted", "an_answer_has_an_end"),
    ("bytes for one player", H, "msg.to_string().len() > ANSWER", "msg.to_string().len() > 2 * ANSWER", "hosted", "an_answer_has_an_end"),
    ("messages of an answer", H, "said.say.len() > MESSAGES", "said.say.len() > 2 * MESSAGES", "hosted", "an_answer_has_an_end"),
    ("one player's share", H, "self.left[from] == 0", "false", "hosted", "a_player_can_only_use_up_their_own_steps"),
    ("sessions that run, in memory", H, "RUNNING: usize = 12", "RUNNING: usize = 24", "hosted_memory", "the_largest_apps_fit_in_the_container"),
    ("sessions that run", H, "Semaphore::new(RUNNING)", "Semaphore::new(2 * RUNNING)", "hosted", "only_so_many_run_at_once"),
    ("memory goes back", H, "libc::mallopt(libc::M_ARENA_MAX, 2);", "", "hosted_memory", "the_largest_apps_fit_in_the_container"),
    ("opened one after another", H, "        let _one = self.one.lock().unwrap_or_else(PoisonError::into_inner);\n        let (answer", "        let (answer", "hosted_memory", "the_largest_apps_fit_in_the_container"),
    ("apps kept", H, "apps.len() > KEPT", "apps.len() > 2 * KEPT", "hosted", "a_server_keeps_the_apps_that_are_used"),
    ("a changed file", H, "path.file_name() == Some(file(&code).as_ref())", "true", "hosted", "apps_in_a_folder_are_there_after_a_restart"),
    ("a broken app is out", S, "if self.code.is_some() {", "if false {", "hosted", "an_app_that_breaks_ends_its_session_and_no_other"),
    ("payouts beyond the pot", S, "!(0..=pot).contains(p)", "*p < 0", "apps", "payouts_that_do_not_add_up_are_never_signed"),
    ("size, at the gate", G, "LARGEST_APP, `An app", "2 * LARGEST_APP, `An app", None, "takes an app from anybody"),
    ("apps in an hour", G, "> limits.appsPerHour", "> 1e9", None, "takes so many apps"),
    ("apps at once", G, "this.arriving >= limits.appsAtOnce", "false", None, "takes so many apps"),
    ("no bot in it", G, "ask.players.some((p) => this.o.bots.some((b) => b.address === p))", "false", None, "takes an app from anybody"),
]
missed = 0
only = sys.argv[1:]
for name, path, has, gets, suite, test in LIMITS:
    if only and name not in only:
        continue
    source = open(path).read()
    assert source.count(has) == 1, (name, source.count(has))
    run = cargo.format(suite, test) if suite else gate.format(test)
    open(path, "w").write(source.replace(has, gets))
    r = subprocess.run(run, shell=True, capture_output=True, text=True)
    open(path, "w").write(source)
    out = r.stdout + r.stderr
    compiled = "could not compile" not in out
    noticed = r.returncode != 0 and compiled
    missed += not noticed
    said = next((l.strip() for l in out.splitlines() if "panicked at" in l or "overflowed its stack" in l or "AssertionError" in l or "left:" in l), "it ran for more than 400 s" if r.returncode == 124 else "")
    print(f"{'fails without it' if noticed else 'MISSED' if compiled else 'DOES NOT COMPILE'}: {name}  ({test}: {said[:160]})", flush=True)
    if not compiled:
        print(out[-1500:])
sys.exit(missed > 0)
