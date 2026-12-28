# Changelog

Both packages (PyPI `tickerz`, npm `tickerz`) share one version. Format: Keep a Changelog. Versioning: semver; the API version path (v1) is separate and never breaks.

## Unreleased

- Regenerated both clients from the updated OpenAPI 1.6.1 document. The 63 operations include seven new reads and two explicit POST methods for checking a draft and scoring a Gym sample. The citation badge returns bytes and the sheet returns text.
- TypeScript source compatibility. Four methods now return wider types. Assignments to their previous exhaustive response types fail under strict checking. Arguments and operation IDs stay the same. See [the migration fixture](node/test/number-contract.ts).
  - For `getNumber` and `startNumber`, handle `which_index` by asking the caller to choose from the candidates before using a value.
  - For `checkNumber`, a null verdict means the index is ambiguous. Resolve it before comparing the claim. Keep the existing branch for an omitted verdict.
  - Handle `late` separately in `listSignedNumbers` and in number and check verification. A late recount cannot establish agreement or a dispute.
- The JSON page returned by `getGym` now has required fields matching the spec. Typed mocks need a complete page, including `license` and `set`.
- Updated the listed prices for the same four paid reads. The spec lists $0.05 for board snapshots and $0.10 each for history, full receipts and Gym.

- Regenerated from openapi.json 1.6.1: the same 52 operations. New field: `first_period` on each oracle feed, the first period a market can settle on.
- Regenerated from openapi.json as merged on tickerz main: 52 operations. New: `getIndexAppendixC` / `get_index_appendix_c`, the CFTC Appendix C answers for an index; `format=md` returns the Markdown as a string. The spec now names each operation's MCP tool in `x-mcp-tool`, which the clients ignore.
- Regenerated from openapi.json 1.6.0: 51 operations. New: `getCrawlerClose` / `get_crawler_close` and `getCrawlerSource` / `get_crawler_source` (the signed factory close and the publisher bytes behind a count), `getRadar` / `get_radar`, `getGroceries` / `get_groceries`, `getPublisherNotes` / `get_publisher_notes`, `getCrawlerRecount` / `get_crawler_recount`, `getAssetCard` / `get_asset_card` (the PNG as bytes), `listIndexUses` / `list_index_uses` and `getIndexUse` / `get_index_use`.
- Fixed: an operation that answers an image returns its bytes instead of failing on JSON, and `getCrawlerSource` / `get_crawler_source` returns the publisher's bytes unparsed, so their SHA-256 matches the address a signed close names.
- Added `listCrawlerSeries` (TypeScript) and `list_crawler_series` (Python) to search daily series counted from public datasets.
- Fixed: typed methods, `request`, and `tickerz api` preserve CSV text and `.ots` proof bytes when an operation returns those formats. Omitting `format` on an operation that also serves JSON still returns the typed JSON response.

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
