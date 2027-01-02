# tickerz

The Tickerz API for TypeScript and JavaScript, and the `tickerz` command. The client in this repository has typed methods generated from the [checked-in OpenAPI spec](https://github.com/tickerzhq/tickerz-open/blob/main/cli/openapi.json). Method names are operation IDs. No key, no account, no runtime dependencies. Node 18 or later, Bun, Deno and browsers with `fetch`.

**Check your version.** [npm 0.3.2](https://registry.npmjs.org/tickerz/0.3.2) has 40 API operations. The [0.8.2 source](https://github.com/tickerzhq/tickerz-open/tree/00d388ed5dce9fc3b0587368d64fe16206d244b6/cli/node) has 105. Check the [latest npm release](https://registry.npmjs.org/tickerz/latest) before using the newer methods. Run `tickerz ops` to see the operations in your installation. For a route your client lacks, use the [HTTP API](https://tickerz.com/openapi.json).

To verify a dated reading without building from source, use the [Python CLI](https://pypi.org/project/tickerz/): `uvx tickerz verify layoffs 2026-12-19 --json`.

```
npm i -g tickerz
```

In a project, `npm install tickerz` adds the client.

## The client

```ts
import { Tickerz } from "tickerz";

const tz = new Tickerz();

const mints = await tz.getIndex("MINTS");               // one index: every period, as first published and revised
const answer = await tz.getNumber({ q: "how many memecoins launched yesterday" });
const check = await tz.checkNumber({ ticker: "JOBS", claim: "64k" });   // match, match_rounded, no_match, unverified
const board = await tz.getBoard();                      // the Terminal: the Virgil score of each coin and US stock, how far it is from its own normal
const rule = await tz.getIndexRule("JOBS");             // the counting rule, its version and hash
const report = await tz.getIndexReport("JOBS");         // the signed report of the newest print
const csv = await tz.getIndexHistoryCsv("CPI");         // one row per complete period
```

Methods return typed JSON, CSV text, or proof bytes according to the operation and its `format` argument. For example, `getIndexProof()` returns proof metadata and `getIndexProof({ format: "ots" })` returns a `Uint8Array`. `tz.request("getIndex", { path: { ticker: "MINTS" } })` uses the same response formats. `OPERATIONS` lists the methods, paths and prices.

Options: `new Tickerz({ baseUrl, apiKey, headers, fetch, timeoutMs, maxRetries })`. `baseUrl` reads `TICKERZ_BASE_URL` and `apiKey` reads `TICKERZ_API_KEY` when set; no free route needs a key today. 429 and 5xx answers are retried twice, honouring `Retry-After`.

Errors: a 4xx or 5xx throws `TickerzError` with `status` and `problem`, the RFC 9457 body. In the 0.8.2 client, four deeper reads are paid per call (`getHistory` $0.10, `getBoardAt` $0.05, `getReceiptsFull` $0.10, `getGym` $0.10); called without payment they throw `PaymentRequiredError` with `price` and the 402 `challenge`. To pay, pass an x402 client's fetch as `fetch`, or its header in `headers`. Terms: https://tickerz.com/.well-known/x402

## Methods in the repository version

The examples in this section use the 0.8.2 client. The 0.3.2 package does not include `getIndexPlatforms`, `requestSigned`, `getIndexReceipt` or the `tickerz/receipt` export.

```ts
// Content moderation decisions by day for the selected platform.
const month = await tz.getIndexPlatforms("MODBOT", { month: "2026-12", platform: "tiktok" });
```

## Signed answers

The 0.8.2 client can verify signed answers. tickerz.com signs most open JSON answers to a GET. `requestSigned` calls an operation, checks the signature and gives back the answer with a copy to keep:

```ts
import { checkAnswer } from "tickerz";

const { data, saved, key } = await tz.requestSigned("getNumber", { query: { q: "initial jobless claims" } });
// data: the answer. saved: url, body and headers, plain JSON to store. key: store it apart from the copy.

(await checkAnswer(saved, [key])).ok;   // any time later, with no request
```

An answer that is unsigned, changed or for another address throws `AnswerCheckError` with the `reason`. Some answers are never signed, such as CSV and errors. `tz.answerKeys()` reads the current key from tickerz.com. Do not trust a key that came with someone else's copy. The signature proves Tickerz sent the answer, not that a number is right.

## Check a number yourself

`verify`, `at` and `wait` came in 0.7.0. The commands below require a CLI with those features. With npm 0.3.2, use the Python CLI instead: `uvx tickerz verify mints`.

```
tickerz verify mints                          the newest number the API gives
tickerz verify mints 2026-12-26               one day's
tickerz verify mints --forecast               the forecast of the next one
tickerz verify --series EPR                   a dataset's daily count
tickerz verify mints --save receipt.json      keep the receipt
tickerz verify receipt.json --offline         check it with no request
```

A receipt is a JSON file with a number, its signatures and its timestamps. On your machine, `verify` checks the publisher's Ed25519 and ML-DSA-65 signatures, the recount's signature, the daily seal, and the OpenTimestamps proof down to its Bitcoin block. The keys are in the package, so it need not trust tickerz.com for them. The seal is compared with the copy on GitHub. The block is read from blockstream.info, or mempool.space when that does not answer, and its header must show the work of a real Bitcoin block.

Each check prints pass, fail or skip with its reason. A check can be skipped and the receipt still accepted. To require one, name it: `--require bitcoin_stamp,cosignatures`. A forecast asked for by day needs its seal on GitHub, since a forecast alone does not show when it was made. It says a Bitcoin block holds a number only when GitHub also has the day's seal. The block's work and time are checked here; its height is the explorer's word, and the line names the explorer.

It shows that Tickerz published the number and, when a block holds it, that it existed by then. It does not show that the source was right. To count a number again from its source, use [`npm run receipt`](https://github.com/tickerzhq/tickerz-open#check-a-receipt).

The following Node example needs the repository client, not npm 0.3.2.

```ts
import { RECOUNT_KEYS, checkReceipt } from "tickerz/receipt";   // Node only

const { receipt } = await tz.getIndexReceipt("MINTS");
const v = checkReceipt(receipt, { recountKeys: RECOUNT_KEYS, require: ["seal_entry"] });
v.ok; v.checks;   // { id, status: "pass" | "fail" | "skip", detail }
```

`confirmReceipt` adds the two online steps.

## The command

Use `tickerz --help` to see which commands your version supports. This list describes the repository version.

```
tickerz mints
tickerz list
tickerz ask "how many people were in nyc shelters"
tickerz check jobs 64k
tickerz at jobs 2026-12-10
tickerz verify mints
tickerz wait mints && ./my-script
tickerz search evictions
tickerz board --class crypto
tickerz status
tickerz ops
tickerz api getIndexRule ticker=jobs
```

`--json` on any command prints one JSON document. A script can branch on the exit code:

| Code | Meaning |
| --- | --- |
| 0 | Yes, or done |
| 1 | Not found, not clear which index, or the command was written wrong |
| 2 | It could not be read |
| 3 | `check`: the claim does not match. `verify`: refused |
| 4 | The route is paid |
| 5 | `wait`: no new number in time |

`at` gives the number as it stood on a past day, and what it was changed to since. `wait` reads an index every five minutes and returns when its next number is out; `--every` and `--timeout` are in seconds, and `--period 2027-01` waits for that one. Colour follows `NO_COLOR` and turns off when the output is not a terminal. Requests send `User-Agent: tickerz-cli/<version>`.

The forecast is display only. The Virgil score says how far an asset is from its own normal, not whether it is good.

The client is generated from the spec by `node codegen/gen.mjs` in the [cli folder](https://github.com/tickerzhq/tickerz-open/tree/main/cli); `npm test` fails while it is stale. Once a day a job compares the spec with tickerz.com/openapi.json and, when they differ, prepares updated clients. [Publication](https://github.com/tickerzhq/tickerz-open/blob/main/.github/workflows/cli-release.yml) is separate for npm and PyPI. Check the registry you install from. A change that would break a program stops it and opens an issue labelled `sdk-drift`. The same client in Python is in [cli/python](https://github.com/tickerzhq/tickerz-open/tree/main/cli/python).

MIT licence.
