# late/

One file per signed report that the recount read past its limit and got another number for. The cosign job writes them. Do not edit them by hand.

The recount is in time for 6 hours after a report is signed (2 hours for an hourly print). In time, another count is a dispute and goes to [`disputes/`](../disputes). Past the limit, the source may have added or changed records since the number was signed, so another count is the source's later state. It does not say whether the signed number was right when it was signed. The file holds both numbers and both times:

```json
{
  "report_hash": "…",
  "ticker": "PERM",
  "period": "2026-12-18",
  "signed": "15",
  "recounted": "21",
  "signed_at": "2026-12-23T15:10:12.000Z",
  "recounted_at": "2026-12-24T10:46:24.257Z",
  "hours_after_signing": 19,
  "limit_hours": 6,
  "how": "City of New Orleans, Permits, read again"
}
```

That example shows the shape only. Its numbers are those of the $PERM dispute of Dec 24 2026, which was filed before this rule and is answered in [`outcomes/`](../outcomes).

The same count co-signs at any age. A Solana count is never late, because a chain does not rewrite a finished day. A report with a file here stays provisional. The rule is [`oracle/src/lib/oracle/late.ts`](../oracle/src/lib/oracle/late.ts), and [`lean/Recount.lean`](../lean/Recount.lean) proves that a recount past its limit never files a dispute about a number it counted.
