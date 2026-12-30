"""ML-DSA-65 signature checks (FIPS 204, algorithms 3 and 8) with the standard library only, which has none. It only
ever checks public signatures, so it holds no secret and need not run in constant time. The names are the standard's."""

from __future__ import annotations

import hashlib
from typing import List, Optional, Tuple

Q, D, K, L = 8380417, 13, 6, 5
TAU, BETA, OMEGA = 49, 196, 55
GAMMA1, GAMMA2 = 1 << 19, (8380417 - 1) // 32
PUBLIC_KEY_BYTES, SIGNATURE_BYTES = 1952, 3309
CTILDE, Z_BYTES = 48, 640

ZETAS = [pow(1753, int(f"{i:08b}"[::-1], 2), Q) for i in range(256)]

Poly = List[int]


def _shake256(data: bytes, n: int) -> bytes:
    return hashlib.shake_256(data).digest(n)


def _ntt(p: Poly) -> Poly:
    w, m, size = list(p), 0, 128
    while size:
        for start in range(0, 256, 2 * size):
            m += 1
            z = ZETAS[m]
            for j in range(start, start + size):
                t = z * w[j + size] % Q
                w[j + size] = (w[j] - t) % Q
                w[j] = (w[j] + t) % Q
        size >>= 1
    return w


def _inverse_ntt(p: Poly) -> Poly:
    w, m, size = list(p), 256, 1
    while size < 256:
        for start in range(0, 256, 2 * size):
            m -= 1
            z = -ZETAS[m]
            for j in range(start, start + size):
                t = w[j]
                w[j] = (t + w[j + size]) % Q
                w[j + size] = z * (t - w[j + size]) % Q
        size <<= 1
    return [x * 8347681 % Q for x in w]


def _uniform(seed: bytes) -> Poly:
    """RejNTTPoly: 256 values under Q, three bytes at a time, the ones too large left out."""
    n = 1008
    while True:
        raw = hashlib.shake_128(seed).digest(n)
        out = [v for i in range(0, n, 3) if (v := raw[i] | raw[i + 1] << 8 | (raw[i + 2] & 0x7F) << 16) < Q]
        if len(out) >= 256:
            return out[:256]
        n *= 2


def _ball(seed: bytes) -> Poly:
    """SampleInBall: 49 places hold 1 or -1, the rest 0."""
    n = 272
    while True:
        raw = _shake256(seed, n)
        signs, at, c = int.from_bytes(raw[:8], "little"), 8, [0] * 256
        for i in range(256 - TAU, 256):
            while at < n and raw[at] > i:
                at += 1
            if at >= n:
                break
            j, at = raw[at], at + 1
            c[i], c[j] = c[j], 1 - 2 * (signs >> (i + TAU - 256) & 1)
        else:
            return c
        n *= 2


def _unpack(raw: bytes, bits: int) -> Poly:
    n, mask = int.from_bytes(raw, "little"), (1 << bits) - 1
    return [n >> (bits * i) & mask for i in range(256)]


def _hints(raw: bytes) -> Optional[List[List[int]]]:
    """HintBitUnpack: the marked places of each row. None for any writing but the one the standard allows."""
    out: List[List[int]] = []
    at = 0
    for i in range(K):
        end = raw[OMEGA + i]
        if end < at or end > OMEGA:
            return None
        row = list(raw[at:end])
        if any(b <= a for a, b in zip(row, row[1:])):
            return None
        out.append(row)
        at = end
    return None if any(raw[at:OMEGA]) else out


def _high(r: int) -> Tuple[int, int]:
    """Decompose: r = high * 2 * GAMMA2 + low."""
    low = r % (2 * GAMMA2)
    if low > GAMMA2:
        low -= 2 * GAMMA2
    return (0, low - 1) if r - low == Q - 1 else ((r - low) // (2 * GAMMA2), low)


def verify(public_key: bytes, message: bytes, signature: bytes, context: bytes = b"") -> bool:
    """True when signature is this key's ML-DSA-65 signature of message under context."""
    if len(public_key) != PUBLIC_KEY_BYTES or len(signature) != SIGNATURE_BYTES or len(context) > 255:
        return False
    ctilde = signature[:CTILDE]
    z = [[GAMMA1 - v for v in _unpack(signature[CTILDE + i * Z_BYTES : CTILDE + (i + 1) * Z_BYTES], 20)] for i in range(L)]
    hints = _hints(signature[CTILDE + L * Z_BYTES :])
    if hints is None or any(abs(v) >= GAMMA1 - BETA for p in z for v in p):
        return False
    rho = public_key[:32]
    mu = _shake256(_shake256(public_key, 64) + bytes([0, len(context)]) + context + message, 64)
    c, zs = _ntt(_ball(ctilde)), [_ntt(p) for p in z]
    packed = b""
    for r in range(K):
        t1 = _ntt([v << D for v in _unpack(public_key[32 + r * 320 : 352 + r * 320], 10)])
        row = [_uniform(rho + bytes([s, r])) for s in range(L)]
        w = _inverse_ntt([(sum(row[s][i] * zs[s][i] for s in range(L)) - c[i] * t1[i]) % Q for i in range(256)])
        marked, high = set(hints[r]), []
        for i in range(256):
            h, low = _high(w[i])
            high.append((h + (1 if low > 0 else -1)) % 16 if i in marked else h)
        packed += bytes(high[i] | high[i + 1] << 4 for i in range(0, 256, 2))
    return _shake256(mu + packed, CTILDE) == ctilde
