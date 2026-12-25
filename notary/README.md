# The independent Notary

`tls-notary.yml` proves, once a month, that the $TARIFF input (Treasury Fiscal Data, Monthly Treasury Statement table 4, Customs Duties, `current_month_gross_rcpt_amt`) came unaltered from `api.fiscaldata.treasury.gov`.

1. `prove.sh` makes a fresh secp256k1 Notary key in memory, starts the Notary, and fetches the month's row with the Prover over [TLSNotary](https://github.com/tlsnotary/tlsn) v0.1.0-beta.1 MPC-TLS. The Notary signs what it saw. The key is never written down.
2. It checks the presentation (`tickerz-notary verify`): the server name is `api.fiscaldata.treasury.gov` under the Mozilla roots, every byte sent and received is revealed, and the row is the month asked for.
3. `actions/attest` signs the presentation's SHA-256 and `statement.json` (the Notary public key, the URL, the value, the run) with a Sigstore certificate that names this workflow, the commit and the run. The signature is logged in Sigstore's public transparency log.
4. The commit job writes `tls-proofs/TARIFF/<period>.json`: the statement, the presentation (base64) and the Sigstore bundle.

To check one yourself:

```bash
jq -r .presentation_base64 tls-proofs/TARIFF/2026-11-01.json | base64 -d > p.tlsn
gh attestation verify p.tlsn --repo tickerzhq/tickerz-open --signer-workflow tickerzhq/tickerz-open/.github/workflows/tls-notary.yml
cargo run --release --manifest-path notary/Cargo.toml -- verify p.tlsn "$(jq -r .statement.notary_key tls-proofs/TARIFF/2026-11-01.json)" api.fiscaldata.treasury.gov
```

What it does not prove: that the Treasury's number is right, or that a later revision matches. What you still trust: GitHub to run this public code as committed, and Sigstore's certificate authority and log. A maintainer could change the workflow; the certificate names the commit, so a reader can read the code that made each proof.
