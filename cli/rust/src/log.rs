//! The signature log (signatures/ in tickerzhq/tickerz-open): every Ed25519 signature on a Tickerz number, one a line,
//! each file naming the one before it. src/signature-log.ts has the format in full.

use crate::receipt::{COSIGN_PREFIX, base58, PUBLISHER, RECOUNT_KEYS, REPORT_PREFIX, sha, signed};
use std::collections::HashSet;

pub const HEAD: &str = "tickerz-signature-log-v1";

/// One file read back: the SHA-256 of the file before it, and its lines.
pub struct File<'a> {
    pub previous: Option<&'a str>,
    pub lines: Vec<&'a str>,
}

/// Reads one file. The error is what is wrong with it.
pub fn parse<'a>(name: &str, text: &'a str) -> Result<File<'a>, String> {
    let bad = || "it is not written as the log is".to_string();
    let mut all = text.strip_suffix('\n').ok_or_else(bad)?.split('\n');
    let (head, at, previous) = (all.next(), all.next(), all.next());
    let at = at.and_then(|l| l.strip_prefix("at ")).ok_or_else(bad)?;
    let previous = previous.and_then(|l| l.strip_prefix("previous ")).ok_or_else(bad)?;
    let lines: Vec<&str> = all.collect();
    if head != Some(HEAD) || format!("{}.txt", at.replace(':', "-")) != name || lines.is_empty() {
        return Err(bad());
    }
    if lines.windows(2).any(|w| w[0] >= w[1]) {
        return Err("its lines are not in order, or one is there twice".into());
    }
    Ok(File { previous: (previous != "none").then_some(previous), lines })
}

/// What a line signs and who signed it, or None when it is not a line of the log.
fn who(line: &str) -> Option<&str> {
    line.rsplit_once(' ').map(|(who, _)| who)
}

/// Whether a line is a good signature by a key the log may hold.
pub fn good(line: &str) -> bool {
    let parts: Vec<&str> = line.split(' ').collect();
    let [kind, hash, by, signature] = parts[..] else { return false };
    let prefix = match kind {
        "publisher" if by == PUBLISHER => REPORT_PREFIX,
        "recount" if RECOUNT_KEYS.contains(&by) => COSIGN_PREFIX,
        _ => return false,
    };
    // One whose first half is the point of order 1 passes the check here and not in the contracts.
    signature.len() <= 88 && !of_nothing(signature.as_bytes()) && signed(prefix, hash.as_bytes(), by.as_bytes(), signature.as_bytes())
}
fn of_nothing(signature: &[u8]) -> bool {
    base58::<64>(signature).is_some_and(|s| s[0] == 1 && s[1..32].iter().all(|b| *b == 0))
}

/// What is wrong with the order of the files, given by name and text, oldest first: each names the one before it, and no
/// signature is there twice.
pub fn chain(files: &[(&str, &str, &File)]) -> Result<(), String> {
    let mut seen = HashSet::new();
    let mut before: Option<String> = None;
    for (name, text, file) in files {
        if file.previous.map(str::to_string) != before {
            return Err(format!("{name} does not follow the file before it"));
        }
        if let Some(line) = file.lines.iter().find(|l| !seen.insert(who(l))) {
            return Err(format!("{name} repeats a signature: {}", who(line).unwrap_or_default()));
        }
        before = Some(sha(text.as_bytes()));
    }
    Ok(())
}
