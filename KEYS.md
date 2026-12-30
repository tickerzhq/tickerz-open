# When a signing key is lost or stolen

**No real key list exists yet.** Two keys sign Tickerz numbers today, and [SECURITY.md](SECURITY.md) names them. This page describes how they would be replaced. The code and the tests are here. The recovery keys are not made. The jobs cannot yet sign a number again with a new key, or put a list in the log.

A key list is a small file that names the key that publishes, the key that recounts, and every key it closes. Two of three recovery keys sign it. They are held offline and sign nothing else. The two keys that sign numbers have no say in it.

## The list

```
{ "schema": "tickerz-keyset/1", "version": 2, "previous": "<hash of version 1, or null>",
  "issued_at": "2027-01-05T09:00:00Z", "expires_at": "2028-01-05T09:00:00Z",
  "recovery": ["<key>", "<key>", "<key>"],
  "publisher": { "key": "<key>", "from": "2027-01-05T09:00:00Z" },
  "recount": { "key": "<key>" },
  "closes": [{ "role": "publisher", "key": "<key>", "reason": "exposed", "last_good_log": "<hash of a file in signatures/, or null>" }] }
```

- **Hash:** the sha256 of the list as canonical JSON. A recovery key signs `"tickerz-keyset-v1:"` followed by its 32 bytes (Ed25519). The file is `{ "keyset": ..., "signatures": [{ "by", "signature" }] }`.
- **The next list** names the hash of the one before. Two of the old recovery keys and two of its own sign it. A key can be in both.
- **A key** has one role for good. A closed key never returns, and a publisher key's `from` never moves. A list is good for 400 days at most.
- **A false or broken list is left out** and stops nothing. Two good lists for one version stop every open question.
- **The code pins the hash of one list.** Each release should move the pin to the newest one. Old recovery keys then have no power left.

## The rule

- **The [signature log](README.md#when-was-it-signed) is the only clock.** The signatures on a list go in it too, as lines that start with `keyset`. A signature counts from the Bitcoin block that holds its file of the log. The date in a report proves nothing, and it does not matter when a reader got a report or a list.
- A closed key's signature counts only if the log held it by the `last_good_log`.
- A later list can take more away. It never gives anything back.
- For a market, a number counts once the log holds it with the recount's signature on that final report. It then waits two days for a correction. The contracts wait one, but the log is written once a day, so a correction can need most of a second day to be in it. Numbers from before Dec 30 2026 count from the log's first file.
- `exposed` means someone else may have the key. Only then does a number past the last good log stop counting for a market that is still waiting. After `lost` or `retired`, a number the log held when the list came stays.
- After `exposed`, every number still waiting waits two days again from that list. The theft can take a true correction away with the false ones, and the new key needs time to sign it again.
- **What was paid stays paid**, whatever list comes later.

## To settle

A reader needs four things:

1. The hash of a list, from the code.
2. The whole log, and the time of the block that holds each file.
3. Every list and every report the log names. `missing` in the answer says which reports nobody gave. One of them can be a correction, so do not pay while a report of that number may be among them.
4. The log's newest file as two places show it. Ask them yourself, at least three hours after the answer was fixed. A block's time can be some hours off.

While the newest file is in no block yet, there is no answer. That takes a few hours after each run.

[`test/fixtures/keyset-cases.json`](test/fixtures/keyset-cases.json) has worked cases for a program in any language.

```
npm run keys -- drill                          # lose and steal every key, with test keys
npm run keys -- check <folder> --pin <hash>    # check lists in a folder, with the log in <folder>/signatures
```

## After a loss or a theft

1. Stop signing with that key.
2. Choose the last good log. After a theft, take the last file from before the key could have leaked. If a theft cannot be ruled out, write `exposed`.
3. Write the next list and run `npm run keys -- check` on it, with an empty `signatures`. The only thing it may say against it is `under_signed`. Then two holders sign it, and it is checked again. Never sign two lists with one version, and never one that names a log file nobody has: neither can be taken back.
4. Publish the list in two places first. Then put its signatures in the log.
5. Sign every number after the last good log again with the new key, corrections first. The recount signs each one again. The corrections have to be in the log within two days of the list.
6. If a recovery key was used or lost, replace it in the next list, then destroy the old one. Release a new pin before you count on the old keys being dead.

## What this does not protect

- **Two stolen recovery keys.** With a place in the log, the thief can name their own keys. Tickerz would have to publish a new pin by hand. A new pin also changes what was paid under the thief's list, and a reader on the old release keeps the old answer.
- **Two recovery keys that were replaced, before the pin moves.** With a place in the log, they can sign a second list for an old version. That stops every open question for a reader whose pin is older.
- **Whoever writes the log.** They can stamp a file, keep it back, and show it later with its old block. An answer given in between can then change. The log is in public git, so a file that appears long after its block shows.
- **A theft nobody sees for two days.** With both signing keys and a place in the log, a false number is paid and stays paid.
- **A void.** Someone with the publisher's key can sign a false correction. The question is void at its deadline unless a list that says `exposed` comes first. So is one whose deadline passes while its number waits again after such a list.
- **A number that cannot be counted again**, because its source has moved on. Its questions are void.
- **The market contracts** in `evm/` and `solana/`, which are not deployed. They know nothing of the lists or the log. They can pay where this says void, and their keys cannot be replaced.
- **The Oracle program** that is live on Solana. It follows its own key and reads no list.
- **The post-quantum signature** on newer reports. It is not in the log, and no list names its key.
