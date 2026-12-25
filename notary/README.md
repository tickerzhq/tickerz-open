# The independent Notary

`tls-notary.yml` proves, once a month for each ticker, that its input came unaltered from `api.fiscaldata.treasury.gov`. [`sources.json`](sources.json) names each one's dataset, filter, field and row: $TARIFF and $REFUNDS (Monthly Treasury Statement table 4, Customs Duties, gross receipts and refunds) and $GIFT (gifts to reduce the public debt).

1. `prove.sh` makes a fresh secp256k1 Notary key in memory, starts the Notary, and fetches the month's row with the Prover over [TLSNotary](https://github.com/tlsnotary/tlsn) v0.1.0-beta.1 MPC-TLS. The Notary signs what it saw. The key is never written down.
2. It checks the presentation (`tickerz-notary verify`): the server name is `api.fiscaldata.treasury.gov` under the Mozilla roots, every byte sent and received is revealed, the server answered 200, and the row is the month asked for.
3. `actions/attest` signs the presentation's SHA-256 and `statement.json` (the Notary public key, the URL, the value, the run) with a Sigstore certificate that names this workflow, the commit and the run. The signature is logged in Sigstore's public transparency log.
4. The commit job writes `tls-proofs/<TICKER>/<period>.json`: the statement, the presentation (base64) and the Sigstore bundle.

To check one yourself:

```bash
jq -r .presentation_base64 tls-proofs/TARIFF/2026-11-01.json | base64 -d > p.tlsn
gh attestation verify p.tlsn --repo tickerzhq/tickerz-open --cert-identity https://github.com/tickerzhq/tickerz-open/.github/workflows/tls-notary.yml@refs/heads/main
cargo run --release --manifest-path notary/Cargo.toml -- verify p.tlsn "$(jq -r .statement.notary_key tls-proofs/TARIFF/2026-11-01.json)" api.fiscaldata.treasury.gov
```

What it does not prove: that the Treasury's number is right, or that a later revision matches. What you still trust: GitHub to run this public code as committed, and Sigstore's certificate authority and log. A maintainer could change the workflow, so read the commit the certificate names.

## The verifier tickerz.com runs

[`verifier/`](../verifier) is the source of the wasm that checks these proofs on tickerz.com, in its API, its MCP server and in a reader's browser. `verifier/build.sh` builds it with a pinned compiler, locked crates and fixed paths, so the same source gives the same bytes anywhere. `wasm-verifier.yml` rebuilds it on GitHub's machines on every change, fails if the bytes differ from [`verifier/SHA256SUMS`](../verifier/SHA256SUMS), and attests them. To check the file tickerz serves:

```bash
gh attestation verify zktls_bg.wasm --repo tickerzhq/tickerz-open --cert-identity https://github.com/tickerzhq/tickerz-open/.github/workflows/wasm-verifier.yml@refs/heads/main
```
