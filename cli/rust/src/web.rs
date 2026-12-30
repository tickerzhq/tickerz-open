//! The same checks as one function from bytes to bytes, for a web page. It never fetches: it says which URLs it wants, the
//! page fetches them and asks again (pkg/verify.mjs).

use crate::json::{Json, Text, pretty, read};
use crate::receipt::{Options, Verdict, check, confirm};
use crate::verdict::Status;

/// Takes `{ receipt, now, answers: { url: [status, body] } }`, and maybe `offline`, `rule_hash`, `close_key` and
/// `require`. Gives `{ ok, anchored, checks: [{ id, status, detail }], wants: [url] }`, one URL at most, or null when it is not that.
/// While `wants` holds a URL the verdict is not final.
pub fn ask(input: &[u8]) -> Vec<u8> {
    let Some(q) = read(input).filter(Json::is_obj) else { return b"null".to_vec() };
    let text = |k: &str| q.get(k).and_then(Json::text).map(Text::show);
    let opts = Options {
        recount: true,
        rule_hash: text("rule_hash"),
        close_key: text("close_key"),
        require: q.get("require").and_then(Json::list).unwrap_or(&[]).iter().filter_map(|x| Some(x.text()?.show())).collect(),
        mirror: None,
    };
    let mut wants = Vec::new();
    let verdict = if q.get("offline") == Some(&Json::Bool(true)) {
        check(q.get("receipt"), &opts)
    } else {
        let mut get = |url: &str| match q.at(&["answers", url]).and_then(Json::list) {
            Some([Json::Num(status), Json::Str(body)]) => Ok((*status as u16, body.utf8())),
            Some(_) => Err("no answer".to_string()),
            None => {
                // One at a time: whether the next is needed can hang on this one, as the second explorer does.
                if wants.is_empty() {
                    wants.push(url.to_string());
                }
                Err("not read yet".to_string())
            }
        };
        confirm(q.get("receipt"), &opts, q.get("now").and_then(Json::num).unwrap_or(0.0) as i64, &mut get)
    };
    pretty(&answer(&verdict, &wants)).into_bytes()
}

/// A verdict as JSON.
pub fn answer(v: &Verdict, wants: &[String]) -> Json {
    let text = |s: &str| Json::Str(s.into());
    let checks = v.checks.iter().map(|c| {
        let status = match c.status {
            Status::Pass => "pass",
            Status::Fail => "fail",
            Status::Skip => "skip",
        };
        Json::Obj(vec![("id".into(), text(c.id)), ("status".into(), text(status)), ("detail".into(), text(&c.detail))])
    });
    Json::Obj(vec![
        ("ok".into(), Json::Bool(v.ok)),
        ("anchored".into(), Json::Bool(v.anchored)),
        ("checks".into(), Json::Arr(checks.collect())),
        ("wants".into(), Json::Arr(wants.iter().map(|w| text(w)).collect())),
    ])
}

/// The two functions a page calls: `room` for the question's bytes, then `verify`, which frees them.
#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod exports {
    #[unsafe(no_mangle)]
    pub extern "C" fn room(size: usize) -> *mut u8 {
        Box::into_raw(vec![0u8; size].into_boxed_slice()).cast()
    }
    /// Gives the address of the answer: its length in four bytes, then the bytes. It stays until the next call.
    ///
    /// # Safety
    /// `at` and `size` are the ones `room` was called with, and are used once.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn verify(at: *mut u8, size: usize) -> *const u8 {
        // SAFETY: `room` made this box with this size, and the page gives it back once.
        let input = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, size)) };
        let body = super::ask(&input);
        thread_local!(static LAST: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) });
        LAST.with(|last| {
            let mut out = last.borrow_mut();
            *out = [&(body.len() as u32).to_le_bytes()[..], &body].concat();
            out.as_ptr()
        })
    }
}
