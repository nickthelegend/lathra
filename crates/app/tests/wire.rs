//! What goes over the wire, asked the way the server asks.
use lathra_app::{app, json, wire, App, Say, Value};

struct Echo(i128);
impl App for Echo {
    fn open(params: &Value, _players: usize, stake: i128) -> Result<Self, String> {
        params["ok"].as_bool().ok_or("not ok")?;
        Ok(Echo(stake))
    }
    fn on_start(&mut self, session: u64) -> Say {
        Say::to(1, json!(session))
    }
    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        msg.as_str().ok_or("words, please")?;
        Ok(Say::all(msg.clone()).and_to(from, json!("yours")).done())
    }
    fn finish(&mut self, randomness: [u8; 32]) -> (Vec<i128>, Say) {
        (vec![self.0 * 2, 0], Say::all(json!(randomness[31])))
    }
}
app!(Echo);

fn ask(app: &mut Option<Echo>, question: Value) -> Value {
    serde_json::from_slice(&wire::answer(app, question.to_string().as_bytes())).unwrap()
}
fn echo() -> Option<Echo> {
    let mut app = None;
    // more than JSON's numbers can say
    let stake = "170141183460469231731687303715884105";
    assert_eq!(ask(&mut app, json!({ "open": { "params": { "ok": true }, "players": 2, "stake": stake } })), json!({ "say": [], "over": false, "pay": [] }));
    app
}

#[test]
fn every_question_has_its_answer() {
    let mut app = echo();
    assert_eq!(ask(&mut app, json!({ "start": u64::MAX }))["say"], json!([[1, u64::MAX]]));
    assert_eq!(
        ask(&mut app, json!({ "message": { "from": 1, "msg": "hello" } })),
        json!({ "say": [[null, "hello"], [1, "yours"]], "over": true, "pay": [] })
    );
    let end = ask(&mut app, json!({ "finish": vec![7; 32] }));
    assert_eq!((&end["pay"], &end["say"]), (&json!(["340282366920938463463374607431768210", "0"]), &json!([[null, 7]])));
}

#[test]
fn a_refusal_is_only_that() {
    assert_eq!(ask(&mut None, json!({ "open": { "params": {}, "players": 2, "stake": "1" } })), json!({ "err": "not ok" }));
    assert_eq!(ask(&mut echo(), json!({ "message": { "from": 0, "msg": 3 } })), json!({ "err": "words, please" }));
}
