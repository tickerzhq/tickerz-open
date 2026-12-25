//! Checks a TLSNotary presentation of one HTTPS fetch: signed by the pinned Notary key, made with the named
//! server, fully revealed, answered with 200. Returns what the server sent, so the caller can compare the value it holds.
//! Built for wasm32 (browser and Node) and natively for its tests. tickerz serves the wasm build/build.sh makes from
//! this source (src/lib/receipt/tls/ there); wasm-verifier.yml rebuilds it here on every change and attests its hash.

use sha2::{Digest, Sha256};
use tlsn_attestation::{
    CryptoProvider,
    presentation::{Presentation, PresentationOutput},
};
use tlsn_core::connection::ServerName;
use wasm_bindgen::prelude::*;

/// The largest presentation read. The $TARIFF ones are about 18.5 KB.
const MAX_BYTES: usize = 1 << 20;

pub fn check(presentation: &[u8], notary_key_hex: &str, host: &str) -> Result<serde_json::Value, String> {
    if presentation.len() > MAX_BYTES {
        return Err("presentation is over 1 MB".into());
    }
    let p: Presentation = bincode::deserialize(presentation).map_err(|e| format!("not a presentation: {e}"))?;
    let key = hex::encode(&p.verifying_key().data);
    if key != notary_key_hex.to_ascii_lowercase() {
        return Err(format!("signed by {key}, not the pinned Notary key"));
    }
    let PresentationOutput { server_name, connection_info, transcript, .. } =
        p.verify(&CryptoProvider::default()).map_err(|e| format!("presentation does not verify: {e}"))?;
    let ServerName::Dns(name) = server_name.ok_or("server name not revealed")?;
    if name.as_str() != host {
        return Err(format!("proves {}, not {host}", name.as_str()));
    }
    let tr = transcript.ok_or("no transcript")?;
    // Every byte must be authenticated, or a reader could be shown a redacted value.
    if !tr.is_complete() {
        return Err("transcript not fully revealed".into());
    }
    let recv = tr.received_unsafe(tr.len_received()).map_err(|e| e.to_string())?;
    let sent = tr.sent_unsafe(tr.len_sent()).map_err(|e| e.to_string())?;
    let status = http_status(&recv)?;
    if status != 200 {
        return Err(format!("the server answered {status}, not 200"));
    }
    let body = http_body(&recv)?;
    let request_line = String::from_utf8_lossy(&sent).lines().next().unwrap_or("").to_string();
    Ok(serde_json::json!({
        "server_name": name.as_str(),
        "status": status,
        "time": connection_info.time,
        "notary_key": key,
        "request_line": request_line,
        "body_sha256": hex::encode(Sha256::digest(&body)),
        "body": String::from_utf8_lossy(&body),
    }))
}

/// The status code on the response's first line, "HTTP/1.1 200 OK". An error page is never a proof of a value.
pub fn http_status(raw: &[u8]) -> Result<u16, String> {
    let end = raw.windows(2).position(|w| w == b"\r\n").ok_or("no status line")?;
    let line = std::str::from_utf8(&raw[..end]).map_err(|_| "status line is not text")?;
    let mut parts = line.splitn(3, ' ');
    if parts.next() != Some("HTTP/1.1") {
        return Err("not an HTTP/1.1 response".into());
    }
    parts.next().and_then(|c| c.parse().ok()).ok_or_else(|| "no status code".into())
}

/// The response body, with chunked transfer encoding removed. Every index is bounds-checked.
pub fn http_body(raw: &[u8]) -> Result<Vec<u8>, String> {
    let at = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("no header end")?;
    let head = String::from_utf8_lossy(&raw[..at]).to_ascii_lowercase();
    let rest = &raw[at + 4..];
    if !head.contains("transfer-encoding: chunked") {
        return Ok(rest.to_vec());
    }
    let (mut out, mut i) = (Vec::new(), 0usize);
    loop {
        let tail = rest.get(i..).ok_or("bad chunk")?;
        let eol = tail.windows(2).position(|w| w == b"\r\n").ok_or("bad chunk")? + i;
        let line = String::from_utf8_lossy(&rest[i..eol]);
        let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).map_err(|_| "bad chunk size")?;
        if size == 0 {
            return Ok(out);
        }
        let start = eol + 2;
        let end = start.checked_add(size).ok_or("bad chunk")?;
        out.extend_from_slice(rest.get(start..end).ok_or("chunk runs past the end")?);
        i = end + 2;
    }
}

/// JSON of what the server sent, or a thrown Error naming the first check that failed.
#[wasm_bindgen]
pub fn verify(presentation: &[u8], notary_key_hex: &str, host: &str) -> Result<String, JsError> {
    check(presentation, notary_key_hex, host).map(|v| v.to_string()).map_err(|e| JsError::new(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &[u8] = include_bytes!("../sample/tariff-2026-11.presentation.tlsn");
    const KEY: &str = include_str!("../sample/notary.pub");
    const HOST: &str = "api.fiscaldata.treasury.gov";

    #[test]
    fn the_sample_verifies() {
        let v = check(SAMPLE, KEY.trim(), HOST).unwrap();
        assert_eq!(v["server_name"], HOST);
        assert_eq!(v["status"], 200);
        assert!(v["body"].as_str().unwrap().contains("\"current_month_gross_rcpt_amt\":\"25574858737.12\""));
    }

    #[test]
    fn a_wrong_key_host_or_byte_fails() {
        assert!(check(SAMPLE, &"02".repeat(33), HOST).unwrap_err().contains("not the pinned"));
        assert!(check(SAMPLE, KEY.trim(), "api.bls.gov").unwrap_err().contains("not api.bls.gov"));
        let mut bad = SAMPLE.to_vec();
        let at = bad.windows(30).position(|w| w == b"current_month_gross_rcpt_amt\":").unwrap() + 31;
        bad[at] ^= 1;
        assert!(check(&bad, KEY.trim(), HOST).is_err());
    }

    #[test]
    fn the_status_line_is_read() {
        assert_eq!(http_status(b"HTTP/1.1 200 OK\r\nA: b\r\n\r\n").unwrap(), 200);
        assert_eq!(http_status(b"HTTP/1.1 404 Not Found\r\n\r\n").unwrap(), 404);
        assert!(http_status(b"HTTP/1.0 200 OK\r\n\r\n").is_err());
        assert!(http_status(b"HTTP/1.1 abc\r\n\r\n").is_err());
        assert!(http_status(b"HTTP/1.1 200 OK").is_err());
    }

    #[test]
    fn chunked_bodies_are_bounds_checked() {
        assert_eq!(http_body(b"H: 1\r\ntransfer-encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n").unwrap(), b"abc");
        assert!(http_body(b"H: 1\r\ntransfer-encoding: chunked\r\n\r\nff\r\nabc").is_err());
    }
}
