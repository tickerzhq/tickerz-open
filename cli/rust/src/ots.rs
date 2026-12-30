//! An OpenTimestamps proof, walked from the digest to the Merkle root of each Bitcoin block it names
//! (python-opentimestamps core/timestamp.py, op.py, notary.py, serialize.py).

use sha2::Digest;
use std::collections::HashSet;

const MAGIC: &[u8] = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94";
const PENDING: [u8; 8] = [0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e];
const BITCOIN: [u8; 8] = [0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01];

/// The digest a proof starts from, each Bitcoin block it names with the 32 bytes that must be its Merkle root, and
/// whether a calendar still owes one.
pub struct Stamp {
    pub digest: Vec<u8>,
    pub blocks: Vec<(u32, Vec<u8>)>,
    pub pending: bool,
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let (head, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(head)
    }
    fn byte(&mut self) -> Option<u8> {
        self.bytes(1).map(|b| b[0])
    }
    fn varuint(&mut self) -> Option<u64> {
        let mut n = 0;
        for shift in (0..50).step_by(7) {
            let b = self.byte()?;
            n += u64::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Some(n);
            }
        }
        None
    }
    fn varbytes(&mut self, least: u64, most: u64) -> Option<&'a [u8]> {
        let n = self.varuint().filter(|n| (least..=most).contains(n))?;
        self.bytes(n as usize)
    }
}

fn hash(op: u8, msg: &[u8]) -> Option<Vec<u8>> {
    match op {
        0x02 => Some(sha1::Sha1::digest(msg).to_vec()),
        0x03 => Some(ripemd::Ripemd160::digest(msg).to_vec()),
        0x08 => Some(sha2::Sha256::digest(msg).to_vec()),
        _ => None,
    }
}

/// Walks an .ots proof. None when it is not one.
pub fn read(proof: &[u8]) -> Option<Stamp> {
    let mut r = Reader(proof);
    if r.bytes(MAGIC.len())? != MAGIC || r.varuint()? != 1 {
        return None;
    }
    let size = match r.byte()? {
        0x02 | 0x03 => 20,
        0x08 => 32,
        _ => return None,
    };
    let digest = r.bytes(size)?.to_vec();
    let mut out = Stamp { digest: digest.clone(), blocks: Vec::new(), pending: false };
    walk(&mut r, digest, 0, &mut out)?;
    r.0.is_empty().then_some(out)
}

fn attestation(r: &mut Reader, out: &mut Stamp) -> Option<Option<u32>> {
    let kind = r.bytes(8)?;
    let mut p = Reader(r.varbytes(0, 8192)?);
    if kind == PENDING {
        let uri = p.varbytes(0, 1000)?;
        if !uri.iter().all(|c| c.is_ascii_alphanumeric() || b"-._/:".contains(c)) || !p.0.is_empty() {
            return None;
        }
        out.pending = true;
    } else if kind == BITCOIN {
        let height = p.varuint()?;
        return if p.0.is_empty() { u32::try_from(height).ok().map(Some) } else { None };
    }
    Some(None)
}

fn walk(r: &mut Reader, msg: Vec<u8>, depth: usize, out: &mut Stamp) -> Option<()> {
    if depth >= 256 {
        return None;
    }
    let mut block = None;
    let mut seen: HashSet<(u8, &[u8])> = HashSet::new();
    loop {
        let mut tag = r.byte()?;
        let more = tag == 0xff;
        if more {
            tag = r.byte()?;
        }
        if tag == 0x00 {
            block = attestation(r, out)?;
        } else {
            let arg = if matches!(tag, 0xf0 | 0xf1) { r.varbytes(1, 4096)? } else { &[] };
            let next = match tag {
                0xf0 => [&msg, arg].concat(),
                0xf1 => [arg, &msg].concat(),
                0xf2 => msg.iter().rev().copied().collect(),
                _ => hash(tag, &msg)?,
            };
            if next.len() > 4096 || !seen.insert((tag, arg)) {
                return None;
            }
            walk(r, next, depth + 1, out)?;
        }
        if !more {
            break;
        }
    }
    if let Some(height) = block {
        out.blocks.push((height, msg));
    }
    Some(())
}
