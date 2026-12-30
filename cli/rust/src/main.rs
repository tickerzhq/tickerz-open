//! tickerz-verify: checks receipts and signature logs, any number at once, on every core.

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tickerz_verify::json::{self, Json};
use tickerz_verify::log;
use tickerz_verify::receipt::{Check, Mirror, Options, Verdict, check, confirm};
use tickerz_verify::verdict::Status;
use tickerz_verify::web;

const HELP: &str = "tickerz-verify: check Tickerz receipts and signature logs on this machine

  tickerz-verify <file or folder>...   receipts (.json) and signature logs (.txt), checked on every core
  curl -s https://tickerz.com/api/v1/indices/mints/receipt | tickerz-verify -

  --offline            use no network: the seal's copy on GitHub and the Bitcoin block are not read
  --require <a,b>      checks that must have run and passed, for example bitcoin_stamp,cosignatures
  --json               one JSON answer a line
  --quiet              only the last line

Exit 0 when everything given was accepted, 3 when anything was refused, 1 when it could not be read.";

/// Text without control characters, so what a file holds cannot redraw the screen or add a line.
fn plain(s: &str) -> String {
    let hidden = |c: char| c.is_control() || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}');
    s.chars().map(|c| if hidden(c) { '?' } else { c }).collect()
}

/// Runs a job on each item on every core, and gives the answers in order.
fn each<T: Sync, R: Send>(items: &[T], threads: usize, job: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let (next, done) = (AtomicUsize::new(0), Mutex::new(Vec::with_capacity(items.len())));
    std::thread::scope(|s| {
        for _ in 0..threads.min(items.len()) {
            s.spawn(|| {
                while let Some((at, item)) = { let at = next.fetch_add(1, Ordering::Relaxed); items.get(at).map(|x| (at, x)) } {
                    let r = job(item);
                    done.lock().expect("no job panics while it holds this").push((at, r));
                }
            });
        }
    });
    let mut all = done.into_inner().expect("every thread has ended");
    all.sort_by_key(|(at, _)| *at);
    all.into_iter().map(|(_, r)| r).collect()
}

enum Given {
    Receipt(Option<Json>),
    Log(String),
}
struct Answer {
    name: String,
    given: String,
    verdict: Verdict,
}

/// The API wraps a receipt; a saved file may hold either. A body that is a receipt itself is never unwrapped.
fn unwrapped(v: Json) -> Option<Json> {
    let inner = if v.get("schema").is_none() { v.get("receipt").cloned() } else { None };
    Some(inner.unwrap_or(v)).filter(Json::is_obj)
}

fn read(path: &str) -> Result<Given, String> {
    let bytes = if path == "-" {
        let mut all = Vec::new();
        std::io::Read::read_to_end(&mut std::io::stdin(), &mut all).map(|_| all)
    } else {
        std::fs::read(path)
    };
    let text = String::from_utf8(bytes.map_err(|_| "could not be opened")?).map_err(|_| "is not text in UTF-8")?;
    if text.starts_with(log::HEAD) {
        return Ok(Given::Log(text));
    }
    json::read(text.as_bytes()).map(|v| Given::Receipt(unwrapped(v))).ok_or_else(|| "could not be read as JSON".into())
}

/// The files named, and the receipts and logs in the folders named.
fn files(named: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for name in named {
        if !Path::new(name).is_dir() {
            out.push(name.clone());
            continue;
        }
        let list = std::fs::read_dir(name).map_err(|_| format!("{name} could not be opened"))?;
        let mut held: Vec<PathBuf> = list.filter_map(|e| Some(e.ok()?.path())).filter(|p| p.extension().is_some_and(|x| x == "json" || x == "txt")).collect();
        held.sort();
        out.extend(held.iter().map(|p| p.to_string_lossy().into_owned()));
    }
    Ok(out)
}

fn subject(r: &Json) -> String {
    let at = |a, b| match r.at(&[a, b]) {
        Some(Json::Str(t)) => t.show(),
        Some(Json::Num(n)) => json::number(*n),
        _ => "?".into(),
    };
    format!("${} {}, {} at {} decimals", at("subject", "ticker"), at("subject", "period"), at("value", "scaled"), at("value", "decimals"))
}

fn check_log(files: &[(String, String)], threads: usize) -> (Verdict, usize) {
    let mut checks = Vec::new();
    let mut add = |id, status, detail: String| checks.push(Check { id, status, detail });
    let name = |path: &str| Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut read = Vec::new();
    for (path, text) in files {
        match log::parse(&name(path), text) {
            Ok(f) => read.push((name(path), text.as_str(), f)),
            Err(why) => add("shape", Status::Fail, format!("{path}: {why}")),
        }
    }
    read.sort_by(|a, b| a.0.cmp(&b.0));
    let whole = read.len() == files.len();
    let lines: Vec<&str> = read.iter().flat_map(|(_, _, f)| f.lines.iter().copied()).collect();
    let bad = each(&lines, threads, |l| log::good(l)).iter().zip(&lines).find(|(good, _)| !**good).map(|(_, l)| l.chars().take(80).collect::<String>());
    match bad {
        _ if lines.is_empty() => {}
        Some(l) => add("signature", Status::Fail, format!("not a good signature by a known key: {l}")),
        None => add("signature", Status::Pass, format!("{} signatures by the publisher's and the recount's keys (Ed25519)", lines.len())),
    }
    if whole {
        let order: Vec<_> = read.iter().map(|(n, t, f)| (n.as_str(), *t, f)).collect();
        match log::chain(&order) {
            Ok(()) => add("chain", Status::Pass, format!("{} in order, each naming the one before it, no signature twice", if order.len() == 1 { "1 file".into() } else { format!("{} files", order.len()) })),
            Err(why) => add("chain", Status::Fail, why),
        }
    }
    let ok = checks.iter().all(|c| c.status == Status::Pass) && !lines.is_empty();
    (Verdict { ok, anchored: false, checks }, lines.len())
}

fn show(a: &Answer, as_json: bool) {
    if as_json {
        let Json::Obj(mut parts) = web::answer(&a.verdict, &[]) else { return };
        parts.retain(|(k, _)| !k.is("wants"));
        parts.insert(0, ("file".into(), Json::Str(a.name.as_str().into())));
        let mut line = String::new();
        json::line(&Json::Obj(parts), &mut line);
        println!("{line}");
        return;
    }
    println!("{}\n{}", plain(&a.name), plain(&a.given));
    for c in &a.verdict.checks {
        let word = match c.status {
            Status::Pass => "pass",
            Status::Fail => "fail",
            Status::Skip => "skip",
        };
        println!("{word}  {:16} {}", c.id, plain(&c.detail));
    }
    let held = if a.verdict.anchored { " A Bitcoin block holds it." } else { "" };
    println!("{}{held}\n", if a.verdict.ok { "Accepted." } else { "Refused." });
}

fn run() -> Result<bool, String> {
    let (mut named, mut offline, mut as_json, mut quiet) = (Vec::new(), false, false, false);
    let mut require: Option<Vec<String>> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "-h" | "--help" => {
                println!("{HELP}");
                return Ok(true);
            }
            "-v" | "--version" => {
                println!("{}", env!("CARGO_PKG_VERSION"));
                return Ok(true);
            }
            "--offline" => offline = true,
            "--json" => as_json = true,
            "--quiet" => quiet = true,
            "--require" if require.is_none() => {
                let ids: Vec<String> = args.next().unwrap_or_default().split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
                if ids.is_empty() {
                    return Err("--require takes the names of checks".into());
                }
                require = Some(ids);
            }
            _ if a.starts_with("--") => return Err(format!("{a} is not a flag, or it is given twice. --help shows how")),
            _ => named.push(a),
        }
    }
    if named.is_empty() {
        return Err("give a receipt, a signature log or a folder of them. --help shows how".into());
    }
    let began = Instant::now();
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    let paths = files(&named)?;
    let (mut receipts, mut logs) = (Vec::new(), Vec::new());
    for (path, given) in paths.iter().zip(each(&paths, threads, |p| read(p))) {
        match given.map_err(|why| format!("{path} {why}"))? {
            Given::Receipt(r) => receipts.push((path.clone(), r)),
            Given::Log(text) => logs.push((path.clone(), text)),
        }
    }
    if receipts.is_empty() && logs.is_empty() {
        return Err("nothing there to check".into());
    }
    if require.is_some() && !logs.is_empty() {
        return Err("--require is for receipts, and a signature log was given".into());
    }
    let opts = Options { require: require.unwrap_or_default(), recount: true, mirror: offline.then_some(Mirror::Unread), ..Options::default() };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).http_status_as_error(false).tls_config(tls).user_agent(concat!("tickerz-verify/", env!("CARGO_PKG_VERSION"))).build().into();
    let get = |url: &str| -> Result<(u16, Vec<u8>), String> {
        let mut r = agent.get(url).call().map_err(|e| e.to_string())?;
        let body = r.body_mut().read_to_vec().map_err(|e| e.to_string())?;
        Ok((r.status().as_u16(), String::from_utf8_lossy(&body).into_owned().into_bytes()))
    };
    // Few at a time online: explorers are free, and turn away a crowd.
    let answers = each(&receipts, if offline { threads } else { threads.min(4) }, |(name, r)| Answer {
        name: name.clone(),
        given: r.as_ref().map_or("not a receipt".into(), subject),
        verdict: if offline { check(r.as_ref(), &opts) } else { confirm(r.as_ref(), &opts, now, &mut |url| get(url)) },
    });
    let mut signatures = 0;
    let mut all = answers;
    if !logs.is_empty() {
        let (verdict, n) = check_log(&logs, threads);
        signatures = n;
        all.push(Answer { name: logs.iter().map(|l| l.0.as_str()).collect::<Vec<_>>().join(", "), given: "the signature log".into(), verdict });
    }
    let refused = all.iter().filter(|a| !a.verdict.ok).count();
    if !quiet {
        all.iter().for_each(|a| show(a, as_json));
    }
    if !as_json {
        let count = |n: usize, what: &str| if n == 1 { format!("1 {what}") } else { format!("{n} {what}s") };
        let mut parts = Vec::new();
        if !receipts.is_empty() {
            parts.push(count(receipts.len(), "receipt"));
        }
        if signatures > 0 {
            parts.push(count(signatures, "logged signature"));
        }
        println!("{} checked in {:.0} ms on {}, {refused} refused.", if parts.is_empty() { "Nothing".into() } else { parts.join(" and ") }, began.elapsed().as_secs_f64() * 1000.0, count(threads, "core"));
    }
    Ok(refused == 0)
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(3),
        Err(why) => {
            eprintln!("tickerz-verify: {}", plain(&why));
            ExitCode::from(1)
        }
    }
}
