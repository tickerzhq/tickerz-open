//! Bytes nobody should send: the checker answers each, and never stops or accepts one that changed what was signed.

use tickerz_verify::json::{Json, read};
use tickerz_verify::web::ask;

/// xorshift64*, from a fixed seed, so a failure repeats.
struct Draw(u64);
impl Draw {
    fn next(&mut self, below: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 33) as usize % below
    }
}

#[test]
fn any_bytes() {
    let saved = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../test/fixtures/receipt-mints-2026-12-26.json")).expect("a saved receipt");
    let genuine = read(&saved).expect("JSON");
    let mut text = String::new();
    tickerz_verify::json::line(genuine.get("receipt").expect("a receipt"), &mut text);
    let whole = format!("{{\"offline\":true,\"receipt\":{text}}}").into_bytes();
    let ok = |a: &[u8]| read(a).and_then(|v| v.get("ok").cloned()) == Some(Json::Bool(true));
    assert!(ok(&ask(&whole)));
    let mut draw = Draw(20_261_230);
    for _ in 0..20_000 {
        let mut bytes = whole.clone();
        for _ in 0..=draw.next(3) {
            let at = draw.next(bytes.len());
            match draw.next(4) {
                0 => bytes[at] = draw.next(256) as u8,
                1 => bytes[at] ^= 1 << draw.next(8),
                2 => drop(bytes.drain(at..(at + draw.next(40)).min(bytes.len()))),
                _ => bytes.truncate(at.max(1)),
            }
        }
        let answer = ask(&bytes);
        assert!(answer == b"null" || read(&answer).is_some());
        // Accepted, so what was signed is still what was signed.
        if ok(&answer) {
            let r = read(&bytes).expect("it was read");
            for part in [&["receipt", "value", "scaled"][..], &["receipt", "subject", "ticker"], &["receipt", "subject", "period"], &["receipt", "value", "unit"]] {
                assert_eq!(r.at(part), genuine.at(part), "{part:?}");
            }
        }
    }
}
