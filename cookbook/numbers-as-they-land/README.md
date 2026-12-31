# Numbers as they land, in Blood

A small program that prints each new Tickerz number as one line of JSON the moment Tickerz sends it. It is written in [Blood](https://github.com/anomalyco/blood) and builds to one file of about 2 MB.

Blood calls itself early pre-alpha, and its bindings to AWS-LC, which checks the signatures here, are unaudited. Where it matters, check signatures with a [Standard Webhooks](https://www.standardwebhooks.com) library.

```
cd cookbook/numbers-as-they-land
blood test
blood build -o numbers
./numbers
```

Tickerz sends to a public https address, so put a tunnel or your own proxy in front of port 8787 (`PORT` picks another). Then subscribe:

```
curl -X POST https://tickerz.com/api/webhooks/subscribe \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","url":"https://your-address.example/","events":["number.recorded","number.signed"],"tickers":["CPI","JOBS"]}'
```

The program answers the challenge, and `curl` prints your `secret`, once, and `resume`, the address that turns the subscription on again if it stops. Start the program again with the secret:

```
TICKERZ_WEBHOOK_SECRET=whsec_... ./numbers >> numbers.jsonl
```

- A delivery with a wrong signature, or one more than five minutes old, gets a 401 and is not printed.
- It answers 200 only once the line is written. Until then, or while the program is off, Tickerz tries again: ten times over about three days, and the numbers after it wait their turn. After the tenth try the subscription stops. Open `resume` and it goes on from the number it stopped at.
- A number that comes twice is printed once. After a restart it can be printed again, with the same `id`.
- `number.recorded` can still be revised. `number.signed` carries the Oracle's signed report, which [check-a-signed-report](../check-a-signed-report) verifies.

Tested on Dec 31 2026 with Blood 0.0.28 on Linux.
