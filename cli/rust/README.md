# tickerz-verify

One file that checks a Tickerz receipt: the publisher's Ed25519 and ML-DSA-65 signatures, the recount's signature, the daily seal and its Bitcoin block. It is written in Rust, and the rules for accepting a receipt are in [Tock](https://tock.tickerz.com). It gives the same answer, check by check, as `tickerz verify` in Node and Python.

Use it for three things the packages do not do:

- **In a web page.** `pkg/tickerz_verify.wasm` is 335 KB (130 KB compressed) and needs no server.
- **Many receipts at once.** It checks a folder on every core.
- **The signature log.** It checks every signature in [`signatures/`](../../signatures), and that each file names the one before it.

For one number, `uvx tickerz verify mints` is enough.

## On the command line

```bash
cargo install --locked --git https://github.com/tickerzhq/tickerz-open tickerz-verify
```

```bash
curl -s https://tickerz.com/api/v1/indices/mints/receipt | tickerz-verify -
```

```bash
tickerz-verify signatures
```

Exit 0 means everything given was accepted, 3 that something was refused, 1 that a file could not be read. `--offline` uses no network, `--require bitcoin_stamp` refuses a receipt whose check was skipped, and `--json` prints one answer a line.

It does not check the Bitcoin stamp beside each file of the signature log. `npm run logged` does.

## In a web page

```js
import { load } from "./verify.mjs";
const { verify } = await load(fetch("tickerz_verify.wasm"));
const { ok, anchored, checks } = await verify(receipt);
```

`verify.mjs` fetches the seal's copy on GitHub and the Bitcoin block. The `.wasm` opens no connection. With `{ offline: true }` nothing is fetched.

## How fast

Medians on a 4 core cloud machine, Dec 30 2026:

| | Rust | Node | Python |
|---|---|---|---|
| One receipt, offline, from start to exit | 4 ms | 53 ms | 85 ms |
| 1,000 receipts, offline | 0.27 s | | |
| The 1,619 signatures in the log that day | 24 ms, from start to exit | 293 ms, in a process already running (`src/signature-log.ts`) | |

## How it is checked

- `test/cliReceipt.test.ts` runs the `.wasm` beside Node, Python and `src/receipt.ts` on 1,205 damaged receipts, then beside Node on 400 more against explorers and a GitHub that answer truly, wrongly or not at all.
- `tests/vectors.rs` runs Project Wycheproof's Ed25519 cases and the shared ML-DSA-65 ones.
- `tests/verdict.rs` runs the rules in `src/verdict.tock` on all 4,096 combinations of six results.
- `tests/log.rs` changes the signature log eight ways, and each is refused.
- `tests/fuzz.rs` sends 20,000 broken questions. None crashes it, and no altered number is accepted.
- `build.sh` gives the same bytes from the same source. The `rust-verify` workflow builds it again on every change, compares it with `pkg/SHA256SUMS` and attests it.

The ML-DSA-65 crate, [`ml-dsa`](https://crates.io/crates/ml-dsa), says it has never been independently audited. A receipt also carries an Ed25519 signature, and needs both.

## To change a rule

Edit `src/verdict.tock`, then run `TOCK=path/to/tock ./tock.sh`. It writes `src/verdict.rs`; a test fails when the two differ.
