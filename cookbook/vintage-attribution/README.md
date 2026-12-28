# Separate revisions to inputs and training labels

Run an invented example offline from the repository root. No model runs and no account is needed.

```sh
python3 -B cookbook/vintage-attribution/replay.py
python3 -B cookbook/vintage-attribution/test_replay.py
```

Call `replay(rows, as_of)` with a list like `synthetic()`. Supply at most 128 increasing targets for one series, unit, model and horizon. Each origin needs four stored point predictions for the same target. The first letter picks the input snapshot. The second picks the training labels. F means first published. R means a specified later revision already available at that origin. Each snapshot ID should identify the complete immutable evidence set. Record its last publication and observation times with explicit offsets. The caller must verify those records and that every fit used the declared snapshots.

For each scoring truth, subtract FF absolute error from RF for inputs alone, FR for labels alone, and RR for both. The interaction is the combined change less both individual changes. Negative means lower error. A missing or ambiguous snapshot clock stops the comparison. A later revision cannot enter a forecast even for a retrospective comparison.

Supply first and explicitly final outcomes separately. Do not assume the newest reading is final. A missing or late outcome leaves that truth unscored. Only earlier forecast errors observed by the current origin enter the 80% interval for that cell and truth. The radius uses rank ceil(0.8 times (n + 1)) of the absolute errors and stays absent when that rank exceeds n. Coverage on a changing series has no guarantee.

The [data vintage study](https://www.mdpi.com/2078-2489/17/12/1295) motivates separating these effects. This example tests the arithmetic with invented revisions and excludes future snapshots. It cannot estimate leakage from an unmatched forecast log.
