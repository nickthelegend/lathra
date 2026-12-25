//! How long one match takes on this machine, measured on it. On encrypted accounts that is seconds or minutes, and a trader should
//! know before they start.
use std::{
    hint::black_box,
    sync::atomic::{AtomicU64, Ordering},
    time::Instant,
};

use crate::{
    accounts::{Account, Engine},
    perps::MM_DIVISOR,
};

/// Does a match take longer than a moment here?
pub const SLOW: bool = cfg!(feature = "fhe");

static MATCH_MS: AtomicU64 = AtomicU64::new(0);

/// The last match that filled an order, or `measure`'s guess before the first one. None: not measured yet.
pub fn match_ms() -> Option<u64> {
    Some(MATCH_MS.load(Ordering::Relaxed)).filter(|ms| *ms > 0)
}
pub fn note(ms: u64) {
    MATCH_MS.store(ms, Ordering::Relaxed);
}

/// Times each kind of step once and adds up the match of a round against the bot: three orders to check, one trade with two sides,
/// funding and the closing check for both.
pub fn measure(e: &Engine) {
    e.activate();
    let mut a = Account::open(e, 100_000_000);
    let mut total = 0;
    let mut time = |times: u64, work: &mut dyn FnMut(&mut Account)| {
        let t = Instant::now();
        work(&mut a);
        total += times * t.elapsed().as_millis() as u64;
    };
    time(2, &mut |a| a.fill(300, 119_114));
    time(2, &mut |a| a.fund(59));
    time(3, &mut |a| _ = black_box(a.can_hold(200, 119_114, 5)));
    time(2, &mut |a| _ = black_box(a.below_maintenance(119_114, MM_DIVISOR)));
    // a real match may have ended meanwhile, and knows better
    let _ = MATCH_MS.compare_exchange(0, total.max(1), Ordering::Relaxed, Ordering::Relaxed);
}
