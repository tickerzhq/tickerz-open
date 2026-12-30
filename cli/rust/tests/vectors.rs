//! The signature checks against published and shared cases, and the JSON reader against what JavaScript does.

use tickerz_verify::json::{Json, canonical, pretty, read};
use tickerz_verify::receipt::{day_number, ed25519, ml_dsa, scaled, unhex};

fn file(name: &str) -> Json {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/").to_string() + name;
    read(&std::fs::read(path).expect("the shared cases are in cli/fixtures")).expect("they are JSON")
}
fn bytes(v: &Json) -> Vec<u8> {
    unhex(&v.text().expect("text").0).expect("hex")
}

#[test]
fn ed25519_as_openssl() {
    let all = file("ed25519-wycheproof.json");
    let cases = all.get("cases").and_then(Json::list).expect("cases");
    assert!(cases.len() > 100);
    for c in cases {
        let [_, good, key, message, signature] = c.list().expect("a case") else { panic!("five parts") };
        let answer = match (bytes(key).try_into(), bytes(signature).try_into()) {
            (Ok(key), Ok(signature)) => ed25519(&key, &bytes(message), &signature),
            _ => false,
        };
        assert_eq!(Json::Bool(answer), *good, "{}", pretty(c));
    }
}

#[test]
fn ml_dsa_as_noble() {
    let all = file("mldsa.json");
    let cases = all.get("vectors").and_then(Json::list).expect("vectors");
    assert!(cases.len() >= 10);
    for c in cases {
        let part = |k: &str| c.get(k).map(bytes).unwrap_or_default();
        let answer = ml_dsa(&part("key"), &part("message"), &part("signature"), &part("context"));
        assert_eq!(Json::Bool(answer), *c.get("ok").or(c.get("valid")).or(c.get("verifies")).expect("an answer"), "{}", c.get("name").and_then(Json::text).expect("a name").show());
    }
}

#[test]
fn json_as_javascript() {
    let text = |s: &str| read(s.as_bytes()).and_then(|v| canonical(&v)).map(|b| String::from_utf8(b).expect("UTF-8"));
    for (given, one) in [
        (r#"{"b":1,"a":[true,null,-0,1e2,1.0]}"#, r#"{"a":[true,null,0,100,1],"b":1}"#),
        (r#"{"a":1,"b":2,"a":3}"#, r#"{"a":3,"b":2}"#),
        (r#"{"\ud83d\ude00":1,"\uffff":2}"#, "{\"\u{1f600}\":1,\"\u{ffff}\":2}"),
        (r#""\ud800\u0007\/\u00e9""#, "\"\\ud800\\u0007/\u{e9}\""),
        ("9007199254740991", "9007199254740991"),
    ] {
        assert_eq!(text(given).as_deref(), Some(one), "{given}");
    }
    for bad in ["1.5", "9007199254740993", "1e300", "1e400", "NaN", "Infinity", "01", "1.", ".5", "+1", "[1,]", "{\"a\":1,}", "'a'", "\"\t\"", "\"\\x\"", "\"\\u12g4\"", "", "[", "1 2", "\u{feff}1", "nul"] {
        assert_eq!(text(bad), None, "{bad}");
    }
    let deep = |n: usize| "[".repeat(n) + &"]".repeat(n);
    assert!(read(deep(100).as_bytes()).is_some());
    assert!(read(deep(101).as_bytes()).is_none());
    assert!(read(deep(1_000_000).as_bytes()).is_none());
    // 200,000 keys, all the same and all different: neither may take the square of the time.
    let keys = |f: fn(usize) -> usize| format!("{{{}}}", (0..200_000).map(|i| format!("\"k{}\":1", f(i))).collect::<Vec<_>>().join(","));
    assert_eq!(read(keys(|_| 0).as_bytes()).and_then(|v| canonical(&v)).map(|b| b.len()), Some(8));
    assert!(read(keys(|i| i).as_bytes()).is_some());
}

#[test]
fn rounding_as_the_rulebook() {
    for (value, places, want) in [(4.25, 1, "43"), (-4.25, 1, "-43"), (1.005, 2, "101"), (0.0, 2, "0"), (-0.001, 2, "0"), (65240.0, 0, "65240"), (2.5, 0, "3"), (0.1 + 0.2, 1, "3")] {
        assert_eq!(scaled(value, places).as_deref(), Some(want), "{value} at {places}");
    }
    assert_eq!(scaled(1e300, 2), None);
}

#[test]
fn days() {
    assert_eq!(day_number("1970-01-01"), Some(0));
    assert_eq!(day_number("2026-12-30"), Some(20_817));
    assert_eq!(day_number("2028-02-29"), Some(21_243));
    for bad in ["2026-02-29", "2026-13-01", "2026-00-10", "2026-01-00", "2026-1-01", "2026-01-01T", "", "20\u{e9}6-01-01"] {
        assert_eq!(day_number(bad), None, "{bad}");
    }
}
