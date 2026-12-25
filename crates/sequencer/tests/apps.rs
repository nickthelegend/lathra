//! The apps, driven through the three functions every app has.
use lathra_auction_proof::{commitment as committed, Bid};
use lathra_sequencer::{
    amount,
    app::To,
    apps::{
        auction::{Auction, Sealed},
        rps::Rps,
    },
    json,
    keys::{seal, EnclaveKeys, ANSWER, MESSAGE_INFO},
    session::{adds_up, commitment, log_root, Cell, Phase, Terms},
    text, App, Apps, Say, Value,
};

const T: i128 = 10_000_000; // one token
const LUCK: [u8; 32] = [0; 32];

fn auction(players: usize, reserve: Option<&str>) -> Auction {
    Auction::open(&json!({ "item": "a lamp", "reserve": reserve }), players, 20 * T).unwrap()
}
fn told(say: &Say, seat: usize) -> Vec<Value> {
    say.messages.iter().filter(|(to, _)| *to == To::All || *to == To::One(seat)).map(|(_, m)| m.clone()).collect()
}

#[test]
fn amounts_are_exact() {
    for (s, v) in [("7.5", 75_000_000), ("0.0000001", 1), ("20", 200_000_000), ("0", 0)] {
        assert_eq!(amount(&json!(s)), Ok(v));
        assert_eq!(text(v), s);
    }
    assert_eq!(amount(&json!(7.5)), Ok(75_000_000), "a number works too");
    for bad in ["", "-1", "1e3", "1.", ".5", "1.00000001", "1,5", "NaN", "9999999999999"] {
        assert!(amount(&json!(bad)).is_err(), "{bad}");
    }
    assert!(amount(&json!(null)).is_err() && amount(&json!(1e21)).is_err());
}

#[test]
fn the_highest_bid_wins_and_pays_the_second_highest() {
    let mut a = auction(4, Some("2"));
    a.on_message(1, &json!({ "bid": "7.5" })).unwrap();
    a.on_message(2, &json!({ "bid": "11" })).unwrap();
    let last = a.on_message(3, &json!({ "bid": "3" })).unwrap();
    assert!(last.over, "over when every bidder has sent something");
    let (pay, say) = a.finish(LUCK);
    assert_eq!(pay, [275_000_000, 20 * T, 125_000_000, 20 * T]);
    adds_up(&pay, 4, 20 * T).unwrap();
    assert_eq!(told(&say, 0), [json!({ "type": "sold", "winner": 2, "price": "7.5" })]);
    assert_eq!(told(&say, 2)[1], json!({ "type": "yours", "won": true, "bid": "11", "price": "7.5" }));
    assert_eq!(told(&say, 3)[1], json!({ "type": "yours", "won": false, "bid": "3", "price": null }));
}

/// What the page and SECURITY.md promise: nobody hears a bid that is not theirs, neither while the auction runs nor after it.
#[test]
fn nobody_is_told_another_bid() {
    let bids = ["7.1234567", "11.7654321", "3.1415926", "5.5555555"];
    let mut a = auction(5, None);
    let mut heard: Vec<Vec<Value>> = vec![vec![]; 5];
    let mut hear = |say: &Say| (0..5).for_each(|seat| heard[seat].extend(told(say, seat)));
    for (i, b) in bids.iter().enumerate() {
        hear(&a.on_message(i + 1, &json!({ "bid": b })).unwrap());
    }
    hear(&a.finish(LUCK).1);
    for (seat, heard) in heard.iter().enumerate() {
        let all = json!(heard).to_string();
        for (i, b) in bids.iter().enumerate() {
            let price = *b == "7.1234567"; // the second highest: everybody learns the number, not whose it is
            assert_eq!(all.contains(b), price || seat == i + 1, "seat {seat}, bid {b}");
        }
    }
}

#[test]
fn a_pass_looks_like_a_bid_to_everybody_else() {
    let hear = |msg: Value| {
        let mut a = auction(3, None);
        told(&a.on_message(1, &msg).unwrap(), 2)
    };
    assert_eq!(hear(json!({ "pass": true })), hear(json!({ "bid": "4" })));
}

#[test]
fn the_reserve_and_a_single_bidder() {
    let run = |reserve, bids: &[(usize, &str)]| {
        let mut a = auction(3, reserve);
        for (seat, bid) in bids {
            a.on_message(*seat, &json!({ "bid": bid })).unwrap();
        }
        let (pay, say) = a.finish(LUCK);
        adds_up(&pay, 3, 20 * T).unwrap();
        (pay[0] - 20 * T, say.messages[0].1["type"].as_str().unwrap().to_string())
    };
    assert_eq!(run(Some("5"), &[(1, "4"), (2, "4.9999999")]), (0, "unsold".into()));
    assert_eq!(run(Some("5"), &[(1, "4"), (2, "9")]), (5 * T, "sold".into()), "the reserve, not the 4 below it");
    assert_eq!(run(None, &[(1, "9")]), (0, "sold".into()), "nobody else, no reserve: nothing to pay");
    assert_eq!(run(None, &[]), (0, "unsold".into()));
}

#[test]
fn equal_highest_bids_are_drawn() {
    let winners: std::collections::BTreeSet<usize> = (0..16u8)
        .map(|n| {
            let mut a = auction(4, None);
            for (seat, bid) in [(1, "6"), (2, "9"), (3, "9")] {
                a.on_message(seat, &json!({ "bid": bid })).unwrap();
            }
            let mut r = [0; 32];
            r[7] = n;
            let (pay, _) = a.finish(r);
            assert_eq!(pay[0], 29 * T, "both bid 9, so 9 is the price");
            (1..4).find(|&s| pay[s] == 11 * T).unwrap()
        })
        .collect();
    assert_eq!(winners.into_iter().collect::<Vec<_>>(), [2, 3]);
}

#[test]
fn what_an_auction_refuses() {
    let mut a = auction(3, None);
    assert!(a.on_message(0, &json!({ "bid": "1" })).unwrap_err().contains("you sell here"));
    for bad in [json!({ "bid": "20.0000001" }), json!({ "bid": "0" }), json!({ "bid": "-1" }), json!({ "peek": 2 }), json!(5), json!({ "bid": [1] })] {
        assert!(a.on_message(1, &bad).is_err(), "{bad}");
    }
    a.on_message(1, &json!({ "bid": "20" })).unwrap();
    assert_eq!(a.on_message(1, &json!({ "bid": "1" })).unwrap_err(), "one bid each");
    let open = |p: Value| Auction::open(&p, 3, 20 * T);
    assert!(open(json!({})).is_err() && open(json!({ "item": " " })).is_err());
    assert!(open(json!({ "item": "x", "reserve": "21" })).is_err());
    assert!(open(Value::Null).is_err());
}

#[test]
fn rock_paper_scissors() {
    let play = |hands: [Option<&str>; 2]| {
        let mut g = Rps::open(&Value::Null, 2, T).unwrap();
        for (seat, hand) in hands.iter().enumerate() {
            if let Some(h) = hand {
                let say = g.on_message(seat, &json!({ "hand": h })).unwrap();
                assert!(!json!(told(&say, 1 - seat)).to_string().contains(h), "the other one hears that it was played, not what");
            }
        }
        let (pay, _) = g.finish(LUCK);
        adds_up(&pay, 2, T).unwrap();
        pay[0] / T
    };
    let (r, p, s) = (Some("rock"), Some("paper"), Some("scissors"));
    assert_eq!([play([r, s]), play([s, p]), play([p, r])], [2, 2, 2]);
    assert_eq!([play([s, r]), play([p, s]), play([r, p])], [0, 0, 0]);
    assert_eq!([play([r, r]), play([None, None]), play([r, None]), play([None, r])], [1, 1, 2, 0]);
    let mut g = Rps::open(&Value::Null, 2, T).unwrap();
    assert!(g.on_message(0, &json!({ "hand": "well" })).is_err());
    g.on_message(0, &json!({ "hand": "rock" })).unwrap();
    assert!(g.on_message(0, &json!({ "hand": "paper" })).is_err(), "one hand each");
    assert!(Rps::open(&Value::Null, 3, T).is_err());
}

#[test]
fn payouts_that_do_not_add_up_are_never_signed() {
    adds_up(&[3, 1], 2, 2).unwrap();
    for bad in [&[2, 1][..], &[3, 2], &[5, -1], &[4], &[2, 1, 1], &[], &[i128::MAX, i128::MAX], &[i128::MIN, i128::MIN]] {
        assert!(adds_up(bad, 2, 2).is_err(), "{bad:?}");
    }
}

#[test]
fn a_server_runs_the_apps_it_is_given() {
    assert_eq!(Apps::lathra().names(), ["auction", "perps", "rps"]);
    let own = Apps::new().with::<Rps>("mine");
    assert!(own.open("mine", &Value::Null, 2, T).is_ok());
    assert_eq!(own.open("rps", &Value::Null, 2, T).err().unwrap(), "this server has no app called rps");
}

/// What the session itself does around an app: who is told, what counts, what comes again.
#[test]
fn a_message_counts_once_and_each_player_is_told_only_their_own() {
    let game = Auction::open(&json!({ "item": "A lamp" }), 3, 10 * T).unwrap();
    let players = ["seller", "ann", "bob"].map(|p| Some(p.to_string())).to_vec();
    let mut c = Cell::new(
        Terms {
            id: "00000000000000ff".into(), market: false, name: "auction".into(), params: json!({ "item": "A lamp" }), opener: 0, players,
            stake: 10 * T, token: "T".into(), timeout_secs: 420, settle_window: 120,
        },
        Box::new(game),
    );
    let mut lines: Vec<_> = (0..3)
        .map(|seat| {
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
            c.sockets[seat].push(tx);
            rx
        })
        .collect();
    let mut heard = |seat: usize| std::iter::from_fn(|| lines[seat].try_recv().ok()).collect::<Vec<_>>().concat();
    let key = EnclaveKeys::from_seeds([1; 32], [2; 32], [3; 32]).order_public;
    let sealed = |n: u8| seal(&key, b"{}", MESSAGE_INFO, b"", [n; 32], [n; 12]);

    let bid = json!({ "bid": "7.5" });
    assert!(c.message(1, &sealed(4), &bid).unwrap_err().contains("the stakes are not in"));
    c.phase = Phase::Running;
    let hash = c.message(1, &sealed(4), &bid).unwrap();
    assert_eq!(hash, sealed(4).hash());
    assert_eq!(c.message(1, &sealed(4), &bid), Ok(hash), "the same message again, as after a broken line");
    assert_eq!(c.message(1, &sealed(5), &bid), Err("one bid each".into()), "a new one is a second bid");
    assert_eq!(c.log, [hash], "only what the app took is in the log");
    assert!(heard(1).contains("7.5"));
    for other in [0, 2] {
        let text = heard(other);
        assert!(text.contains("bidder") && !text.contains("7.5"), "{text}");
    }
    // who comes back hears it again, marked as such, and still nothing of the others
    c.welcome(1);
    let again = heard(1);
    assert!(again.contains("7.5") && again.contains("\"replay\":true"));
    c.welcome(2);
    assert!(!heard(2).contains("7.5"));

    c.message(2, &sealed(6), &json!({ "pass": true })).unwrap();
    assert_eq!(c.message(2, &sealed(7), &json!({ "bid": "1" })), Err("it is over".into()));
}

/// Says back what it is told, to that player only.
struct Echo;
impl App for Echo {
    fn open(_: &Value, _: usize, _: i128) -> Result<Self, String> {
        Ok(Echo)
    }
    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        Ok(Say::to(from, msg.clone()))
    }
    fn finish(&mut self, _: [u8; 32]) -> (Vec<i128>, Say) {
        (vec![], Say::nothing())
    }
}
/// A longer answer would take a second piece on a sealed line, and whoever passes the line on could count them.
#[test]
fn an_answer_too_long_for_one_piece_is_not_sent() {
    let terms = Terms {
        id: "00000000000000fe".into(), market: false, name: "echo".into(), params: json!({}), opener: 0, players: vec![Some("ann".into())],
        stake: T, token: "T".into(), timeout_secs: 420, settle_window: 120,
    };
    let mut c = Cell::new(terms, Box::new(Echo));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    c.sockets[0].push(tx);
    let mut heard = |letters: usize| {
        c.act(0, &Value::String("x".repeat(letters))).unwrap();
        rx.try_recv().unwrap()
    };
    let most = heard(ANSWER - 2);
    assert!(most.contains("xxx") && most.len() < 4096, "with what is put around it: {}", most.len());
    assert!(!heard(ANSWER - 1).contains("xxx"));
    assert!(heard(ANSWER).contains("longer than 4000 bytes"));
}

/// packages/sdk/test/unit/lathra.test.ts has the same two.
#[test]
fn the_log_hashes_to_one_number() {
    assert_eq!(hex::encode(log_root(255, None, &[])), "b26fcaa629778b9dd4a569a6f56fab19c97debb4b4300b1c25426d72ad0bb53b");
    assert_eq!(hex::encode(log_root(255, None, &[[1; 32], [2; 32]])), "9a04618d70ee71a23e673d7464b2b33a0226387c4c82dda405872aafcf1fff03");
}

/// And with an app that was handed in: its code is in what is agreed on before the stakes move, and in what is signed at the end.
#[test]
fn the_code_is_part_of_both_hashes() {
    let code = [7; 32];
    assert_eq!(hex::encode(log_root(255, Some(&code), &[])), "0ad0a89b09dd0985f1bc2d3180c4d524d4b94b34e4cc7b37f02255487acf6cf3");
    assert_eq!(hex::encode(log_root(255, Some(&code), &[[1; 32], [2; 32]])), "03c70c47e12ac2852481db5249cd04c79326c212e4a968f452a81196f7a5bd95");
    let seed: [u8; 32] = hex::decode("8c0cc17a04942cc4f8e0fe0b302606d3108860c126428ba2ceeb5f9ed41c2b05").unwrap().try_into().unwrap();
    assert_eq!(commitment(&seed, None), seed);
    assert_eq!(hex::encode(commitment(&seed, Some(&code))), "e442def4986e66163580c0cf747ec5fe721036ebf52c1f29bff4eba27033b18c");
}

// ------------------------------------------------------------------ the auction that ends with a proof

const NAME: [u8; 32] = [0, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9];

/// Each bidder's message, and the auction with their commitments in it.
fn sealed(bids: &[i128], reserve: &str) -> (Sealed, Vec<Value>) {
    let mut a = Sealed::open(&json!({ "item": "a lamp", "reserve": reserve }), bids.len() + 1, 20 * T).unwrap();
    let mut on_stellar = vec![[0; 32]];
    let mut says = vec![];
    for (&amount, seat) in bids.iter().zip(1u8..) {
        let mut blinding = [seat; 32];
        blinding[0] = 0;
        on_stellar.push(committed(&NAME, seat as u32, &Bid { amount: amount as u64, blinding }).unwrap());
        says.push(json!({ "bid": text(amount), "blinding": hex::encode(blinding) }));
    }
    a.begin(NAME, on_stellar);
    (a, says)
}

/// The seller can end up with twice the stake, and no account on Stellar holds more than `i64::MAX`.
#[test]
fn a_proven_auctions_stake_can_be_paid_out_twice_over() {
    let open = |stake: i128| Sealed::open(&json!({ "item": "a lamp" }), 3, stake).map(|_| ());
    assert_eq!(open(i64::MAX as i128 / 2), Ok(()));
    assert!(open(i64::MAX as i128 / 2 + 1).unwrap_err().starts_with("the stake is at most 461168601842.7387903:"));
}

#[test]
fn a_proven_auction_from_the_bids_to_the_proof() {
    let (mut a, says) = sealed(&[12 * T, 7 * T + 5, 0], "2");
    assert_eq!(a.missing(), Some(1));
    for (say, seat) in says.iter().zip(1..) {
        let said = a.on_message(seat, say).unwrap();
        assert_eq!(said.over, seat == 3);
        // nobody hears another one's bid
        for (to, msg) in said.messages {
            assert!(matches!(to, To::One(s) if s == seat) || msg.get("bid").is_none());
        }
    }
    assert_eq!(a.missing(), None);
    let (claim, proof) = a.prove().unwrap();
    assert_eq!((claim.winner, claim.price, proof.len()), (1, (7 * T + 5) as u64, 256));
    let (pay, say) = a.finish([0; 32]);
    assert_eq!(pay, [27 * T + 5, 13 * T - 5, 20 * T, 20 * T]);
    assert!(say.messages.iter().any(|(_, m)| *m == json!({ "type": "sold", "winner": 1, "price": text(7 * T + 5) })));
}

#[test]
fn it_takes_the_committed_bid_and_no_other() {
    let (mut a, says) = sealed(&[12 * T, 7 * T], "0");
    let with = |key: &str, v: Value| {
        let mut m = says[0].clone();
        m[key] = v;
        m
    };
    for (seat, wrong) in [
        (1, with("bid", json!("11"))),
        (1, with("blinding", json!("00".repeat(32)))),
        (1, with("blinding", Value::Null)),
        (1, with("bid", json!("20.0000001"))),
        (1, says[1].clone()), // another one's
        (2, says[0].clone()),
        (0, says[0].clone()), // the seller
    ] {
        assert!(a.on_message(seat, &wrong).is_err(), "{seat} {wrong}");
    }
    a.on_message(1, &says[0]).unwrap();
    // a page that was loaded anew says it again: nothing new
    assert!(a.on_message(1, &says[0]).unwrap().messages.is_empty());
    assert_eq!(a.missing(), Some(2));
}
