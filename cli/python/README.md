# tickerz

The Tickerz API for Python, and the `tickerz` command. Every route in [openapi.json](https://tickerz.com/openapi.json) is a method, named by its operationId in snake_case, with TypedDicts for the answers. No key, no account. Standard library only. Python 3.10 or later.

```
pip install tickerz
```

## The client

```python
from tickerz import Tickerz

tz = Tickerz()

mints = tz.get_index("MINTS")              # one index: every period, as first published and revised
answer = tz.get_number(q="how many memecoins launched yesterday")
check = tz.check_number(claim="64k", ticker="JOBS")   # match, match_rounded, no_match, unverified
board = tz.get_board()                     # the Terminal: the Virgil score of each coin and US stock, how far it is from its own normal
rule = tz.get_index_rule("JOBS")           # the counting rule, its version and hash
report = tz.get_index_report("JOBS")       # the signed report of the newest print
csv = tz.get_index_history_csv("CPI")      # one row per complete period
month = tz.get_index_platforms("MODBOT", month="2026-12", platform="tiktok")
# content moderation decisions by day: how many the platform reported, and the share made fully by machines
```

Methods return typed JSON, CSV text, or proof bytes according to the operation and its `format_` argument. For example, `get_index_proof()` returns proof metadata and `get_index_proof(format_="ots")` returns `bytes`. `tz.request("getIndex", path={"ticker": "MINTS"})` uses the same response formats. `tickerz.OPERATIONS` lists the methods, paths and prices.

Options: `Tickerz(base_url=None, api_key=None, headers=None, timeout=30.0, max_retries=2, send=None)`. `base_url` reads `TICKERZ_BASE_URL` and `api_key` reads `TICKERZ_API_KEY` when set; no free route needs a key today. `send` replaces the transport (tests, proxies). 429 and 5xx answers are retried twice, honouring `Retry-After`.

Errors: a 4xx or 5xx raises `TickerzError` with `status` and `problem`, the RFC 9457 body. Four deeper reads are paid per call (`get_history` $0.10, `get_board_at` $0.05, `get_receipts_full` $0.10, `get_gym` $0.10); called without payment they raise `PaymentRequiredError` with `price` and the 402 `challenge`. To pay, put an x402 client's header in `headers`. Terms: https://tickerz.com/.well-known/x402

## Signed answers

tickerz.com signs most open JSON answers to a GET. `request_signed` calls an operation, checks the signature and gives back the answer with a copy to keep:

```python
from tickerz import check_answer

a = tz.request_signed("getNumber", query={"q": "initial jobless claims"})
a.data        # the answer
a.saved       # url, body and headers: plain JSON to store
a.key         # the public key it was checked with: store it apart from the copy

check_answer(a.saved, [a.key]).ok   # any time later, with no request
```

An answer that is unsigned, changed or for another address raises `AnswerCheckError` with the `reason`. Some answers are never signed, such as CSV and errors. `tz.answer_keys()` reads the current key from tickerz.com. Do not trust a key that came with someone else's copy. The signature proves Tickerz sent the answer, not that a number is right.

## Check a number yourself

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

```python
from tickerz import check_receipt
from tickerz.receipt import RECOUNT_KEYS

r = tz.get_index_receipt("MINTS")["receipt"]
v = check_receipt(r, recount_keys=RECOUNT_KEYS, require=["seal_entry"])
v.ok, v.checks   # each check: id, status (pass, fail or skip), detail
```

`confirm_receipt` adds the two online steps.

## The command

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
python -m tickerz cpi
```

`tickerz --help` lists every command. `--json` on any command prints one JSON document. A script can branch on the exit code:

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

The client is generated from the spec by `node codegen/gen.mjs` in the [cli folder](https://github.com/tickerzhq/tickerz-open/tree/main/cli). Once a day a job compares the spec with tickerz.com/openapi.json and, when they differ, updates and releases both clients. A change that would break a program stops it and opens an issue labelled `sdk-drift`. The same client for TypeScript is in [cli/node](https://github.com/tickerzhq/tickerz-open/tree/main/cli/node).

MIT licence.
