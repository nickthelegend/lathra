//! Works out all wires of the circuit from its inputs, with the program circom made from it, run in wasmi. It gets nothing from outside but
//! four empty functions for its error messages.
use ark_bn254::Fr;
use ark_ff::{BigInt, PrimeField};
use wasmi::{Engine, Instance, Linker, Module, Store, TypedFunc, WasmParams, WasmResults};

pub struct Program {
    engine: Engine,
    module: Module,
}

fn broken(why: impl std::fmt::Display) -> String {
    format!("the circuit's program is broken: {why}")
}

/// circom finds an input by the FNV-1a hash of its name.
fn name(s: &str) -> (i32, i32) {
    let h = s.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    ((h >> 32) as i32, h as i32)
}

impl Program {
    pub fn new(wasm: &[u8]) -> Result<Self, String> {
        let engine = Engine::default();
        let module = Module::new(&engine, wasm).map_err(|e| format!("the circuit's program doesn't load: {e}"))?;
        Ok(Program { engine, module })
    }

    /// An `Err`: these inputs break one of the circuit's rules, so there is no proof for them.
    pub fn run(&self, inputs: &[(&str, &[Fr])]) -> Result<Vec<Fr>, String> {
        let mut store = Store::new(&self.engine, ());
        let mut linker = Linker::new(&self.engine);
        linker.func_wrap("runtime", "exceptionHandler", |_: i32| {}).map_err(broken)?;
        for quiet in ["printErrorMessage", "writeBufferMessage", "showSharedRWMemory"] {
            linker.func_wrap("runtime", quiet, || {}).map_err(broken)?;
        }
        let it = linker.instantiate_and_start(&mut store, &self.module).map_err(broken)?;
        fn get<P: WasmParams, R: WasmResults>(it: &Instance, store: &Store<()>, f: &str) -> Result<TypedFunc<P, R>, String> {
            it.get_typed_func(store, f).map_err(|e| format!("the circuit's program has no {f}: {e}"))
        }
        let init: TypedFunc<i32, ()> = get(&it, &store, "init")?;
        let write: TypedFunc<(i32, i32), ()> = get(&it, &store, "writeSharedRWMemory")?;
        let read: TypedFunc<i32, i32> = get(&it, &store, "readSharedRWMemory")?;
        let size: TypedFunc<(i32, i32), i32> = get(&it, &store, "getInputSignalSize")?;
        let set: TypedFunc<(i32, i32, i32), ()> = get(&it, &store, "setInputSignal")?;
        let count: TypedFunc<(), i32> = get(&it, &store, "getWitnessSize")?;
        let wire: TypedFunc<i32, ()> = get(&it, &store, "getWitness")?;

        init.call(&mut store, 1).map_err(broken)?;
        for (signal, values) in inputs {
            let (hi, lo) = name(signal);
            if size.call(&mut store, (hi, lo)).map_err(broken)? != values.len() as i32 {
                return Err(format!("the circuit takes another number of values for {signal}"));
            }
            for (i, v) in values.iter().enumerate() {
                for (j, limb) in v.into_bigint().0.iter().enumerate() {
                    write.call(&mut store, (2 * j as i32, *limb as u32 as i32)).map_err(broken)?;
                    write.call(&mut store, (2 * j as i32 + 1, (limb >> 32) as i32)).map_err(broken)?;
                }
                // the last input sets it off
                set.call(&mut store, (hi, lo, i as i32)).map_err(|_| "no proof: these bids don't give this result".to_string())?;
            }
        }
        (0..count.call(&mut store, ()).map_err(broken)?)
            .map(|i| {
                wire.call(&mut store, i)?;
                let mut limbs = [0u64; 4];
                for (j, limb) in limbs.iter_mut().enumerate() {
                    let lo = read.call(&mut store, 2 * j as i32)? as u32 as u64;
                    *limb = lo | (read.call(&mut store, 2 * j as i32 + 1)? as u32 as u64) << 32;
                }
                Ok(BigInt(limbs))
            })
            .map(|x: Result<_, wasmi::Error>| x.map_err(broken).and_then(|x| Fr::from_bigint(x).ok_or("a wire is not in the field".into())))
            .collect()
    }
}
