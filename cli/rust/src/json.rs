//! JSON as JavaScript reads it, since the receipt's hashes were made there. Every number is a double, half of a
//! surrogate pair is kept, and a repeated key takes the last value. serde_json does none of the three.

use std::collections::HashMap;

/// No real receipt is a tenth as deep. The Node and Python packages stop at the same level.
pub const MAX_DEPTH: usize = 100;

/// Text in UTF-8, with half of a surrogate pair written in the three bytes it would take.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct Text(pub Vec<u8>);

#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(Text),
    Arr(Vec<Json>),
    Obj(Vec<(Text, Json)>),
}

impl From<&str> for Text {
    fn from(s: &str) -> Self {
        Text(s.as_bytes().to_vec())
    }
}

impl Text {
    pub fn is(&self, s: &str) -> bool {
        self.0 == s.as_bytes()
    }
    /// As it is hashed and shown: half of a pair becomes U+FFFD, which takes the same three bytes.
    pub fn utf8(&self) -> Vec<u8> {
        let mut out = self.0.clone();
        for at in 0..out.len().saturating_sub(2) {
            if out[at] == 0xed && out[at + 1] >= 0xa0 {
                out[at..at + 3].copy_from_slice(&[0xef, 0xbf, 0xbd]);
            }
        }
        out
    }
    pub fn show(&self) -> String {
        String::from_utf8_lossy(&self.utf8()).into_owned()
    }
    /// The order JavaScript sorts keys in: by UTF-16 unit.
    fn units(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.0.len());
        for c in chars(&self.0) {
            if c >= 0x10000 {
                out.extend([0xd800 + ((c - 0x10000) >> 10), 0xdc00 + ((c - 0x10000) & 0x3ff)]);
            } else {
                out.push(c);
            }
        }
        out
    }
}

/// The code points of a `Text`, which holds nothing but whole sequences.
fn chars(b: &[u8]) -> impl Iterator<Item = u32> + '_ {
    let mut at = 0;
    std::iter::from_fn(move || {
        let first = u32::from(*b.get(at)?);
        let (n, head) = match first {
            0..0x80 => (1, first),
            0x80..0xe0 => (2, first & 0x1f),
            0xe0..0xf0 => (3, first & 0x0f),
            _ => (4, first & 0x07),
        };
        let c = b[at + 1..at + n].iter().fold(head, |c, x| c << 6 | u32::from(x & 0x3f));
        at += n;
        Some(c)
    })
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(o) => o.iter().find(|(k, _)| k.is(key)).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn at(&self, path: &[&str]) -> Option<&Json> {
        path.iter().try_fold(self, |v, k| v.get(k))
    }
    pub fn text(&self) -> Option<&Text> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn num(&self) -> Option<f64> {
        match self {
            Json::Num(n) => Some(*n),
            _ => None,
        }
    }
    pub fn int(&self) -> Option<f64> {
        self.num().filter(|n| n.is_finite() && n.fract() == 0.0)
    }
    pub fn list(&self) -> Option<&[Json]> {
        match self {
            Json::Arr(a) => Some(a),
            _ => None,
        }
    }
    pub fn is_obj(&self) -> bool {
        matches!(self, Json::Obj(_))
    }
    pub fn is(&self, s: &str) -> bool {
        self.text().is_some_and(|t| t.is(s))
    }
}

/// `===` between two values that may not be there. Two objects are never the same one.
pub fn same(a: Option<&Json>, b: Option<&Json>) -> bool {
    match (a, b) {
        (None, None) | (Some(Json::Null), Some(Json::Null)) => true,
        (Some(Json::Bool(x)), Some(Json::Bool(y))) => x == y,
        (Some(Json::Num(x)), Some(Json::Num(y))) => x == y,
        (Some(Json::Str(x)), Some(Json::Str(y))) => x == y,
        _ => false,
    }
}

/// A number as JavaScript prints it.
pub fn number(n: f64) -> String {
    let size = n.abs();
    if n == 0.0 {
        "0".into()
    } else if !n.is_finite() {
        if n > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else if (1e-6..1e21).contains(&size) {
        format!("{n}")
    } else {
        let s = format!("{n:e}");
        if size >= 1.0 { s.replace('e', "e+") } else { s }
    }
}

/// Text in quotes, as `JSON.stringify` writes it.
fn quote(t: &Text, out: &mut Vec<u8>) {
    out.push(b'"');
    let mut at = 0;
    while at < t.0.len() {
        let c = t.0[at];
        match c {
            b'"' => out.extend(b"\\\""),
            b'\\' => out.extend(b"\\\\"),
            8 => out.extend(b"\\b"),
            9 => out.extend(b"\\t"),
            10 => out.extend(b"\\n"),
            12 => out.extend(b"\\f"),
            13 => out.extend(b"\\r"),
            0..0x20 => out.extend(format!("\\u{c:04x}").bytes()),
            0xed if t.0[at + 1] >= 0xa0 => {
                let unit = chars(&t.0[at..at + 3]).next().unwrap_or(0);
                out.extend(format!("\\u{unit:04x}").bytes());
                at += 2;
            }
            _ => out.push(c),
        }
        at += 1;
    }
    out.push(b'"');
}

fn sorted(o: &[(Text, Json)]) -> Vec<&(Text, Json)> {
    let mut keys: Vec<_> = o.iter().collect();
    keys.sort_by_cached_key(|(k, _)| k.units());
    keys
}

/// The one text of a value: sorted keys, no space, whole numbers only. None when it has a number with no one text.
pub fn canonical(v: &Json) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    write(v, true, &mut out).then_some(out)
}

/// Whether two values hold the same, in any order of keys.
pub fn alike(a: &Json, b: &Json) -> bool {
    let (mut x, mut y) = (Vec::new(), Vec::new());
    write(a, false, &mut x);
    write(b, false, &mut y);
    x == y
}

fn write(v: &Json, strict: bool, out: &mut Vec<u8>) -> bool {
    match v {
        Json::Null => out.extend(b"null"),
        Json::Bool(b) => out.extend(if *b { &b"true"[..] } else { b"false" }),
        Json::Num(n) if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 => out.extend(number(*n).bytes()),
        Json::Num(_) if strict => return false,
        Json::Num(n) => out.extend(if n.is_finite() { number(*n).into_bytes() } else { b"null".to_vec() }),
        Json::Str(s) => quote(s, out),
        Json::Arr(a) => {
            out.push(b'[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                if !write(x, strict, out) {
                    return false;
                }
            }
            out.push(b']');
        }
        Json::Obj(o) => {
            out.push(b'{');
            for (i, (k, x)) in sorted(o).into_iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                quote(k, out);
                out.push(b':');
                if !write(x, strict, out) {
                    return false;
                }
            }
            out.push(b'}');
        }
    }
    true
}

/// A value over many lines, indented by two, keys in their own order: `JSON.stringify(v, null, 2)`.
pub fn pretty(v: &Json) -> String {
    let mut out = Vec::new();
    lines(v, 2, &mut out);
    String::from_utf8_lossy(&out).into_owned()
}

fn lines(v: &Json, pad: usize, out: &mut Vec<u8>) {
    let edge = |out: &mut Vec<u8>, i: usize, n: usize, pad: usize| {
        if i > 0 && i < n {
            out.push(b',');
        }
        out.push(b'\n');
        out.extend(std::iter::repeat_n(b' ', if i < n { pad } else { pad - 2 }));
    };
    match v {
        Json::Arr(a) if !a.is_empty() => {
            out.push(b'[');
            for (i, x) in a.iter().enumerate() {
                edge(out, i, a.len(), pad);
                lines(x, pad + 2, out);
            }
            edge(out, a.len(), a.len(), pad);
            out.push(b']');
        }
        Json::Obj(o) if !o.is_empty() => {
            out.push(b'{');
            for (i, (k, x)) in o.iter().enumerate() {
                edge(out, i, o.len(), pad);
                quote(k, out);
                out.extend(b": ");
                lines(x, pad + 2, out);
            }
            edge(out, o.len(), o.len(), pad);
            out.push(b'}');
        }
        _ => {
            write(v, false, out);
        }
    }
}

/// Reads JSON no more than `MAX_DEPTH` levels deep. None when it is not that.
pub fn read(text: &[u8]) -> Option<Json> {
    // Everything after this takes whole UTF-8 sequences for granted.
    std::str::from_utf8(text).ok()?;
    let mut r = Reader { b: text, at: 0 };
    let v = r.value(MAX_DEPTH)?;
    r.space();
    (r.at == text.len()).then_some(v)
}

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn space(&mut self) {
        while matches!(self.b.get(self.at), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }
    fn take(&mut self, c: u8) -> bool {
        let yes = self.b.get(self.at) == Some(&c);
        self.at += usize::from(yes);
        yes
    }
    fn word(&mut self, w: &[u8], v: Json) -> Option<Json> {
        self.b[self.at..].starts_with(w).then(|| {
            self.at += w.len();
            v
        })
    }
    fn value(&mut self, left: usize) -> Option<Json> {
        self.space();
        match self.b.get(self.at)? {
            b'n' => self.word(b"null", Json::Null),
            b't' => self.word(b"true", Json::Bool(true)),
            b'f' => self.word(b"false", Json::Bool(false)),
            b'"' => self.string().map(Json::Str),
            b'[' => {
                self.at += 1;
                let left = left.checked_sub(1)?;
                let mut out = Vec::new();
                self.space();
                if self.take(b']') {
                    return Some(Json::Arr(out));
                }
                loop {
                    out.push(self.value(left)?);
                    self.space();
                    if self.take(b']') {
                        return Some(Json::Arr(out));
                    }
                    if !self.take(b',') {
                        return None;
                    }
                }
            }
            b'{' => {
                self.at += 1;
                let left = left.checked_sub(1)?;
                let mut out: Vec<(Text, Json)> = Vec::new();
                self.space();
                if self.take(b'}') {
                    return Some(Json::Obj(out));
                }
                loop {
                    self.space();
                    let key = (self.b.get(self.at) == Some(&b'"')).then(|| self.string())??;
                    self.space();
                    if !self.take(b':') {
                        return None;
                    }
                    out.push((key, self.value(left)?));
                    self.space();
                    if self.take(b'}') {
                        return Some(Json::Obj(last_wins(out)));
                    }
                    if !self.take(b',') {
                        return None;
                    }
                }
            }
            _ => self.number(),
        }
    }
    fn digits(&mut self) -> bool {
        let from = self.at;
        while matches!(self.b.get(self.at), Some(b'0'..=b'9')) {
            self.at += 1;
        }
        self.at > from
    }
    fn number(&mut self) -> Option<Json> {
        let from = self.at;
        self.take(b'-');
        if !self.take(b'0') && !self.digits() {
            return None;
        }
        if self.take(b'.') && !self.digits() {
            return None;
        }
        if self.take(b'e') || self.take(b'E') {
            if !self.take(b'+') {
                self.take(b'-');
            }
            if !self.digits() {
                return None;
            }
        }
        std::str::from_utf8(&self.b[from..self.at]).ok()?.parse().ok().map(Json::Num)
    }
    fn hex4(&mut self) -> Option<u32> {
        let h = self.b.get(self.at..self.at + 4)?;
        self.at += 4;
        h.iter().try_fold(0, |n, c| Some(n << 4 | (*c as char).to_digit(16)?))
    }
    fn string(&mut self) -> Option<Text> {
        self.at += 1;
        let mut out: Vec<u8> = Vec::new();
        loop {
            let c = *self.b.get(self.at)?;
            self.at += 1;
            match c {
                b'"' => return Some(Text(out)),
                0..0x20 => return None,
                b'\\' => {
                    let e = *self.b.get(self.at)?;
                    self.at += 1;
                    out.push(match e {
                        b'"' | b'\\' | b'/' => e,
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => 10,
                        b'r' => 13,
                        b't' => 9,
                        b'u' => {
                            let mut c = self.hex4()?;
                            if (0xd800..0xdc00).contains(&c) && self.b[self.at..].starts_with(b"\\u") {
                                let back = self.at;
                                self.at += 2;
                                match self.hex4()? {
                                    low @ 0xdc00..0xe000 => c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00),
                                    _ => self.at = back,
                                }
                            }
                            push(&mut out, c);
                            continue;
                        }
                        _ => return None,
                    });
                }
                _ => out.push(c),
            }
        }
    }
}

/// A code point in UTF-8, half of a pair among them.
fn push(out: &mut Vec<u8>, c: u32) {
    match char::from_u32(c) {
        Some(c) => out.extend(c.encode_utf8(&mut [0; 4]).bytes()),
        None => out.extend([0xe0 | (c >> 12) as u8, 0x80 | (c >> 6 & 0x3f) as u8, 0x80 | (c & 0x3f) as u8]),
    }
}

/// A repeated key keeps its first place and takes its last value.
fn last_wins(all: Vec<(Text, Json)>) -> Vec<(Text, Json)> {
    let mut seen: HashMap<Text, usize> = HashMap::with_capacity(all.len());
    let mut out: Vec<(Text, Json)> = Vec::with_capacity(all.len());
    for (k, v) in all {
        match seen.get(&k) {
            Some(&at) => out[at].1 = v,
            None => {
                seen.insert(k.clone(), out.len());
                out.push((k, v));
            }
        }
    }
    out
}

/// A value on one line, keys in their own order.
pub fn line(v: &Json, out: &mut String) {
    match v {
        Json::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                out.push_str(if i > 0 { "," } else { "" });
                line(x, out);
            }
            out.push(']');
        }
        Json::Obj(o) => {
            out.push('{');
            for (i, (k, x)) in o.iter().enumerate() {
                out.push_str(if i > 0 { "," } else { "" });
                line(&Json::Str(k.clone()), out);
                out.push(':');
                line(x, out);
            }
            out.push('}');
        }
        _ => {
            let mut b = Vec::new();
            write(v, false, &mut b);
            out.push_str(&String::from_utf8_lossy(&b));
        }
    }
}
