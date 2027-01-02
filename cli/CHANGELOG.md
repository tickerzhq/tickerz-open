# Changelog

Both packages (PyPI `tickerz`, npm `tickerz`) share one version. Format: Keep a Changelog. Versioning: semver; the API version path (v1) is separate and never breaks.

## 0.9.0 (2027-01-02)

- From the API on 2027-01-02. New: `answerBlindTest`, `countAnything`, `createTicker`, `getBlindTest`.

## 0.8.2 (2027-01-01)

- `tickerz verify` accepts a receipt for the new $MODELS. Its daily seal holds it as `MODELS.OR`, because an earlier index used the ticker until October 2026. No other answer changed.

## 0.8.1 (2027-01-01)

- From the API on 2027-01-01. Changed: `getAsset`, `getBoard`, `getBoardAt`, `getChangelog`, `getHistory`, `getReceipts`, `getReceiptsDataset`. Changed types: `BoardAsset`, `ChangelogEvent`, `ChangelogResponse`, `ReceiptsDatasetRow`, `WebhookDelivery`.

## 0.8.0 (2026-12-31)

- From the API on 2026-12-31. New: `checkPastDayRun`, `getApprovalExpiry`, `getFundMarks`, `getFundMarksProof`, `getFundMarksRecord`, `getVirgilTerminal`. Changed: `confirmWebhook`, `diffRecord`, `findIndex`, `getBoardAt`, `getClose`, `getGym`, `getHistory`, `getIndexRule`, `getIndexSettlementFeed`, `getIndexUse`, `getProPass`, `getReceiptsFull`, `listCrawlerSeries`, `subscribeWebhook`. Changed types: `CloseResponse`, `WebhookDelivery`, `WebhookSubscribeRequest`, `WebhookSubscribeResponse`.

## 0.7.1 (2026-12-31)

- The help and the READMEs say what the Virgil score is: how far a coin or US stock is from its own normal. Wording only: no command, method or answer changed.

## 0.7.0 (2026-12-30)

- `tickerz verify` checks a number, a forecast or a dataset's count on your machine: the Ed25519 and ML-DSA-65 signatures, the recount's signature, the daily seal and its Bitcoin block. It also checks a receipt from a file, with no request under `--offline`. In code: `check_receipt` and `confirm_receipt` in Python, `tickerz/receipt` in Node. No dependency was added.
- A Bitcoin block is read as its 80 byte header, whose hash must show the work of a real block. The explorer is trusted only for the height, and the line names it.
- A block counts for a print or a forecast only when the copy on GitHub shows that Tickerz made the seal.
- `tickerz at <ticker> <day>` gives the number as it stood on a past day, and what it was changed to since.
- `tickerz wait <ticker>` returns when the next number is out.
- `check` now prints the number on record. When it cannot tell which index a claim is about, it lists the ones it may be and exits 1; it printed `null` and exited 0. A claim that could not be checked exits 1 too.
- `check --json` exits as `check` does. It always exited 0.
- `ask` lists the indexes when more than one could answer.

## 0.6.0 (2026-12-30)

- From the API on 2026-12-30. New: `getArtifactProof`. Changed: `getArenaFloor`, `getIndexReport`, `getIndexSettlementFeed`, `getIndexUse`, `scoreArenaFloorQuotes`.

## 0.5.0 (2026-12-30)

- From the API on 2026-12-30. New: `diffRecord`, `getArenaCoins`, `getArenaFloor`, `getArenaMachines`, `getBadge`, `getCloseCard`, `getConnections`, `getHistoryFile`, `getHistoryManifest`, `getIndexEvidence`, `getIndexSettlementFeed`, `getLeverage`, `getObservedSeries`, `getPaperRecord`, `getReleasedFiles`, `getStudyData`, `getStudyProof`, `getTockReplay`, `getVirgilInputs`, `getVirgilReceipt`, `getVirgilRecord`, `getVirgilSealed`, `getVirgilTrials`, `getWeeklyEmail`, `listChains`, `listCrawlerSeriesNames`, `listFuturesPositions`, `listMachinePaymentDays`, `listOnchainStocks`, `listSignedReports`, `scoreArenaFloorQuotes`, `searchCrawler`. Changed: `checkNumber`, `confirmWebhook`, `countNamedNumbers`, `findIndex`, `getArena`, `getArenaQuestion`, `getBoardAt`, `getCite`, `getCiteBadge`, `getCrawlerClose`, `getCrawlerSource`, `getGym`, `getGymSample`, `getHistory`, `getIndexAppendixC`, `getIndexEvm`, `getIndexListingKit`, `getIndexPlatforms`, `getIndexProof`, `getIndexReceipt`, `getIndexReport`, `getIndexRule`, `getLaunchedTicker`, `getLongBook`, `getLongBookProof`, `getNumber`, `getNumberAt`, `getObservedAt`, `getObservedBatch`, `getPumps`, `getQuestion`, `getReceiptProof`, `getReceiptsFull`, `getSheet`, `getTape`, `listCrawlerSeries`, `listOracleFeeds`, `listRevisedNumbers`, `listSignedNumbers`, `startNumber`. Changed types: `IndexDetailResponse`, `IndexProof`, `ReceiptProof`.

## 0.4.1 (2026-12-29)

- A read that can answer with text or JSON is now read by the answer's own content type, in both packages and the command.

## 0.4.0 (2026-12-29, PyPI only)

- 64 operations from openapi.json 1.6.1, up from 40. None was removed. In TypeScript names (Python uses snake_case):
  - Indexes: `getNumberAt`, `getObservedAt`, `getObservedBatch`, `getSheet`, `getIndexReceipt`, `getIndexAppendixC`, `listRevisedNumbers`, `getLaunchedTicker`, `getAssetCard`, `listIndexUses`, `getIndexUse`, `getIndexPlatforms`.
  - Checks and citations: `checkDraft`, `getCite`, `getCiteBadge`.
  - Crawler: `listCrawlerSeries`, `getCrawlerClose`, `getCrawlerSource`, `getCrawlerRecount`.
  - Other reads: `getRadar`, `getGroceries`, `getPublisherNotes`, `getGymSample`, `scoreGymSample`.
- `getIndexPlatforms` reads `$MODBOT` by platform, one month at a time: each platform's content moderation decisions by day, those made fully by machines, and the share. `month` and `platform` are optional. Any other index answers 404 `no_platforms`.
- `getIndex` and `getQuestion` now return typed answers. They were `unknown` in TypeScript and `Any` in Python. A TypeScript cast to a type that conflicts with the spec no longer compiles. The index answer has a new field, `platforms`: the platforms behind `$MODBOT`'s newest number.
- New fields when a question or a claim is unclear: `read_as`, `other_period`, `closest` and `namesake` from `getNumber`, `namesake` and `counts` from `checkNumber`.
- `checkDraft` and `scoreGymSample` are POST. The citation badge returns bytes and the sheet returns text.
- New field on each oracle feed: `first_period`, the first period a market can settle on.
- TypeScript source compatibility. Four methods now return wider types. Assignments to their previous exhaustive response types fail under strict checking. Arguments and operation IDs stay the same. See [the migration fixture](node/test/number-contract.ts).
  - For `getNumber` and `startNumber`, handle `which_index` by asking the caller to choose from the candidates before using a value.
  - For `checkNumber`, a null verdict means the index is ambiguous. Resolve it before comparing the claim. Keep the existing branch for an omitted verdict.
  - Handle `late` separately in `listSignedNumbers` and in number and check verification. A late recount cannot establish agreement or a dispute.
- New: signed answers. `requestSigned` / `request_signed` calls an operation, checks Tickerz's signature on the answer and gives back a copy to keep. `checkAnswer` / `check_answer` checks that copy later with no request. Both throw or return a reason when an answer is unsigned, changed or for another address. No new dependency.
- Fixed: the TypeScript client works in a browser. Every request failed there with "Illegal invocation".
- The Terminal's score is named the Virgil score in the docs and in what `tickerz board` prints. The fields and the numbers did not change.
- The JSON page returned by `getGym` now has required fields matching the spec. Typed mocks need a complete page, including `license` and `set`.
- Updated the listed prices for the same four paid reads. The spec lists $0.05 for board snapshots and $0.10 each for history, full receipts and Gym.
- Fixed: an operation that answers an image returns its bytes instead of failing on JSON, and `getCrawlerSource` / `get_crawler_source` returns the publisher's bytes unparsed, so their SHA-256 matches the address a signed close names.
- Fixed: typed methods, `request`, and `tickerz api` preserve CSV text and `.ots` proof bytes when an operation returns those formats. Omitting `format` on an operation that also serves JSON still returns the typed JSON response.
- From the API on 2026-12-29. Changed: `findIndex`, `listCrawlerSeries`.
- From the API on 2026-12-29. New: `getIndexEvm`, `getPumps`. Changed: `getAsset`, `getBoard`. Changed types: `BoardAsset`, `BoardResponse`.

## 0.3.2 (2026-12-09)

- Fixed: `tickerz api getLongBookProof edition=YYYY-MM` writes the proof bytes (redirect to a file) instead of failing on JSON. OPERATIONS now carry each operation's response kind.

## 0.3.1 (2026-12-09)

- Fixed: `getGym` with `format=jsonl` returns an array of rows (JSON Lines was parsed as one JSON document and threw).
- Fixed: `getLongBookProof` returns the original `.ots` bytes (`Uint8Array` in TypeScript, `bytes` in Python) instead of failing on JSON parsing.
- A custom `fetch` that only offers `text()` still works.

## 0.3.0 (2026-12-09)

- Regenerated from openapi.json 1.5.0: 40 operations. New: `get_gym` / `getGym`, `get_long_book`, `get_long_book_proof`, `get_pro_pass`.
- Fixed: `getReceiptsFull` is $0.05 a call, not $0.02. Four reads are paid per call; the rest are free with no key.
- Release workflow: tag `cli-vX.Y.Z` publishes both packages through trusted publishing (npm with provenance, PyPI with attestations).

## 0.2.0

- Client for every route in the spec, retries on 429 and 5xx, timeouts, RFC 9457 errors, `PaymentRequiredError` with the 402 challenge.
- The `tickerz` command in both languages.
