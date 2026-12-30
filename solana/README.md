# Tickerz numbers on Solana

Two programs.

- [`tickerz_oracle`](#the-oracle-program) is live on mainnet. Tickerz writes its newest numbers there.
- [`tickerz_numbers`](#any-signed-number-carried-by-anyone) is **not deployed yet, and not audited**. It keeps any number Tickerz signed. A market can settle on the ones that are recounted and marked settleable.

## Any signed number, carried by anyone

1. Tickerz signs each number with Ed25519. For some tickers the public recount in this repo counts the number again from the source and signs too, with a second key. Once the number is final it signs that final report itself, `final_cosignature` in the signed report. Tickerz holds both keys.
2. Anyone sends the signed report to `tickerz_numbers`. The program writes the signed text again from its fields, checks the signatures against two keys fixed in its code and keeps the number. One without the recount's signature is kept too, and marked so.
3. Any program reads it.

There is no owner, admin or fee. Tickerz cannot stop a number from being carried, and nobody can write one that was not signed. A final number sits after the provisional one, and a correction after both. Nothing is written over, but for provisional numbers past the 1,000th. The program is meant to be deployed without an upgrade key. A key that leaks cannot be replaced in it: a new program would be deployed with a new key.

A recount key of your own ([own-recount/README.md](../own-recount/README.md)) needs its own build and program id: change `declare_id` and `RECOUNT` in `programs/tickerz_numbers/src/lib.rs`, and `PROGRAM` and `RECOUNT` in `carry.ts`. Neither build is deployed or audited.

Without the recount's key, a thief who holds the publisher's cannot make a number count as recounted, not even by signing a second final report for a number the recount did sign. They also cannot keep a recounted number out:

- A period takes one recounted number, and takes it whatever was carried before it. Until then a period with 1,000 numbers grows no more by provisional ones: a later one takes the place of the last. So nobody can fill the account, and a full period settles every question as an empty one does.
- A report dated later than now, or before its own period began, is refused.

They can keep out a number the recount has not signed, and Tickerz's own correction of a number: a false one that arrives first takes its place. No market pays on either.

They can still sign a false correction, because the recount does not sign corrections. A market waiting for that number is then void. They can do it from the moment the final number is signed until a day after its recount is carried, so carry the two together as soon as both exist.

| Instruction | What it does |
|---|---|
| `carry` | Keeps a signed number, with the recount's signature when it comes with one. One that is here already changes nothing, unless it now comes with that signature |
| `resolve` | Settles a yes or no market on [MetaDAO's conditional vault](https://github.com/metaDAOproject/programs) |

`npm run carry -- JOBS YOUR_ADDRESS` prints the transaction that carries the newest $JOBS number, for your own wallet to send once the program is deployed (run `npm ci` in `solana/` first). `carry.ts` makes them from any signed report. Neither holds a key or sends anything. A correction is taken only after the report it corrects: put that report's hash, printed as `carry_first`, after your address to carry it. A number takes about 30,000 compute units.

Most reports fit an ordinary transaction, which holds 1,232 bytes. $LAYOFFS does not: since Dec 24, 2026 it signs the 53 jurisdiction counts it adds up. Send it in a [version 1 transaction](https://solana.com/upgrades/larger-transaction-sizes) (4,096 bytes) with the limits in `carry.ts`. The program takes a report of 3,072 bytes at most, as the EVM contracts do, and one that long still fits.

### What it costs

Rent on mainnet on Dec 30, 2026, paid once by whoever carries. Each transaction also pays Solana's fee for each signature: yours, the publisher's and, when it is there, the recount's.

| | SOL |
|---|---|
| Once per ticker and rule, for the account that holds its newest number | 0.00123 |
| Each period, with its provisional and final number | 0.00123 |
| Deploying the program, once | 0.538 |

### Read a number

`newestAddress` in `carry.ts` gives one address per ticker and counting rule. It never changes, but a new version of the rule has a new address. `periodAddress` gives the address with every number of one period. A number is filed under the hash of its rule, so a program that names a rule is never handed a number counted another way. The exception is a correction made because the rule was wrong. It is signed under the new rule and filed with the number it corrects, with status 2 and the new rule's version.

The newest account, little endian, after its 8 byte tag: ticker (20 bytes, zero padded), rule hash (32), then two entries of 144 bytes, the newest number and the newest one the recount signed. An entry is the period's start (8), then the number:

| Bytes | Field |
|---|---|
| 8 | value, signed. Divide by 10 to the power of `decimals` |
| 8 | when Tickerz signed it, UTC seconds |
| 8 | when it reached this program. 0 means the entry is empty |
| 8 | when the recount's signature reached it, 0 before |
| 32 | sha256 of the signed report |
| 32 | the report it finalized or corrected |
| 32 | sha256 of the unit |
| 4 | the rule's version |
| 1 | decimals |
| 1 | 0 provisional, 1 final, 2 corrected |
| 1 | 0 hour, 1 day, 2 week, 3 month |
| 1 | 1 when the rule lets a market settle on it |

When the newest recounted number is corrected, its entry holds the correction and the recount's time goes back to 0. Check that time before you use the number.

The period's account, after its 8 byte tag: ticker (20), rule hash (32), the period's start (8), how many numbers it holds (4), the place of the recounted one (4, 1 for the first, 0 for none), then each number as above.

### Settle a market

A market is a question on the vault with two outcomes, yes then no, and this program as its oracle. The question names the ticker, its rule, the period, when the period ends, the threshold and a deadline. Yes means above the threshold; equal is no. `openMarket` in `carry.ts` makes it. It refuses one whose ticker, rule, decimals, dates or deadline do not fit the signed report you hand it. Anyone can call `resolve`.

It pays yes or no only on a number that is final, marked settleable by its rule and signed by the recount, that reached the program with the recount's signature before the deadline. It waits a day after that. A correction carried within the day stops it: the market never settles on the corrected number. When the day is over the answer is fixed. In every other case `resolve` fails until the deadline, and after it the market is void and pays both sides half.

Carry the final number together with its recount before the deadline. One that was signed but never carried counts as one that never came, and the market is void.

What it cannot do:

- The vault lets anyone open any question, one that can only be void included. Before you buy a side, run `checkQuestion` from `carry.ts` on the question with a report Tickerz signed. It checks the signature, the rule, the dates and that the deadline is ahead. It cannot see what is already kept here, or a rule Tickerz changed after that report.
- A market made after a number was corrected still pays on the number as first made final, or is void if the correction came within the day. Read the period's account before you buy a side.
- It knows only what has been carried. It cannot see a correction nobody brings, a number Tickerz has put on hold, or one it has withdrawn without signing a correction. `GET https://tickerz.com/api/indices/{ticker}/build?period=YYYY-MM-DD&rule=HASH&above=N` answers those, in `decision.state`.
- MetaDAO can upgrade the vault, and the vault holds the money.

This program is Tickerz's own. MetaDAO does not run, list or endorse it. Tickerz publishes the number and never runs a market. Which numbers can settle is on [tickerz.com/methodology](https://tickerz.com/methodology), and settling on one takes the [settlement license](https://tickerz.com/terms/settlement-license).

### Test it

`cargo-build-sbf` comes with the [Solana CLI](https://solana.com/docs/intro/installation).

```bash
cd solana && cargo-build-sbf --manifest-path programs/tickerz_numbers/Cargo.toml && npm ci && npm test
```

The tests run the compiled program in a Solana VM on your machine, with no network:

- real signed reports from tickerz.com, provisional and final
- every field of a real report changed, one at a time
- 250 generated reports, a period filled with 1,000 false numbers, on which questions made at random still settle as they do in `evm/settle.ts`, second final reports and corrections, signed by keys that replace the pinned ones in the compiled file. The program has no test switch
- every question in [`evm/settle-cases.json`](../evm/settle-cases.json), and 400 made at random. The answers are the ones `evm/settle.ts` gives, which the EVM contracts and the [Lean model](../lean/README.md#settlement) are held to as well
- whole markets on the vault's mainnet bytes: tokens in, the number settles it, the winning side is paid
- `npm run vault` compares those bytes with mainnet

## The Oracle program

Program [`838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o`](https://explorer.solana.com/address/838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o), live on mainnet since Dec 2, 2026. It keeps one account per ticker with its newest signed numbers. The account's layout is at the top of `programs/tickerz_oracle/src/lib.rs`, and the [methodology](https://tickerz.com/methodology) says how to read one from another program.

- Only the publisher's key can write a number. Every write adds one and none can be edited. The account holds the newest 16, so older ones leave it. (The program's top comment says 16 before the newest. The code keeps 16 in all.)
- A number starts provisional. A final number can only be followed by a correction, and the correction must change the value.
- Tickerz holds the upgrade key, so it can replace this program.

### Check it against mainnet

```bash
cd solana && cargo test && cargo-build-sbf && cd ..
npx tsx solana/compare.ts solana/target/deploy/tickerz_oracle.so
```

A build carries the path of the machine that made it, so two machines rarely give the same bytes. The program on mainnet was built on a Mac. On Dec 29, 2026 a Linux build with platform tools 1.57 had the same size and 23,172 of 23,174 instructions the same, leaving out addresses and the order of functions. The two that differ hold one 128-bit constant. We read it as a type id the Rust compiler makes from the build path, and have not proved that.

What the check cannot tell: this program's data loads at address 0, so a 64-bit load of a number below 20,984 reads as an address and is left out. It compares instructions, not the text and tables they point at.

Explorers show the program as unverified. They need the exact bytes from their own container, which takes one redeploy with the upgrade key.
