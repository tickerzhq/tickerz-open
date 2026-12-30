//! The signature log in signatures/: whole it is accepted, and each way to change its past is refused.

use tickerz_verify::log::{chain, good, parse};

/// Whether the files, oldest first, make a good log.
fn accepted(files: &[(String, String)]) -> bool {
    let Ok(read) = files.iter().map(|(n, t)| parse(n, t)).collect::<Result<Vec<_>, _>>() else { return false };
    let order: Vec<_> = files.iter().zip(&read).map(|((n, t), f)| (n.as_str(), t.as_str(), f)).collect();
    chain(&order).is_ok() && read.iter().all(|f| f.lines.iter().all(|l| good(l)))
}

#[test]
fn its_past_cannot_change() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../signatures");
    let mut files: Vec<(String, String)> = std::fs::read_dir(dir)
        .expect("the log")
        .map(|e| e.expect("a file").path())
        .filter(|p| p.extension().is_some_and(|x| x == "txt"))
        .map(|p| (p.file_name().expect("a name").to_string_lossy().into_owned(), std::fs::read_to_string(&p).expect("text")))
        .collect();
    files.sort();
    files.truncate(2);
    assert_eq!(files.len(), 2);
    assert!(accepted(&files) && accepted(&files[..1]));
    let with = |at: usize, f: &dyn Fn(&str) -> String| {
        let mut changed = files.clone();
        changed[at].1 = f(&changed[at].1);
        changed
    };
    let line = files[0].1.lines().nth(9).expect("a signature").to_string();
    assert!(!accepted(&files[1..]), "the first file left out");
    assert!(!accepted(&[files[1].clone(), files[0].clone()]), "out of order");
    assert!(!accepted(&with(0, &|t| t.replacen(&format!("{line}\n"), "", 1))), "a signature taken out of an old file");
    assert!(!accepted(&with(1, &|t| t.replacen("previous ", "previous 0", 1))), "another file before it");
    assert!(!accepted(&with(0, &|t| t.replacen("at 2026", "at 2025", 1))), "an earlier date");
    assert!(!accepted(&with(1, &|t| t.trim_end().to_string())), "its last newline gone");
    // The last file has nothing after it, so only its own lines can show a change.
    assert!(!accepted(&with(1, &|t| format!("{t}{line}\n"))), "a line out of order, or logged before");
    assert!(!accepted(&with(1, &|t| t.replacen("publisher ", "recount ", 1))), "another signer");
    for changed in [line.replacen("publisher", "stranger", 1), line.replacen(' ', "  ", 1), format!("{line}1"), line[..line.len() - 1].to_string(), line.to_uppercase()] {
        assert!(good(&line) && !good(&changed), "{changed}");
    }
}
