//! A Tickerz signed report (tickerz-report/1), rebuilt from its fields.
//!
//! Tickerz signs the sha256 of a report's canonical JSON: keys sorted at every depth, no whitespace, integers only. The
//! caller sends the fields. The program writes the text again and hashes it, so nothing here parses JSON, and the words
//! every report repeats never travel in the transaction: a report of 864 bytes takes about 500.
//!
//! One text has one set of fields. No string sent may hold a quote or a backslash, so everything before `sources` reads
//! one way from the front, and everything after it reads one way from the last byte back. What is left between is
//! `sources`, which the program passes through without reading. So a signature on the text is a signature on the fields.
//! The whole text is ASCII with no control character, and at most `MAX` bytes: the same reports the EVM contracts take.
//!
//! The schema also has room for a ticker someone launched (`kind: "launch"`). Tickerz has signed none. The program
//! writes `"index"`, so one could never be filed here beside an index of the same name.
use crate::{NumbersError, PUBLISHER_TEXT};
use anchor_lang::prelude::*;

pub const PROVISIONAL: u8 = 0;
pub const FINAL: u8 = 1;
pub const CORRECTED: u8 = 2;

const STATUS: [&str; 3] = ["provisional", "final", "corrected"];
const CADENCE: [&str; 4] = ["hour", "day", "week", "month"];
/// The first millisecond of the year 10000, which the text has no room for.
const YEAR_10000_MS: u64 = 253_402_300_800_000;
/// The longest report. Real ones are under 1,500 bytes, and one this long still fits a version 1 transaction.
const MAX: usize = 3072;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub ticker: String,
    pub rule_hash: [u8; 32],
    pub rule_version: u32,
    /// UTC seconds.
    pub period_start: u64,
    /// The period as the report writes it: 2026-11-21.
    pub period: String,
    /// value / 10^decimals, in `unit`.
    pub value: i64,
    pub decimals: u8,
    pub unit: String,
    /// 0 provisional, 1 final, 2 corrected.
    pub status: u8,
    /// The report this one finalizes or corrects, 0 on a provisional one.
    pub replaces: [u8; 32],
    /// 0 hour, 1 day, 2 week, 3 month.
    pub cadence: u8,
    pub settleable: bool,
    /// UTC milliseconds.
    pub published_ms: u64,
    pub agreement: String,
    /// The text between `"sources":[` and the `]` that closes it.
    pub sources: Vec<u8>,
}

impl Report {
    /// The pieces of the canonical text, in order.
    pub fn text(&self) -> Result<Vec<u8>> {
        require!(is_ticker(&self.ticker), NumbersError::NotAReport);
        require!(plain(&self.period) && plain(&self.agreement) && plain(&self.unit), NumbersError::NotAReport);
        require!(self.decimals <= 12 && self.published_ms < YEAR_10000_MS, NumbersError::NotAReport);
        // A period start past the largest i64 is no time, and every reader keeps it as one.
        require!(i64::try_from(self.period_start).is_ok(), NumbersError::NotAReport);
        require!((self.status == PROVISIONAL) == (self.replaces == [0; 32]), NumbersError::NotAReport);
        require!(self.rule_hash != [0; 32] && self.sources.iter().all(|&c| ascii(c)), NumbersError::NotAReport);
        let status = STATUS.get(self.status as usize).ok_or(NumbersError::NotAReport)?;
        let cadence = CADENCE.get(self.cadence as usize).ok_or(NumbersError::NotAReport)?;
        let named = |on: u8| if self.status == on { format!("\"{}\"", hex(&self.replaces)) } else { "null".into() };

        let mut t = String::with_capacity(620 + self.sources.len());
        t += "{\"agreement\":\"";
        t += &self.agreement;
        t += "\",\"cadence\":\"";
        t += cadence;
        t += "\",\"corrects\":";
        t += &named(CORRECTED);
        t += ",\"decimals\":";
        t += &self.decimals.to_string();
        t += ",\"finalizes\":";
        t += &named(FINAL);
        t += ",\"kind\":\"index\",\"period\":\"";
        t += &self.period;
        t += "\",\"period_start\":";
        t += &self.period_start.to_string();
        t += ",\"published_at\":\"";
        t += &iso(self.published_ms);
        t += "\",\"publisher\":\"";
        t += PUBLISHER_TEXT;
        t += "\",\"rule\":{\"hash\":\"";
        t += &hex(&self.rule_hash);
        t += "\",\"version\":";
        t += &self.rule_version.to_string();
        t += "},\"schema\":\"tickerz-report/1\",\"settleable\":";
        t += if self.settleable { "true" } else { "false" };
        t += ",\"sources\":[";
        let mut t = t.into_bytes();
        t.extend_from_slice(&self.sources);
        t.extend_from_slice(b"],\"status\":\"");
        t.extend_from_slice(status.as_bytes());
        t.extend_from_slice(b"\",\"ticker\":\"");
        t.extend_from_slice(self.ticker.as_bytes());
        t.extend_from_slice(b"\",\"unit\":\"");
        t.extend_from_slice(self.unit.as_bytes());
        t.extend_from_slice(b"\",\"value\":\"");
        t.extend_from_slice(self.value.to_string().as_bytes());
        t.extend_from_slice(b"\"}");
        require!(t.len() <= MAX, NumbersError::NotAReport);
        Ok(t)
    }

    pub fn published_at(&self) -> i64 {
        (self.published_ms / 1000) as i64
    }
}

/// 2 to 20 capital letters, digits and dots.
pub fn is_ticker(s: &str) -> bool {
    (2..=20).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'.')
}

/// Text that stands in a JSON string as it is.
fn plain(s: &str) -> bool {
    s.bytes().all(|c| ascii(c) && c != b'"' && c != b'\\')
}

fn ascii(c: u8) -> bool {
    (0x20..0x80).contains(&c)
}

fn hex(b: &[u8; 32]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    b.iter().flat_map(|c| [DIGITS[(c >> 4) as usize] as char, DIGITS[(c & 15) as usize] as char]).collect()
}

/// 2026-12-02T15:10:12.582Z. Days to a date: Howard Hinnant, chrono-compatible low-level date algorithms.
fn iso(ms: u64) -> String {
    let (days, ms) = (ms / 86_400_000, ms % 86_400_000);
    let z = days + 719_468;
    let (era, doe) = (z / 146_097, z % 146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + u64::from(m <= 2);
    let two = |n: u64| [b'0' + (n / 10) as u8, b'0' + (n % 10) as u8];
    let mut t = String::with_capacity(24);
    for (n, after) in [(y / 100, ""), (y % 100, "-"), (m, "-"), (d, "T"), (ms / 3_600_000, ":"), (ms / 60_000 % 60, ":"), (ms / 1000 % 60, ".")] {
        t.extend(two(n).map(char::from));
        t += after;
    }
    t.push((b'0' + (ms / 100 % 10) as u8) as char);
    t.extend(two(ms % 100).map(char::from));
    t.push('Z');
    t
}
