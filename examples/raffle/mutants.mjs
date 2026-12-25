/**
 * Breaks the raffle's rules one at a time and runs its tests on each: every broken raffle has to turn one red.
 *
 *   node mutants.mjs                      all of them, exit code 1 if the tests miss one
 *   node mutants.mjs --write <n> <folder> only writes number n there, as a crate
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const rules = readFileSync(`${HERE}src/lib.rs`, "utf8");

/** What is broken, and the pieces of src/lib.rs that are exchanged for it. */
const MUTANTS = [
  ["a refund after the proof opens with the first deadline", ["Some(round_at) => round_at + PAY_WITHIN", "Some(_) => raffle.closes_at + PROOF_WITHIN"]],
  ["the first refund does not end the raffle", ["        raffle.status = Status::Refunding;\n", ""]],
  ["pay does not close the raffle", ["        raffle.status = Status::Paid;\n", ""]],
  ["a ticket stays after its refund", ["owners.set(ticket, env.current_contract_address());", "owners.set(ticket, owner.clone());"]],
  ["buying is possible after the end", ["timestamp() >= raffle.closes_at", "timestamp() > raffle.closes_at + 5"]],
  ["drawing is possible before the end", ["timestamp() < raffle.closes_at", "timestamp() + 5 < raffle.closes_at"]],
  ["the last ticket never wins", ["&(raffle.tickets as u64 - 1)", "&(raffle.tickets.max(2) as u64 - 2)"]],
  ["the pot of one ticket too few", ["raffle.tickets as i128", "(raffle.tickets - 1) as i128"]],
  ["refunds go on after the pot was paid", ["            Status::Paid => return Err(Error::Over),\n            Status::Refunding => {}\n", "            Status::Paid | Status::Refunding => {}\n"]],
  ["anybody buys with anybody's money", ["        buyer.require_auth();\n", ""]],
  ["drawing twice", ["        if raffle.draw.is_some() {\n            return Err(Error::AlreadyDrawn);\n        }\n", ""]],
  ["the refund opens a second early", ["<= deadline", "< deadline"]],
  ["the list of owners grows", ["            unsold.push_back(nobody.clone());\n", "            let _: (&Address, &mut Vec<Address>) = (&nobody, &mut unsold);\n"], ["if ticket == owners.len() {", "if ticket == MOST {"], ["owners.set(ticket, buyer.clone());", "owners.push_back(buyer.clone());"]],
  ["more tickets are sold than there are", ["            return Err(Error::SoldOut);\n", "            owners.push_back(buyer.clone());\n"]],
  ["a ticket nobody bought is paid back", ["(ticket < sold && owner", "(sold < u32::MAX && owner"]],
  ["an id can be opened again", ["        if env.storage().persistent().has(&Key::Raffle(id.clone())) {\n            return Err(Error::AlreadyOpen);\n        }\n", ""]],
  ["buy does not look after the lifetimes", ["        keep(&env, &id, &raffle);\n        token(&env)", "        token(&env)"]],
  ["the owners' entry is not kept", ["[Key::Raffle(id.clone()), Key::Owners(id.clone())]", "[Key::Raffle(id.clone())]"]],
];

function broken([name, ...changes]) {
  return changes.reduce((s, [from, to]) => {
    if (s.split(from).length !== 2) throw new Error(`"${name}" does not fit src/lib.rs any more: ${from.trim().split("\n")[0]}`);
    return s.replace(from, () => to);
  }, rules);
}
let ahead = 0;
function write(folder, mutant) {
  mkdirSync(`${folder}/src`, { recursive: true });
  for (const f of ["Cargo.toml", "Cargo.lock", "src/test.rs"]) copyFileSync(HERE + f, `${folder}/${f}`);
  writeFileSync(`${folder}/src/lib.rs`, broken(mutant));
  // cargo goes by a file's time, and some disks keep it in steps of two seconds
  const later = Date.now() / 1000 + 5 * ++ahead;
  utimesSync(`${folder}/src/lib.rs`, later, later);
}

const [flag, n, folder] = process.argv.slice(2);
if (flag === "--write") {
  write(folder, MUTANTS[Number(n)]);
  console.log(`${folder}: ${MUTANTS[Number(n)][0]}`);
} else {
  MUTANTS.forEach(broken); // all of them fit, before the first one is compiled
  const crate = fileURLToPath(new URL("../../target/mutant", import.meta.url));
  const test = (mutant) => {
    write(crate, mutant);
    const r = spawnSync("cargo", ["test", "--release", "--locked"], { cwd: crate, encoding: "utf8", maxBuffer: 1 << 26, env: { CARGO_TARGET_DIR: `${HERE}target`, ...process.env } });
    return { ...r, red: [...(r.stdout ?? "").matchAll(/^test test::(\w+) \.\.\. FAILED$/gm)].map((m) => m[1]) };
  };
  const whole = test(["nothing is broken"]);
  if (whole.status !== 0) {
    console.error(`The raffle as it is fails its tests, so this would prove nothing: ${whole.red.join(", ") || whole.stderr || whole.error}`);
    process.exit(1);
  }
  let missed = 0;
  for (const mutant of MUTANTS) {
    const r = test(mutant), { red } = r;
    // no red test because it did not compile, or did not start, is no catch
    if (!red.length) missed++;
    console.log(red.length ? `  caught  ${mutant[0]}: ${red.slice(0, 3).join(", ")}${red.length > 3 ? ` and ${red.length - 3} more` : ""}` : `  MISSED  ${mutant[0]}${r.status === 0 ? "" : `\n${r.stderr.split("\n").filter((l) => /^error/.test(l)).slice(0, 5).join("\n")}`}`);
  }
  console.log(missed ? `\n${missed} of ${MUTANTS.length} went by the tests.` : `\nAll ${MUTANTS.length} broken raffles turn a test red.`);
  process.exit(missed ? 1 : 0);
}
