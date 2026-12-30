//! verdict.tock on every case there is: five checks, each absent or in one of its three states and named once or twice,
//! against what the rule says in words. And verdict.rs is what tock made of the file it names.

use sha2::{Digest, Sha256};
use tickerz_verify::verdict::{Status, accepted, anchored, met, mined, never_sealed};

const STATES: [Option<Status>; 4] = [None, Some(Status::Pass), Some(Status::Fail), Some(Status::Skip)];

#[test]
fn every_case() {
    // The signature, the stamp, the digest, what shows the entry, and a check nobody asked about, seen twice.
    let ids = ["signature", "bitcoin_stamp", "seal_digest", "seal_entry", "vintage", "vintage"];
    let mut held = 0;
    for case in 0..4usize.pow(6) {
        let state = |i: usize| STATES[case / 4usize.pow(i as u32) % 4];
        let checks: Vec<(&str, Status)> = (0..6).filter_map(|i| Some((ids[i], state(i)?))).collect();
        let failed = (0..6).any(|i| state(i) == Some(Status::Fail));
        let passed = |i: usize| state(i) == Some(Status::Pass);
        let vintage = [state(4), state(5)].iter().flatten().all(|s| *s == Status::Pass) && (state(4).is_some() || state(5).is_some());
        assert_eq!(met(&checks, "vintage"), vintage, "{checks:?}");
        assert_eq!(accepted(&checks, &[]), !failed && passed(0), "{checks:?}");
        assert_eq!(accepted(&checks, &["vintage"]), !failed && passed(0) && vintage, "{checks:?}");
        assert!(!accepted(&checks, &["never_run"]));
        assert_eq!(anchored(&checks, &[], &["seal_entry"]), !failed && passed(0) && passed(1) && passed(2) && passed(3), "{checks:?}");
        assert_eq!(anchored(&checks, &["vintage"], &["seal_entry"]), !failed && passed(0) && passed(1) && passed(2) && passed(3) && vintage, "{checks:?}");
        assert!(!anchored(&checks, &[], &[]) && !anchored(&checks, &[], &["seal_entry", "never_run"]));
        held += usize::from(anchored(&checks, &[], &["seal_entry"]));
    }
    // Each of the last two may be absent, passed or skipped.
    assert_eq!(held, 9);
}

#[test]
fn work() {
    for bits in 0..=256usize {
        let mut id = [0xff; 32];
        for i in 0..bits {
            id[i / 8] &= !(0x80 >> (i % 8));
        }
        assert_eq!(mined(&id), bits >= 76, "{bits} zero bits");
    }
}

#[test]
fn seals() {
    const DAY: i64 = 86_400;
    for (seconds, missing, never) in [(-1, false, true), (0, false, false), (0, true, false), (4 * DAY, true, false), (4 * DAY + 1, true, true), (4 * DAY + 1, false, false)] {
        assert_eq!(never_sealed(seconds, missing), never, "{seconds} {missing}");
    }
}

#[test]
fn made_by_tock() {
    let (source, made) = (include_bytes!("../src/verdict.tock"), include_str!("../src/verdict.rs"));
    let hash: String = Sha256::digest(source).iter().map(|b| format!("{b:02x}")).collect();
    assert!(made.starts_with(&format!("// Written by cli/rust/tock.sh from verdict.tock (sha256 {hash})")), "run cli/rust/tock.sh");
}
