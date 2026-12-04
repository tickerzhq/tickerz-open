# Verify a day on Bitcoin and on Base

Check the newest Tickerz Close two ways: its daily proof (the exact JSON that was hashed and its OpenTimestamps file, the checks `npm run verify` runs, from `src/seal.ts`), and its EAS attestation on Base, read from a public Base node. The attestation's field layout is read from the EAS schema registry, so the script decodes whatever the schema says.

```
npm ci
npx tsx cookbook/verify-a-day/verify-day.ts
BASE_RPC_URL=https://your-base-node npx tsx cookbook/verify-a-day/verify-day.ts
```

Three requests to tickerz.com and three calls to a Base node. Exits 0 only when every check passes.

Run on Dec 4 2026:

```
The Close of 2026-12-02: 11 rows, proof stamped on 2026-12-03
  ok   digest    sha256(canonical_json) = cbd98100dc7fb976c35a9e127eb945501e5c086c54d3a63a4eee63f1e62164c9
  ok   day       kind index_seal, day 2026-12-03
  ok   canonical 18 rows rebuilt with the published key order
  ok   ots       .ots commits to cbd98100dc7fb976c35a9e127eb945501e5c086c54d3a63a4eee63f1e62164c9
  ok   ots_same  the JSON's proof and the .ots file are the same bytes
  ok   close     the Close names the same digest

EAS on Base, attestation 0x7626cd4bc3eb3b9990b22deac52075feaea0ec5b0f4ea0417b592605a71c6b12
  schema    uint32 closeDay,bytes32 sealDigest,bytes32[] tickers,uint32[] periods,uint128[] valuesE6,uint8[] scores
  attester  0x2D4A1c7e1069aD62d45b7218524cf01f67A68F74, made 2026-12-03T12:50:11.000Z
  ok   revocable no, revoked no
  ok   digest    the attestation holds cbd98100dc7fb976c35a9e127eb945501e5c086c54d3a63a4eee63f1e62164c9
  ok   rows      11 of 11 Close rows match the attestation

Finish on Bitcoin: npm run verify -- 2026-12-03, then ots verify proofs/tickerz-seal-2026-12-03.json.ots
```

The last step needs the OpenTimestamps client (`pip install opentimestamps-client`) and a Bitcoin node, or the two files dropped on https://opentimestamps.org. The README's "Verify a day's proof" section walks through it by hand.

A contract reads the same attestation with `getAttestation(uid)` on EAS at `0x4200000000000000000000000000000000000021`; the uid is `attestation.uid` in `GET https://tickerz.com/api/v1/indices/close`.
