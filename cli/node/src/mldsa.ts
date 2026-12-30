/**
 * ML-DSA-65 signature checks (FIPS 204, algorithms 3 and 8) with node:crypto's SHAKE and nothing else: Node checks
 * these itself only from 24.7. It only ever checks public signatures, so it holds no secret and need not run in constant
 * time. The names are the standard's. The same check in Python: cli/python/src/tickerz/_mldsa.py.
 */
import { createHash } from "node:crypto";

const Q = 8380417, D = 13, K = 6, L = 5;
const TAU = 49, BETA = 196, OMEGA = 55;
const GAMMA1 = 1 << 19, GAMMA2 = (Q - 1) / 32;
const PUBLIC_KEY_BYTES = 1952, SIGNATURE_BYTES = 3309, CTILDE = 48, Z_BYTES = 640;

type Poly = number[];

const ZETAS = Array.from({ length: 256 }, (_, i) => {
  let e = 0;
  for (let b = 0; b < 8; b++) e |= ((i >> b) & 1) << (7 - b);
  let out = 1;
  for (let base = 1753; e; e >>= 1) {
    if (e & 1) out = (out * base) % Q;
    base = (base * base) % Q;
  }
  return out;
});

const shake = (bits: 128 | 256, data: Uint8Array, n: number): Buffer => createHash(`shake${bits}`, { outputLength: n }).update(data).digest();

function ntt(p: Poly): Poly {
  const w = [...p];
  let m = 0;
  for (let size = 128; size; size >>= 1) {
    for (let start = 0; start < 256; start += 2 * size) {
      const z = ZETAS[++m];
      for (let j = start; j < start + size; j++) {
        const t = (z * w[j + size]) % Q;
        w[j + size] = (w[j] - t + Q) % Q;
        w[j] = (w[j] + t) % Q;
      }
    }
  }
  return w;
}

function inverseNtt(p: Poly): Poly {
  const w = [...p];
  let m = 256;
  for (let size = 1; size < 256; size <<= 1) {
    for (let start = 0; start < 256; start += 2 * size) {
      const z = Q - ZETAS[--m];
      for (let j = start; j < start + size; j++) {
        const t = w[j];
        w[j] = (t + w[j + size]) % Q;
        w[j + size] = (z * ((t - w[j + size] + Q) % Q)) % Q;
      }
    }
  }
  return w.map((x) => (x * 8347681) % Q);
}

/** RejNTTPoly: 256 values under Q, three bytes at a time, the ones too large left out. */
function uniform(seed: Uint8Array): Poly {
  for (let n = 1008; ; n *= 2) {
    const raw = shake(128, seed, n), out: Poly = [];
    for (let i = 0; i < n && out.length < 256; i += 3) {
      const v = raw[i] | (raw[i + 1] << 8) | ((raw[i + 2] & 0x7f) << 16);
      if (v < Q) out.push(v);
    }
    if (out.length === 256) return out;
  }
}

/** SampleInBall: 49 places hold 1 or -1, the rest 0. */
function ball(seed: Uint8Array): Poly {
  next: for (let n = 272; ; n *= 2) {
    const raw = shake(256, seed, n), c: Poly = new Array<number>(256).fill(0);
    let at = 8;
    for (let i = 256 - TAU; i < 256; i++) {
      while (at < n && raw[at] > i) at++;
      if (at >= n) continue next;
      const j = raw[at++], b = i + TAU - 256;
      c[i] = c[j];
      c[j] = (raw[b >> 3] >> (b & 7)) & 1 ? Q - 1 : 1;
    }
    return c;
  }
}

/** 256 whole numbers of `bits` bits, lowest bit first. */
function unpack(raw: Uint8Array, bits: number): Poly {
  const out: Poly = [];
  let held = 0, have = 0;
  for (const b of raw) {
    held += b * 2 ** have;
    have += 8;
    while (have >= bits) {
      out.push(held % 2 ** bits);
      held = Math.floor(held / 2 ** bits);
      have -= bits;
    }
  }
  return out;
}

/** HintBitUnpack: the marked places of each row. Null for any writing but the one the standard allows. */
function hints(raw: Uint8Array): Set<number>[] | null {
  const out: Set<number>[] = [];
  let at = 0;
  for (let i = 0; i < K; i++) {
    const end = raw[OMEGA + i];
    if (end < at || end > OMEGA) return null;
    for (let j = at + 1; j < end; j++) if (raw[j] <= raw[j - 1]) return null;
    out.push(new Set(raw.subarray(at, end)));
    at = end;
  }
  return raw.subarray(at, OMEGA).some((b) => b !== 0) ? null : out;
}

/** Decompose: r = high * 2 * GAMMA2 + low. */
function decompose(r: number): [high: number, low: number] {
  let low = r % (2 * GAMMA2);
  if (low > GAMMA2) low -= 2 * GAMMA2;
  return r - low === Q - 1 ? [0, low - 1] : [(r - low) / (2 * GAMMA2), low];
}

/** True when `signature` is this key's ML-DSA-65 signature of `message` under `context`. */
export function mldsaVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array, context: Uint8Array = new Uint8Array()): boolean {
  if (publicKey.length !== PUBLIC_KEY_BYTES || signature.length !== SIGNATURE_BYTES || context.length > 255) return false;
  const ctilde = signature.subarray(0, CTILDE);
  const z = Array.from({ length: L }, (_, i) => unpack(signature.subarray(CTILDE + i * Z_BYTES, CTILDE + (i + 1) * Z_BYTES), 20).map((v) => GAMMA1 - v));
  const marked = hints(signature.subarray(CTILDE + L * Z_BYTES));
  if (!marked || z.some((p) => p.some((v) => Math.abs(v) >= GAMMA1 - BETA))) return false;
  const rho = publicKey.subarray(0, 32);
  const mu = shake(256, Buffer.concat([shake(256, publicKey, 64), Uint8Array.of(0, context.length), context, message]), 64);
  const c = ntt(ball(ctilde)), zs = z.map((p) => ntt(p.map((v) => (v + Q) % Q)));
  const packed = Buffer.alloc(K * 128);
  for (let r = 0; r < K; r++) {
    const t1 = ntt(unpack(publicKey.subarray(32 + r * 320, 352 + r * 320), 10).map((v) => v * 2 ** D));
    const row = zs.map((_, s) => uniform(Buffer.concat([rho, Uint8Array.of(s, r)])));
    const w = inverseNtt(c.map((ci, i) => (row.reduce((sum, a, s) => (sum + a[i] * zs[s][i]) % Q, 0) - ((ci * t1[i]) % Q) + Q) % Q));
    w.forEach((v, i) => {
      const [high, low] = decompose(v);
      const h = marked[r].has(i) ? (high + (low > 0 ? 1 : 15)) % 16 : high;
      packed[r * 128 + (i >> 1)] |= h << (4 * (i & 1));
    });
  }
  return shake(256, Buffer.concat([mu, packed]), CTILDE).equals(ctilde);
}
