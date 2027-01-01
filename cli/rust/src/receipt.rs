//! The checks of a receipt (schema tickerz-receipt/2, https://tickerz.com/spec). It gives the answer the Node and
//! Python packages and src/receipt.ts give, check by check and word for word: test/cliReceipt.test.ts compares all four.

use crate::json::{Json, Text, alike, canonical, number, read, same};
use crate::ots;
use crate::verdict::{Status, accepted, anchored, mined, never_sealed};
use Status::{Fail, Pass, Skip};
use ed25519_dalek::Verifier;
use sha2::{Digest, Sha256};

pub const SCHEMA: &str = "tickerz-receipt/2";
/// The key that signs every number. Also at https://tickerz.com/.well-known/tickerz-signer.json.
pub const PUBLISHER: &str = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
/// SHA-256 of the publisher's ML-DSA-65 key.
pub const PQ_KEYS: [&str; 1] = ["d3d457fcf7cd83ed13a9654de4ea05c77ba78651b603b568675c54429c0c563f"];
/// SHA-256 of the ML-DSA-65 key that signs a factory close.
pub const CLOSE_KEY: &str = "c215a5f13466db6c07e299bad094ddff023ec57f63da21133fc8965deeae920a";
/// The public recount in tickerzhq/tickerz-open.
pub const RECOUNT_KEYS: [&str; 1] = ["7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3"];
/// Indexes a seal holds under another name. The bare name in a seal is a retired index.
pub const SEALED_UNDER: [(&str, &str); 3] = [("GOON", "GOON.CRUX"), ("TILT", "TILT.NY"), ("MODELS", "MODELS.OR")];

pub const REPORT_PREFIX: &str = "tickerz-report-v1:";
pub const COSIGN_PREFIX: &str = "tickerz-cosign-v1:";
const FORECAST_PREFIX: &str = "tickerz-virgil-receipt-v1:";
const CLOSE_CONTEXT: &str = "tickerz-factory-close-v1";
/// More than anyone has given. A longer list is refused before any of it is checked.
const MOST_COSIGNATURES: usize = 16;
const STATUSES: [&str; 5] = ["provisional", "final", "corrected", "counted", "forecast"];

#[derive(Clone, Debug, PartialEq)]
pub struct Check {
    pub id: &'static str,
    pub status: Status,
    pub detail: String,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Verdict {
    pub ok: bool,
    /// A Bitcoin block that was read holds the number. Only `confirm` sets it.
    pub anchored: bool,
    pub checks: Vec<Check>,
}
/// The copy of a daily seal on GitHub: its digest, `Never` when there should be one and is not, or `Unread`.
#[derive(Clone, Debug, PartialEq)]
pub enum Mirror {
    Digest(String),
    Never,
    Unread,
}
#[derive(Clone, Debug, Default)]
pub struct Options {
    /// Checks that must pass, by id. Without it a receipt with a part taken out can still be ok.
    pub require: Vec<String>,
    /// Whether the public recount's key counts.
    pub recount: bool,
    /// The rule hash you expect, from a copy you trust.
    pub rule_hash: Option<String>,
    /// The SHA-256 of the key a factory close must be signed by. Default: Tickerz's.
    pub close_key: Option<String>,
    pub mirror: Option<Mirror>,
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
pub fn unhex(s: &[u8]) -> Option<Vec<u8>> {
    let d = |c: u8| (c as char).to_digit(16).map(|x| x as u8);
    if s.len() % 2 == 1 { None } else { s.chunks(2).map(|p| Some(d(p[0])? << 4 | d(p[1])?)).collect() }
}
fn hash32(s: &[u8]) -> Option<[u8; 32]> {
    (s.len() == 64 && s.iter().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))).then(|| unhex(s)?.try_into().ok()).flatten()
}
fn hex64(v: Option<&Json>) -> bool {
    v.and_then(Json::text).is_some_and(|t| hash32(&t.0).is_some())
}
pub fn sha(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}
fn sha_text(t: &Text) -> String {
    sha(&t.utf8())
}
fn hash_of(v: &Json) -> Option<String> {
    canonical(v).map(|b| sha(&b))
}

/// Base64 as Node reads it: other characters are skipped and "=" ends it.
fn loose64(s: &[u8]) -> Vec<u8> {
    let digits = s.iter().take_while(|c| **c != b'=').filter_map(|c| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    });
    let (mut out, mut bits, mut n) = (Vec::with_capacity(s.len() * 3 / 4), 0u32, 0);
    for d in digits {
        bits = bits << 6 | u32::from(d);
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((bits >> n) as u8);
            bits &= (1 << n) - 1;
        }
    }
    out
}
/// Base64 with nothing else in it.
fn strict64(s: &[u8]) -> Option<Vec<u8>> {
    let body = s.strip_suffix(b"==").or_else(|| s.strip_suffix(b"=")).unwrap_or(s);
    (s.len() % 4 == 0 && body.iter().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/'))).then(|| loose64(s))
}

/// Base58 of an exact size, or None.
pub fn base58<const N: usize>(s: &[u8]) -> Option<[u8; N]> {
    const ALPHABET: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let mut out = vec![0u8; 0];
    for c in s {
        let mut carry = ALPHABET.iter().position(|x| x == c)?;
        for byte in &mut out {
            carry += usize::from(*byte) * 58;
            *byte = carry as u8;
            carry >>= 8;
        }
        while carry > 0 {
            out.push(carry as u8);
            carry >>= 8;
        }
    }
    out.extend(s.iter().take_while(|c| **c == b'1').map(|_| 0));
    out.reverse();
    out.try_into().ok()
}

/// Whether `signature` is the Ed25519 signature of the prefix and the hash's 32 bytes, by the key `by`. Text in base58.
pub fn signed(prefix: &str, hash: &[u8], by: &[u8], signature: &[u8]) -> bool {
    (|| {
        if by.len() > 50 || signature.len() > 100 {
            return None;
        }
        Some(ed25519(&base58(by)?, &[prefix.as_bytes(), &hash32(hash)?].concat(), &base58(signature)?))
    })() == Some(true)
}

/// Whether an Ed25519 signature is good, by the same rule as OpenSSL: every case in cli/fixtures/ed25519-wycheproof.json.
pub fn ed25519(key: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool {
    let sig = ed25519_dalek::Signature::from_bytes(signature);
    ed25519_dalek::VerifyingKey::from_bytes(key).is_ok_and(|key| key.verify(message, &sig).is_ok())
}
fn signed_by(hash: Option<&Json>, sig: Option<&Json>, prefix: &str) -> bool {
    let part = |k| sig.and_then(|s| s.get(k)).and_then(Json::text);
    matches!((hash.and_then(Json::text), part("by"), part("signature")), (Some(h), Some(by), Some(s)) if signed(prefix, &h.0, &by.0, &s.0))
}

/// Whether an ML-DSA-65 signature is good (FIPS 204).
pub fn ml_dsa(key: &[u8], message: &[u8], signature: &[u8], context: &[u8]) -> bool {
    (|| {
        let key = ml_dsa::VerifyingKey::<ml_dsa::MlDsa65>::decode(&key.try_into().ok()?);
        let sig = ml_dsa::Signature::<ml_dsa::MlDsa65>::try_from(signature).ok()?;
        Some(key.verify_with_context(message, context, &sig))
    })() == Some(true)
}
/// Whether the ML-DSA-65 signature is the publisher's. None when there is none.
fn pq_signed(pq: Option<&Json>, hash: Option<&Json>, prefix: &str) -> Option<bool> {
    let pq = pq.filter(|v| match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Num(n) => *n != 0.0,
        Json::Str(s) => !s.0.is_empty(),
        _ => true,
    })?;
    let good = || {
        let part = |k| pq.get(k).and_then(Json::text);
        let key = strict64(&part("public_key")?.0)?;
        if !part("scheme")?.is("ml-dsa-65") || !PQ_KEYS.contains(&sha(&key).as_str()) {
            return None;
        }
        let message = [prefix.as_bytes(), &hash32(&hash?.text()?.0)?].concat();
        Some(ml_dsa(&key, &message, &strict64(&part("signature")?.0)?, b""))
    };
    Some(good() == Some(true))
}

/// 4.2 at 1 decimal is "42". Rounds half away from zero, as the rulebook does.
pub fn scaled(value: f64, decimals: u32) -> Option<String> {
    let x = value.abs() * 10f64.powi(decimals as i32);
    if !x.is_finite() {
        return None;
    }
    // To 15 digits first, a half going up, as JavaScript's toPrecision does. Sixty digits hold every double this near a half.
    let s = format!("{x:.60e}");
    let (digits, exp) = s.split_once('e')?;
    let all: Vec<u8> = digits.bytes().filter(u8::is_ascii_digit).collect();
    let mut lead: u64 = std::str::from_utf8(&all[..15]).ok()?.parse().ok()?;
    lead += u64::from(all[15] >= b'5');
    let y: f64 = format!("{lead}e{}", exp.parse::<i32>().ok()? - 14).parse().ok()?;
    let n = if y - y.floor() >= 0.5 { y.floor() + 1.0 } else { y.floor() };
    (n <= 9_007_199_254_740_991.0).then(|| if n > 0.0 && value < 0.0 { format!("-{n}") } else { format!("{n}") })
}

// The parts a receipt must have.

fn text_or_null(v: Option<&Json>) -> bool {
    matches!(v, Some(Json::Null | Json::Str(_)))
}
fn int_or_null(v: Option<&Json>) -> bool {
    matches!(v, Some(Json::Null)) || v.is_some_and(|v| v.int().is_some())
}
fn is_text(v: Option<&Json>) -> bool {
    v.and_then(Json::text).is_some_and(|t| !t.0.is_empty())
}
fn is_str(v: Option<&Json>) -> bool {
    v.is_some_and(|v| v.text().is_some())
}
fn is_obj(v: Option<&Json>) -> bool {
    v.is_some_and(Json::is_obj)
}
fn is_null(v: Option<&Json>) -> bool {
    v == Some(&Json::Null)
}
fn is_sealed(v: &Json) -> bool {
    v.is_obj() && is_text(v.get("seal_day")) && is_str(v.get("seal_digest_sha256")) && v.get("value").is_some_and(|v| v.num().is_some())
}
fn is_signature(v: &Json) -> bool {
    is_str(v.get("by")) && is_str(v.get("signature"))
}
/// A whole number of up to 19 digits, as a receipt writes one.
pub fn is_scaled(v: Option<&Json>) -> bool {
    v.and_then(Json::text).is_some_and(|t| {
        let d = t.0.strip_prefix(b"-").unwrap_or(&t.0);
        (1..=19).contains(&d.len()) && d.iter().all(u8::is_ascii_digit)
    })
}

/// The first part that is missing or malformed, or None. Nothing else is read before this passes.
pub fn shape_problem(r: Option<&Json>) -> Option<&'static str> {
    let Some(r) = r.filter(|r| r.is_obj()) else { return Some("the receipt") };
    let kind = r.get("kind");
    let is = |k: &str| kind.is_some_and(|v| v.is(k));
    if !r.get("schema").is_some_and(|v| v.is(SCHEMA)) {
        return Some("schema (this reads tickerz-receipt/2)");
    }
    if !["print", "forecast", "factory_count"].iter().any(|k| is(k)) {
        return Some("kind (this reads print, forecast, factory_count)");
    }
    let need = |good: bool, name: &'static str| if good { None } else { Some(name) };
    let (s, v, rule, vin, src, proof, a) = (r.get("subject"), r.get("value"), r.get("rule"), r.get("vintage"), r.get("source"), r.get("proof"), r.get("anchors"));
    let of = |o: Option<&Json>, k: &str| o.and_then(|o| o.get(k)).cloned();
    let (seal, fc) = (of(a, "seal"), of(a, "factory_close"));
    let (seal, fc) = (seal.as_ref(), fc.as_ref());
    let get = |o: Option<&'_ Json>, k: &str| -> Option<Json> { o.and_then(|o| o.get(k)).cloned() };
    let reads = get(src, "reads");
    need(["ticker", "period", "cadence"].iter().all(|k| is_text(s.and_then(|s| s.get(k)))), "subject")
        .or_else(|| need(is_scaled(get(v, "scaled").as_ref()) && is_str(get(v, "unit").as_ref()), "value"))
        .or_else(|| need(get(v, "decimals").and_then(|d| d.int()).is_some_and(|d| (0.0..=18.0).contains(&d)), "value.decimals"))
        .or_else(|| need(get(rule, "version").is_some_and(|v| v.int().is_some()) && hex64(get(rule, "hash").as_ref()), "rule"))
        .or_else(|| {
            let known = get(vin, "status").is_some_and(|x| STATUSES.iter().any(|k| x.is(k)));
            let counted = get(vin, "revisions").and_then(|d| d.int()).is_some_and(|d| d >= 0.0);
            need(known && counted && text_or_null(get(vin, "corrects").as_ref()) && text_or_null(get(vin, "finalizes").as_ref()), "vintage")
        })
        .or_else(|| need(get(vin, "first_published").is_some_and(|x| x == Json::Null || is_sealed(&x)), "vintage.first_published"))
        .or_else(|| need(get(vin, "first_recorded").is_some_and(|x| x == Json::Null || is_sealed(&x)), "vintage.first_recorded"))
        .or_else(|| need(reads.as_ref().is_some_and(|x| x.list().is_some()) && text_or_null(get(src, "run_root").as_ref()) && text_or_null(get(src, "recount").as_ref()), "source"))
        .or_else(|| need(reads.as_ref().and_then(Json::list)?.iter().all(|x| is_text(x.get("provider")) && is_str(x.get("snapshot_sha256"))), "source.reads"))
        .or_else(|| need(get(src, "tls").is_none_or(|t| is("print") && t.is_obj()), "source.tls"))
        .or_else(|| need(is_obj(proof), "proof"))
        .or_else(|| {
            if is("print") {
                envelope_problem(get(proof, "envelope").as_ref())
            } else if is("forecast") {
                let v = get(proof, "virgil");
                let good = |v: &Json| is_obj(v.get("receipt")) && is_str(v.get("hash")) && is_obj(v.get("signature")) && is_obj(v.at(&["receipt", "output"])) && is_obj(v.at(&["receipt", "inputs"]));
                need(v.as_ref().is_some_and(good), "proof.virgil")
            } else {
                need(get(proof, "factory").as_ref().is_some_and(good_factory), "proof.factory")
            }
        })
        .or_else(|| need(is_obj(a), "anchors"))
        .or_else(|| {
            let good = |s: &Json| is_text(s.get("day")) && is_str(s.get("digest_sha256")) && is_str(s.get("canonical_json")) && text_or_null(s.get("ots_proof_base64")) && int_or_null(s.get("bitcoin_height"));
            need(is_null(seal) || seal.is_some_and(good), "anchors.seal")
        })
        .or_else(|| need(seal.and_then(|s| s.get("forecasts")).is_none_or(|f| is("forecast") && f.text().is_some()), "anchors.seal.forecasts"))
        .or_else(|| {
            let good = |s: &Json| is_str(s.get("digest_sha256")) && text_or_null(s.get("opentimestamps")) && int_or_null(s.get("bitcoin_height"));
            need(is_null(fc) || fc.is_some_and(good), "anchors.factory_close")
        })
}

fn envelope_problem(env: Option<&Json>) -> Option<&'static str> {
    let whole = |e: &&Json| is_obj(e.get("report")) && is_str(e.get("hash")) && is_obj(e.get("signature")) && e.get("cosignatures").is_some_and(|c| c.list().is_some());
    let Some(env) = env.filter(whole) else { return Some("proof.envelope") };
    if env.get("signature_pq").is_some_and(|v| !v.is_obj()) {
        return Some("proof.envelope.signature_pq");
    }
    if env.get("provisional_at").is_some_and(|v| v.text().is_none()) {
        return Some("proof.envelope.provisional_at");
    }
    let cosignatures = env.get("cosignatures").and_then(Json::list).unwrap_or(&[]);
    if cosignatures.len() > MOST_COSIGNATURES || !cosignatures.iter().all(is_signature) {
        return Some("proof.envelope.cosignatures");
    }
    if env.get("final_cosignature").is_some_and(|v| !is_signature(v)) {
        return Some("proof.envelope.final_cosignature");
    }
    let sources = env.at(&["report", "sources"]).and_then(Json::list);
    if !sources.is_some_and(|s| s.iter().all(|x| is_str(x.get("snapshot_sha256")))) {
        return Some("proof.envelope.report.sources");
    }
    None
}
fn good_factory(f: &Json) -> bool {
    let step = |x: &Json| is_str(x.get("sibling")) && x.get("side").is_some_and(|s| s.is("left") || s.is("right"));
    is_str(f.get("canonical")) && f.get("pq").is_some_and(|p| *p == Json::Null || p.is_obj()) && is_obj(f.get("leaf")) && f.get("proof").and_then(Json::list).is_some_and(|p| p.iter().all(step))
}

// The checks.

struct Log(Vec<Check>);
impl Log {
    fn add(&mut self, id: &'static str, status: Status, detail: impl Into<String>) {
        self.0.push(Check { id, status, detail: detail.into() });
    }
    fn test(&mut self, id: &'static str, ok: bool, yes: &str, no: &str) {
        self.add(id, if ok { Pass } else { Fail }, if ok { yes } else { no });
    }
}
fn pairs(checks: &[Check]) -> Vec<(&str, Status)> {
    checks.iter().map(|c| (c.id, c.status)).collect()
}

/// The required checks that did not pass, each with why. One that was never made did not pass.
pub fn unmet(checks: &[Check], require: &[String]) -> Vec<String> {
    let mut seen = Vec::new();
    for id in require {
        if !seen.contains(&id) && !crate::verdict::met(&pairs(checks), id) {
            seen.push(id);
        }
    }
    let why = |id: &str| checks.iter().find(|c| c.id == id && c.status != Pass).map_or("no such check was run", |c| &c.detail);
    seen.iter().map(|id| format!("{id} ({})", why(id))).collect()
}

/// Every check that needs no network. None is a receipt that could not be read. Never panics, whatever it holds.
pub fn check(receipt: Option<&Json>, opts: &Options) -> Verdict {
    let mut log = Log(Vec::new());
    let bad = shape_problem(receipt);
    log.test("shape", bad.is_none(), "every part of the receipt is there", &format!("{} is missing or malformed", bad.unwrap_or_default()));
    if let (None, Some(r)) = (bad, receipt) {
        let get = |p: &[&str]| r.at(p);
        let is = |k: &str| get(&["kind"]).is_some_and(|v| v.is(k));
        let (seal, fc) = (get(&["anchors", "seal"]), get(&["anchors", "factory_close"]));
        if is("print") {
            check_print(r, opts, &mut log);
        } else {
            if is("forecast") { check_forecast(r, opts, &mut log) } else { check_factory(r, opts, &mut log) }
            let claims = get(&["source", "reads"]).and_then(Json::list).is_some_and(|x| !x.is_empty())
                || (is("forecast") && !(is_null(get(&["source", "run_root"])) && is_null(get(&["source", "recount"]))));
            log.test("sources_match", !claims, "the receipt claims no source its record does not sign", "the receipt claims a source its record does not sign");
            if !is_null(get(&["vintage", "first_recorded"])) {
                log.add("first_recorded", Fail, "only a print has a number first recorded in a seal");
            }
            if !is_null(get(&["vintage", "first_published"])) {
                log.add("first_published", Fail, "only a print has a number as first published");
            }
            let status = get(&["vintage", "status"]).and_then(Json::text).map(Text::show).unwrap_or_default();
            let fits = status == if is("forecast") { "forecast" } else { "counted" } && is_null(get(&["vintage", "corrects"])) && is_null(get(&["vintage", "finalizes"]));
            log.test("vintage", fits, &format!("status {status}"), "the status is not one this kind of receipt has");
        }
        let dated = is("print") || (is("forecast") && seal.is_some_and(|s| s.get("forecasts").is_some()));
        if (is_obj(seal) && !dated) || (is_obj(fc) && !is("factory_count")) {
            log.add("foreign_anchor", Fail, "the receipt carries a timestamp that does not hold this kind of number");
        }
        match &opts.rule_hash {
            Some(h) => log.test("rule_hash", get(&["rule", "hash"]).is_some_and(|v| v.is(h)), "the rule hash is the one you gave", "the rule hash is not the one you gave"),
            None => log.add("rule_hash", Skip, "no rule hash was given to compare"),
        }
    }
    let needed: Vec<&str> = opts.require.iter().map(String::as_str).collect();
    let ok = accepted(&pairs(&log.0), &needed);
    Verdict { ok, anchored: false, checks: log.0 }
}

/// Whether the provisional report the recount signed is this number: written again from this one, it has the hash the final names.
fn recount_is_of(env: &Json) -> bool {
    let Some(rep @ Json::Obj(parts)) = env.get("report") else { return false };
    let Some(target) = rep.get("finalizes").filter(|v| **v != Json::Null) else { return true };
    let Some(at @ Json::Str(_)) = env.get("provisional_at") else { return false };
    let mut parts = parts.clone();
    for (key, value) in [("status", Json::Str("provisional".into())), ("finalizes", Json::Null), ("published_at", at.clone())] {
        match parts.iter_mut().find(|(k, _)| k.is(key)) {
            Some(part) => part.1 = value,
            None => parts.push((key.into(), value)),
        }
    }
    hash_of(&Json::Obj(parts)).is_some_and(|h| target.is(&h))
}

fn check_print(r: &Json, opts: &Options, log: &mut Log) {
    let get = |p: &[&str]| r.at(p);
    let (Some(env), Some(rep)) = (get(&["proof", "envelope"]), get(&["proof", "envelope", "report"])) else { return };
    let hash = env.get("hash");
    let hash_ok = hash_of(rep).is_some_and(|h| hash.is_some_and(|v| v.is(&h)));
    log.test("report_hash", hash_ok, "the report hashes to its stated SHA-256", "the report does not hash to its stated SHA-256");
    let pq = if hash_ok { pq_signed(env.get("signature_pq"), hash, REPORT_PREFIX) } else { None };
    let ours = |v: Option<&Json>| v.is_some_and(|v| v.is(PUBLISHER));
    let fault = if !hash_ok {
        Some("hash_mismatch")
    } else if !ours(env.at(&["signature", "by"])) || !ours(rep.get("publisher")) {
        Some("not_the_publisher")
    } else if !signed_by(hash, env.get("signature"), REPORT_PREFIX) {
        Some("bad_signature")
    } else if pq == Some(false) {
        Some("bad_pq_signature")
    } else {
        None
    };
    let signed = fault.is_none();
    log.test("signature", signed, "the Tickerz publisher key signed the report (Ed25519)", &format!("refused: {}", fault.unwrap_or_default()));
    pq_line(signed && pq == Some(true), log);

    let tied = signed && recount_is_of(env);
    let target = rep.get("finalizes").filter(|v| **v != Json::Null).or(hash);
    let cosigs = env.get("cosignatures").and_then(Json::list).unwrap_or(&[]);
    let good: Vec<bool> = cosigs.iter().map(|c| signed && signed_by(target, Some(c), COSIGN_PREFIX)).collect();
    let known: Vec<String> = cosigs.iter().zip(&good).filter(|(c, good)| tied && **good && opts.recount && RECOUNT_KEYS.iter().any(|k| c.get("by").is_some_and(|b| b.is(k)))).filter_map(|(c, _)| Some(c.get("by")?.text()?.show())).collect();
    let last = env.get("final_cosignature");
    if signed && good.contains(&false) {
        log.add("cosignatures", Fail, "a co-signature on the report is not valid");
    } else if signed && last.is_some() && !(rep.get("status").is_some_and(|s| s.is("final")) && signed_by(hash, last, COSIGN_PREFIX)) {
        log.add("cosignatures", Fail, "the recount signature on the final report is not valid");
    } else if signed && !tied && env.get("provisional_at").is_some() {
        log.add("cosignatures", Fail, "the recount signature does not match this number");
    } else if signed && !tied && !cosigs.is_empty() {
        log.add("cosignatures", Skip, "no provisional_at, so the recount signature was not checked");
    } else if known.is_empty() {
        log.add("cosignatures", Skip, "no valid co-signature by a known recount key");
    } else {
        log.add("cosignatures", Pass, format!("co-signed by the public recount key {}", known.join(", ")));
    }

    let eq = |a: &[&str], b: &[&str]| same(rep.at(a), get(b));
    let fields = eq(&["ticker"], &["subject", "ticker"]) && eq(&["period"], &["subject", "period"]) && eq(&["cadence"], &["subject", "cadence"])
        && eq(&["value"], &["value", "scaled"]) && eq(&["decimals"], &["value", "decimals"]) && eq(&["unit"], &["value", "unit"])
        && eq(&["rule", "hash"], &["rule", "hash"]) && eq(&["rule", "version"], &["rule", "version"])
        && eq(&["status"], &["vintage", "status"]) && eq(&["corrects"], &["vintage", "corrects"]) && eq(&["finalizes"], &["vintage", "finalizes"]);
    log.test("fields_match", fields, "the number, unit, period, rule and status are the signed ones", "a field is not what the signed report says");
    let sources = matches!((rep.get("sources"), get(&["source", "reads"])), (Some(a), Some(b)) if alike(a, b)) && is_null(get(&["source", "run_root"])) && is_null(get(&["source", "recount"]));
    log.test("sources_match", sources, "the source reads and their hashes are the signed ones", "the source reads are not the signed ones, or the receipt adds a claim nobody signed");
    log.add("source_tls", Skip, if get(&["source", "tls"]).is_none() { "no TLS proof of the source on this receipt" } else { "the TLS proof is compared only by npm run receipt in tickerzhq/tickerz-open, which holds them" });
    if hash_ok {
        log.add("snapshots", Skip, "the raw source responses are not in the receipt, only their hashes");
    }

    let first = |k| get(&["vintage", k]).filter(|v| **v != Json::Null);
    let (recorded_as, published_as) = (first("first_recorded"), first("first_published"));
    let mut recorded = false;
    match get(&["anchors", "seal"]).filter(|s| s.is_obj()) {
        None => {
            log.add("anchor", Skip, "no daily seal on this receipt");
            if recorded_as.is_some() {
                log.add("first_recorded", Fail, "the receipt says a number was first recorded but holds no seal to show it");
            }
        }
        Some(seal) => {
            let (digest_ok, unmirrored) = check_seal(seal, opts, log);
            let mut test_recorded = |log: &mut Log, ok: bool, no: &str| {
                recorded = ok;
                if ok && unmirrored {
                    log.add("first_recorded", Skip, "the number first recorded is the one in this seal, but nothing here shows Tickerz made the seal");
                } else {
                    log.test("first_recorded", ok, "the number first recorded is the one in this seal, not revised by then", no);
                }
            };
            let (day, rows) = rows_of(seal);
            let row = rows.iter().find(|x| is_row_of(x, r)).filter(|_| digest_ok);
            if digest_ok && !same(seal.get("day"), day.as_ref()) {
                log.add("seal_entry", Fail, "the seal is for another day than its own text says");
            } else if let Some(row) = row {
                let value = row.get("value").and_then(Json::num).filter(|_| fields);
                if let Some(value) = value {
                    let places = get(&["value", "decimals"]).and_then(Json::int).unwrap_or(0.0) as u32;
                    let equal = scaled(value, places).is_some_and(|s| get(&["value", "scaled"]).is_some_and(|v| v.is(&s)));
                    log.add("seal_entry", if equal { Pass } else { Skip }, if equal { "the seal holds this number" } else { "the seal holds another number for this period; nothing here shows who changed it" });
                    if let Some(fr) = recorded_as {
                        let its = same(fr.get("seal_day"), day.as_ref()) && same(seal.get("day"), day.as_ref()) && same(fr.get("seal_digest_sha256"), seal.get("digest_sha256"))
                            && same(fr.get("value"), row.get("value")) && row.get("revisions") == Some(&Json::Num(0.0));
                        test_recorded(log, its, "the number first recorded is not the seal's, or the seal says it was revised");
                    }
                } else {
                    log.add("seal_entry", Skip, "no value to compare with the seal's row");
                    if recorded_as.is_some() {
                        test_recorded(log, false, "the number first recorded cannot be compared with the seal");
                    }
                }
                log.test("revisions", same(row.get("revisions"), get(&["vintage", "revisions"])), "the number of revisions is the seal's", "the number of revisions is not the seal's");
            } else {
                log.add("seal_entry", Fail, if digest_ok { "the seal has no row for this index and period" } else { "the seal is not its digest, so its rows show nothing" });
            }
            check_stamp(seal.get("digest_sha256"), seal.get("ots_proof_base64"), seal.get("bitcoin_height"), log);
        }
    }

    if let Some(fp) = published_as {
        if !recorded || !recorded_as.is_some_and(|fr| alike(fp, fr)) {
            log.add("first_published", Fail, "the number as first published is not the number first recorded");
        } else {
            log.add("first_published", Skip, "the seals before this one were not read, so nothing shows the period was recorded as it came out");
        }
    }
    let status = get(&["vintage", "status"]).and_then(Json::text).map(Text::show).unwrap_or_default();
    let names = |k, when: &str| if status == when { hex64(get(&["vintage", k])) } else { is_null(get(&["vintage", k])) };
    let agree = names("corrects", "corrected") && names("finalizes", "final") && status != "forecast" && status != "counted";
    log.test("vintage", agree, &format!("status {status} agrees with its report hashes"), "the status and the report it finalizes or corrects do not agree");
}

fn pq_line(good: bool, log: &mut Log) {
    log.add("pq_signature", if good { Pass } else { Skip }, if good { "the publisher's ML-DSA-65 key signed it too" } else { "no ML-DSA-65 signature was checked" });
}

fn rows_of(seal: &Json) -> (Option<Json>, Vec<Json>) {
    let doc = seal.get("canonical_json").and_then(Json::text).and_then(|t| read(&t.0));
    let rows = doc.as_ref().and_then(|d| d.get("rows")).and_then(Json::list).unwrap_or(&[]);
    (doc.as_ref().and_then(|d| d.get("day")).cloned(), rows.iter().filter(|x| is_str(x.get("ticker")) && is_str(x.get("period"))).cloned().collect())
}
/// Whether a row of a seal is for this receipt's index and period.
fn is_row_of(row: &Json, r: &Json) -> bool {
    let name = |v: Option<&Json>| v.and_then(Json::text).map(|t| t.show().to_uppercase()).unwrap_or_default();
    let t = name(row.get("ticker"));
    let t = match SEALED_UNDER.iter().find(|(now, sealed)| t == *now || t == *sealed) {
        Some((now, _)) if t == *now => format!("{t}.RETIRED"),
        Some((now, _)) => (*now).to_string(),
        None => t,
    };
    t == name(r.at(&["subject", "ticker"])) && same(row.get("period"), r.at(&["subject", "period"]))
}

/// A seal carries no signature, so its digest alone does not show Tickerz made it. The copy on GitHub does.
/// Gives whether the seal is its digest, and whether its copy could not be read.
fn check_seal(seal: &Json, opts: &Options, log: &mut Log) -> (bool, bool) {
    let digest = seal.get("digest_sha256");
    let is_digest = |d: &str| digest.is_some_and(|v| v.is(d));
    let digest_ok = hex64(digest) && seal.get("canonical_json").and_then(Json::text).is_some_and(|t| is_digest(&sha_text(t)));
    log.test("seal_digest", digest_ok, "the seal hashes to its digest", "the seal does not hash to its digest");
    let kept = match &opts.mirror {
        None => return (digest_ok, false),
        Some(Mirror::Unread) => {
            log.add("seal_mirrored", Skip, "the seal was not compared: tickerzhq/tickerz-open has no copy for that day yet, or it was not read");
            return (digest_ok, true);
        }
        Some(Mirror::Never) => "",
        Some(Mirror::Digest(d)) => d,
    };
    log.test("seal_mirrored", is_digest(kept), "the seal is the one kept in tickerzhq/tickerz-open", "the seal is not the one kept in tickerzhq/tickerz-open for its day");
    (digest_ok, false)
}

fn check_forecast(r: &Json, opts: &Options, log: &mut Log) {
    let get = |p: &[&str]| r.at(p);
    let (Some(v), Some(f)) = (get(&["proof", "virgil"]), get(&["proof", "virgil", "receipt"])) else { return };
    let hash = v.get("hash");
    let hash_ok = hash_of(f).is_some_and(|h| hash.is_some_and(|v| v.is(&h)));
    log.test("report_hash", hash_ok, "the forecast hashes to its stated SHA-256", "the forecast does not hash to its stated SHA-256");
    let pq = pq_signed(v.get("signature_pq"), hash, FORECAST_PREFIX);
    let ours = |v: Option<&Json>| v.is_some_and(|v| v.is(PUBLISHER));
    let signed = hash_ok && ours(f.get("publisher")) && ours(v.at(&["signature", "by"])) && signed_by(hash, v.get("signature"), FORECAST_PREFIX) && pq != Some(false);
    log.test("signature", signed, "the Tickerz publisher key signed the forecast (Ed25519)", "the forecast is not signed by the Tickerz publisher keys");
    pq_line(signed && pq == Some(true), log);
    let eq = |a: &[&str], b: &[&str]| same(f.at(a), get(b));
    let fields = eq(&["ticker"], &["subject", "ticker"]) && eq(&["period"], &["subject", "period"]) && eq(&["period_kind"], &["subject", "cadence"])
        && eq(&["output", "p50"], &["value", "scaled"]) && eq(&["output", "decimals"], &["value", "decimals"])
        && eq(&["inputs", "rule", "hash"], &["rule", "hash"]) && eq(&["inputs", "rule", "version"], &["rule", "version"])
        && get(&["vintage", "status"]).is_some_and(|s| s.is("forecast")) && get(&["vintage", "revisions"]) == Some(&Json::Num(0.0))
        && ["first_recorded", "first_published", "corrects", "finalizes"].iter().all(|k| is_null(get(&["vintage", k])));
    log.test("fields_match", fields, "the median, period and rule are the signed ones; the unit is not part of what was signed", "a field is not what the signed forecast says");
    let Some(seal) = get(&["anchors", "seal"]).filter(|s| s.get("forecasts").is_some()) else {
        return log.add("anchor", Skip, "no daily seal on this receipt, so nothing here dates the forecast");
    };
    let (digest_ok, _) = check_seal(seal, opts, log);
    let (day, rows) = rows_of(seal);
    let held = digest_ok && same(seal.get("day"), day.as_ref()) && holds_forecast(seal, f);
    log.test("forecast_sealed", held, "the file this seal stamps holds this forecast", "the seal does not stamp a file that holds this forecast");
    if !held {
        log.add("before_number", Skip, "no seal here holds the forecast, so nothing dates it");
    } else if rows.iter().any(|x| is_row_of(x, r)) {
        log.add("before_number", Fail, "a seal up to this one already holds the number");
    } else {
        log.add("before_number", Skip, "the seals up to this one were not read, so one of them may hold the number");
    }
    check_stamp(seal.get("digest_sha256"), seal.get("ots_proof_base64"), seal.get("bitcoin_height"), log);
}

/// Whether a seal stamps its forecasts file, once, and that file gives this forecast, once.
pub fn holds_forecast(seal: &Json, f: &Json) -> bool {
    (|| {
        let text = seal.get("forecasts")?.text()?.utf8();
        let doc = read(&seal.get("canonical_json")?.text()?.0)?;
        let mut stamps = doc.get("files")?.list()?.iter().filter(|x| x.get("name").is_some_and(|n| n.is("virgil-forecasts.json")));
        let (stamp, None) = (stamps.next()?, stamps.next()) else { return None };
        if !stamp.get("sha256")?.is(&sha(&text)) || stamp.get("bytes")?.num()? != text.len() as f64 {
            return None;
        }
        let file = read(&text)?;
        let all = file.get("forecasts")?.list()?;
        if !file.get("schema")?.is("tickerz-virgil-forecasts/1") || !all.iter().all(|x| is_str(x.get("ticker"))) || canonical(&file)? != text {
            return None;
        }
        let mut mine = all.iter().filter(|x| same(x.get("ticker"), f.get("ticker")));
        let (mine, None) = (mine.next()?, mine.next()) else { return None };
        let parts = ["ticker", "period", "period_kind", "inputs", "output"].iter().filter_map(|k| Some(((*k).into(), f.get(k)?.clone()))).collect();
        let whole = ["model", "model_version", "made_at"].iter().all(|k| same(file.get(k), f.get(k)));
        (alike(mine, &Json::Obj(parts)) && whole).then_some(())
    })()
    .is_some()
}

fn check_factory(r: &Json, opts: &Options, log: &mut Log) {
    let get = |p: &[&str]| r.at(p);
    let Some(f) = get(&["proof", "factory"]) else { return };
    let (Some(canonical), Some(leaf)) = (f.get("canonical").and_then(Json::text), f.get("leaf")) else { return };
    let doc = read(&canonical.0);
    let doc = |p: &[&str]| doc.as_ref().and_then(|d| d.at(p));
    let root = hash_of(leaf).map(|leaf| {
        f.get("proof").and_then(Json::list).unwrap_or(&[]).iter().fold(leaf, |h, s| {
            let sibling = s.get("sibling").and_then(Json::text).map(Text::utf8).unwrap_or_default();
            sha(&if s.get("side").is_some_and(|x| x.is("right")) { [h.as_bytes(), &sibling].concat() } else { [&sibling, h.as_bytes()].concat() })
        })
    });
    log.test("leaf_in_root", root.is_some_and(|h| doc(&["series_root"]).is_some_and(|v| v.is(&h))), "the count is in the signed close, by its inclusion proof", "the count is not in the signed close");
    let text = canonical.utf8();
    let signed = || {
        let part = |k| f.at(&["pq", k]).and_then(Json::text);
        let pin = opts.close_key.as_deref().unwrap_or(CLOSE_KEY);
        if !part("alg")?.is("ML-DSA-65") || !part("context")?.is(CLOSE_CONTEXT) || !part("message_sha256")?.is(&sha(&text)) || !part("public_key_sha256")?.is(pin) {
            return None;
        }
        let key = loose64(&part("public_key")?.0);
        hash32(pin.as_bytes())?;
        Some(sha(&key) == pin && ml_dsa(&key, &text, &loose64(&part("signature")?.0), CLOSE_CONTEXT.as_bytes()))
    };
    log.test("signature", signed() == Some(true), "the Tickerz company key signed the close (ML-DSA-65)", "the close is not signed by the Tickerz company key");
    let code = leaf.get("code").filter(|v| **v != Json::Null).or(leaf.get("id"));
    let fields = same(code, get(&["subject", "ticker"])) && same(leaf.get("period"), get(&["subject", "period"])) && get(&["subject", "cadence"]).is_some_and(|c| c.is("day"))
        && leaf.get("value").and_then(Json::num).is_some_and(|n| get(&["value", "scaled"]).is_some_and(|v| v.is(&number(n)))) && get(&["value", "decimals"]) == Some(&Json::Num(0.0))
        && get(&["value", "unit"]).is_some_and(|u| u.is("rows")) && same(leaf.get("rule_sha256"), get(&["rule", "hash"])) && get(&["rule", "version"]) == Some(&Json::Num(1.0))
        && get(&["vintage", "status"]).is_some_and(|s| s.is("counted")) && get(&["vintage", "revisions"]) == Some(&Json::Num(0.0)) && is_null(get(&["vintage", "corrects"])) && is_null(get(&["vintage", "finalizes"]));
    log.test("fields_match", fields, "the count, day and rule are the signed ones", "a field is not what the signed close says");
    log.test("recount", is_text(leaf.get("recount")) && same(get(&["source", "recount"]), leaf.get("recount")), "the query to count it again is the signed one", "the query to count it again is not the signed one");
    let (run, claimed) = (doc(&["run", "root"]).filter(|v| v.text().is_some()), get(&["source", "run_root"]));
    if run.is_none() && is_null(claimed) {
        log.add("run_root", Skip, "the close names no crawl run");
    } else {
        log.test("run_root", run.is_some() && same(run, claimed), "the crawl run is the signed one", "the crawl run is not the signed one");
    }
    let Some(stamp) = get(&["anchors", "factory_close"]).filter(|s| s.is_obj()) else {
        return log.add("anchor", Skip, "no timestamp of the close on this receipt");
    };
    log.test("seal_digest", stamp.get("digest_sha256").is_some_and(|d| d.is(&sha(&text))), "the timestamped digest is the signed close's", "the timestamped digest is not the signed close's");
    check_stamp(stamp.get("digest_sha256"), stamp.get("opentimestamps"), stamp.get("bitcoin_height"), log);
}

fn proof_of(proof: Option<&Json>) -> Option<Vec<u8>> {
    proof.and_then(Json::text).filter(|t| !t.0.is_empty()).map(|t| loose64(&t.0))
}

/// The proof must start from the digest and name the block the receipt names. `confirm` reads the block.
fn check_stamp(digest: Option<&Json>, proof: Option<&Json>, height: Option<&Json>, log: &mut Log) {
    let mut say = |s, d: String| log.add("bitcoin_stamp", s, d);
    let Some(proof) = proof_of(proof) else { return say(Skip, "no OpenTimestamps proof on this receipt".into()) };
    let Some(stamp) = ots::read(&proof) else { return say(Fail, "the OpenTimestamps proof cannot be read".into()) };
    if !digest.is_some_and(|d| d.is(&hex(&stamp.digest))) {
        return say(Fail, "the OpenTimestamps proof is for another digest".into());
    }
    let mut heights: Vec<u32> = stamp.blocks.iter().map(|b| b.0).collect();
    heights.sort_unstable();
    heights.dedup();
    if let Some(h) = height.and_then(Json::num).filter(|h| !heights.iter().any(|x| f64::from(*x) == *h)) {
        return say(Fail, format!("the receipt names Bitcoin block {} and the proof does not", number(h)));
    }
    if heights.is_empty() {
        return say(Skip, if stamp.pending { "the proof waits for a Bitcoin block" } else { "the proof names no Bitcoin block" }.into());
    }
    let named: Vec<String> = heights.iter().map(u32::to_string).collect();
    say(Skip, format!("the proof names Bitcoin block {}, which was not read", named.join(" and ")));
}

// The steps that use the network. The caller does the reading: this file opens no connection.

/// Public explorers, asked in this order until one answers with a real block. A block is read as its 80 byte header,
/// whose hash shows the work behind it, so an explorer is trusted only for which height that block has.
pub const EXPLORERS: [(&str, &str); 2] = [("blockstream.info", "https://blockstream.info/api"), ("mempool.space", "https://mempool.space/api")];
pub const MIRROR: &str = "https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/daily-proofs";
/// GETs a URL: the status and the body, or why nothing answered.
pub type Get<'a> = &'a mut dyn FnMut(&str) -> Result<(u16, Vec<u8>), String>;

/// Days from 1970-01-01 to a date, or None when there is no such date.
pub fn day_number(day: &str) -> Option<i64> {
    let b = day.as_bytes();
    if b.len() != 10 || !b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() }) {
        return None;
    }
    let n = |a: usize, z: usize| day[a..z].parse::<i64>().ok();
    let (y, m, d) = (n(0, 4)?, n(5, 7)?, n(8, 10)?);
    let (yy, mm) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * yy + yy.div_euclid(4) - yy.div_euclid(100) + yy.div_euclid(400) + (153 * mm + 2) / 5 + d - 719_469;
    ((1..=12).contains(&m) && d >= 1 && date(days) == (y, m, d)).then_some(days)
}
/// The date a number of days after 1970-01-01.
fn date(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

/// The digest of that day's seal as tickerzhq/tickerz-open keeps it on GitHub, worked out from its text.
pub fn read_mirror(day: &str, now: i64, get: Get) -> Mirror {
    let Some(age) = day_number(day).map(|d| now - d * 86_400).filter(|age| *age <= now && !never_sealed(*age, false)) else { return Mirror::Never };
    match get(&format!("{MIRROR}/{day}.json")) {
        Err(_) => Mirror::Unread,
        Ok((404, _)) if never_sealed(age, true) => Mirror::Never,
        Ok((200, body)) => match read(&body) {
            None => Mirror::Unread,
            Some(doc) => doc.get("canonical_json").and_then(Json::text).map_or(Mirror::Never, |t| Mirror::Digest(sha_text(t))),
        },
        Ok(_) => Mirror::Unread,
    }
}

/// The Merkle root and time in a block's 80 byte header. None unless its hash is the id and shows the work of a real block.
pub fn read_header(id: &[u8; 32], header: &[u8]) -> Option<([u8; 32], u32)> {
    let mut hash: [u8; 32] = Sha256::digest(Sha256::digest(header)).into();
    hash.reverse();
    if header.len() != 80 || hash != *id || !mined(id) {
        return None;
    }
    Some((header[36..68].try_into().ok()?, u32::from_le_bytes(header[68..72].try_into().ok()?)))
}

fn read_block(height: u32, get: Get) -> Result<([u8; 32], u32, &'static str), String> {
    let mut failed = Vec::new();
    for (name, at) in EXPLORERS {
        let mut ask = |path: String| match get(&format!("{at}/{path}")) {
            Ok((200, body)) => Ok(String::from_utf8_lossy(&body).trim_matches([' ', '\t', '\r', '\n']).to_string()),
            Ok((status, _)) => Err(format!("answered {status}")),
            Err(e) => Err(e),
        };
        let mut found = || {
            let id = ask(format!("block-height/{height}"))?;
            let hash = hash32(id.as_bytes()).ok_or("gave no block hash")?;
            let text = ask(format!("block/{id}/header"))?;
            let lower = text.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'));
            let header = unhex(text.as_bytes()).filter(|h| lower && h.len() == 80).ok_or("gave no block header")?;
            read_header(&hash, &header).map(|(root, time)| (root, time, name)).ok_or_else(|| "gave a header that is not a Bitcoin block's".to_string())
        };
        match found() {
            Ok(b) => return Ok(b),
            Err(e) => failed.push(format!("{name}: {e}")),
        }
    }
    Err(failed.join("; "))
}

fn read_blocks(blocks: &[(u32, Vec<u8>)], get: Get) -> (Status, String) {
    let mut first: Option<(u32, u32, &str)> = None;
    for (height, msg) in blocks.iter().take(16) {
        match read_block(*height, get) {
            Err(e) => return (Skip, format!("the Bitcoin block could not be read ({e})")),
            Ok((root, ..)) if msg != &root => return (Fail, "the Bitcoin block does not hold the digest".into()),
            Ok((_, time, name)) => first = Some(first.map_or((time, *height, name), |f| f.min((time, *height, name)))),
        }
    }
    let (time, height, name) = first.unwrap_or_default();
    let ((y, m, d), s) = (date(i64::from(time) / 86_400), time % 86_400);
    (Pass, format!("Bitcoin block {height}, timed {y:04}-{m:02}-{d:02} {:02}:{:02} UTC, holds the digest (its number by {name})", s / 3600, s / 60 % 60))
}

/// `check`, then the two online steps: the seal against its copy on GitHub, and each Bitcoin block the proof names.
/// `now` is the time in seconds since 1970.
pub fn confirm(receipt: Option<&Json>, opts: &Options, now: i64, get: Get) -> Verdict {
    let r = receipt.filter(|r| shape_problem(Some(r)).is_none());
    let seal = r.and_then(|r| r.at(&["anchors", "seal"])).filter(|s| s.is_obj());
    let mirror = opts.mirror.clone().or_else(|| seal.map(|s| read_mirror(&s.get("day").and_then(Json::text).map(Text::show).unwrap_or_default(), now, get)));
    let mut checks = check(receipt, &Options { mirror, require: Vec::new(), ..opts.clone() }).checks;
    let is = |k: &str| r.and_then(|r| r.get("kind")).is_some_and(|v| v.is(k));
    let proof = if is("factory_count") { r.and_then(|r| r.at(&["anchors", "factory_close", "opentimestamps"])) } else { seal.and_then(|s| s.get("ots_proof_base64")) };
    if let Some(line) = checks.iter_mut().find(|c| c.id == "bitcoin_stamp" && c.status != Fail) {
        let blocks = proof_of(proof).and_then(|p| ots::read(&p)).map(|s| s.blocks).unwrap_or_default();
        if !blocks.is_empty() {
            (line.status, line.detail) = read_blocks(&blocks, get);
        }
    }
    // What shows that the stamped digest holds this very number, and that Tickerz made what was stamped.
    let shown: &[&str] = if is("print") { &["seal_mirrored", "seal_entry"] } else if is("forecast") { &["seal_mirrored", "forecast_sealed"] } else { &["leaf_in_root"] };
    let needed: Vec<&str> = opts.require.iter().map(String::as_str).collect();
    let (ok, held) = (accepted(&pairs(&checks), &needed), anchored(&pairs(&checks), &needed, shown));
    Verdict { ok, anchored: held, checks }
}
