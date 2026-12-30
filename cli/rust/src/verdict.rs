// Written by cli/rust/tock.sh from verdict.tock (sha256 8723cfd0da0820b84ba35af31055dc6e255625c527178ceef0997e19eb961d79). Do not edit.

/// What one check came to. A check that could not run is `Skip`, never `Pass`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Pass,
    Fail,
    Skip,
}
/// Whether a check by this name ran and every one so named passed. One that never ran did not pass.
pub fn met(checks: &[(&str, Status)], name: &str) -> bool {
    let mut ran = false;
    for (id, status) in checks {
        if *id == name {
            if *status != Status::Pass {
                return false;
            }
            ran = true;
        }
    }
    ran
}
/// Accepted: no check failed, the publisher's signature passed, and so did every check the caller needs.
pub fn accepted(checks: &[(&str, Status)], needed: &[&str]) -> bool {
    checks.iter().all(|(_, status)| *status != Status::Fail) && met(checks, "signature")
        && needed.iter().all(|name| met(checks, name))
}
/// Held by Bitcoin: accepted, a block that was read holds the digest, and what was stamped is its digest. `shown` names
/// the checks that show Tickerz made it and that it holds this very number. They differ by kind of receipt, and an
/// empty list shows nothing.
pub fn anchored(checks: &[(&str, Status)], needed: &[&str], shown: &[&str]) -> bool {
    accepted(checks, needed) && met(checks, "bitcoin_stamp")
        && met(checks, "seal_digest") && !shown.is_empty()
        && shown.iter().all(|name| met(checks, name))
}
/// How many zero bits a block's hash must start with. Every block mined since late 2021 has at least this many.
pub const WORK_BITS: u32 = 76;
/// Whether a block hash, in the order Bitcoin prints it, shows that much work.
pub fn mined(id: &[u8; 32]) -> bool {
    let mut zeros = 0;
    for byte in id {
        zeros += byte.leading_zeros();
        if *byte != 0 {
            break;
        }
    }
    zeros >= WORK_BITS
}
/// Whether a day's seal can never be on GitHub. A day that has not begun has none, and one still missing four days
/// after it began is not late. `seconds` counts from the start of the day.
pub fn never_sealed(seconds: i64, missing: bool) -> bool {
    seconds < 0 || (missing && seconds > 4 * 86_400)
}
