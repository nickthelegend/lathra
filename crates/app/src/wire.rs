//! How the server asks an app that is a wasm file. It wants a place for `len` bytes (`lathra_room`), writes its question there as
//! JSON and calls `lathra_v1`, which answers with where the answer lies: `address << 32 | length`.
//!
//! | Asked | Answered |
//! |---|---|
//! | `{"open": {"params", "players", "stake"}}`, `{"start": session}`, `{"message": {"from", "msg"}}` | `{"say": [[seat or null, message], …], "over": bool}` or `{"err": "why not"}` |
//! | `{"finish": [32 bytes]}` | the same with `"pay": ["stroops", …]` |
//!
//! Stroops are text, because JSON's numbers end before they do.
use std::cell::RefCell;

use serde_json::{json, Value};

use crate::{App, Say, To};

thread_local!(static LINE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) });

pub fn room(len: usize) -> usize {
    LINE.with_borrow_mut(|line| {
        *line = vec![0; len];
        line.as_ptr() as usize
    })
}

pub fn call<A: App>(app: &mut Option<A>) -> u64 {
    let answer = answer(app, &LINE.take());
    let at = (answer.as_ptr() as u64) << 32 | answer.len() as u64;
    LINE.set(answer);
    at
}

/// Panics on a question that isn't one: that ends the session, like every panic.
pub fn answer<A: App>(app: &mut Option<A>, ask: &[u8]) -> Vec<u8> {
    let ask: Value = serde_json::from_slice(ask).unwrap();
    let (what, x) = ask.as_object().and_then(|o| o.iter().next()).unwrap();
    let said = if what == "open" {
        let stake = x["stake"].as_str().unwrap().parse().unwrap();
        A::open(&x["params"], x["players"].as_u64().unwrap() as usize, stake).map(|a| {
            *app = Some(a);
            (Vec::new(), Say::nothing())
        })
    } else {
        let app = app.as_mut().unwrap();
        match what.as_str() {
            "start" => Ok((Vec::new(), app.on_start(x.as_u64().unwrap()))),
            "message" => app.on_message(x["from"].as_u64().unwrap() as usize, &x["msg"]).map(|say| (Vec::new(), say)),
            "finish" => Ok(app.finish(serde_json::from_value(x.clone()).unwrap())),
            _ => unreachable!(),
        }
    };
    let answer = match said {
        Err(why) => json!({ "err": why }),
        Ok((pay, Say { messages, over })) => {
            let say: Vec<Value> = messages.into_iter().map(|(to, msg)| match to {
                To::All => json!([null, msg]),
                To::One(seat) => json!([seat, msg]),
            }).collect();
            json!({ "say": say, "over": over, "pay": pay.iter().map(i128::to_string).collect::<Vec<_>>() })
        }
    };
    answer.to_string().into_bytes()
}
