# When a signing key is lost or stolen

**No real key list exists yet.** Two keys sign Tickerz numbers today, and [SECURITY.md](SECURITY.md) names them. The recovery keys described here are not made. The jobs can sign a number again with a new publisher key, tested with test keys only. They cannot yet put a list in the log, or sign again with a new recount key.

A key list is a small file that names the key that publishes, the key that recounts, and every key it closes. Two of three recovery keys sign it. Their holders keep them offline and sign nothing else with them.

## The list

```
{ "schema": "tickerz-keyset/1", "version": 2, "previous": "<hash of version 1>",
  "issued_at": "2027-01-05T09:00:00Z", "expires_at": "2028-01-05T09:00:00Z",
  "recovery": ["<key>", "<key>", "<key>"],
  "publisher": { "key": "<key>", "from": "2027-01-05T09:00:00Z" },
  "recount": { "key": "<key>" },
  "closes": [{ "role": "publisher", "key": "<key>", "reason": "exposed", "last_good_log": "<hash of a file in signatures/, or null>" }] }
```

- **The file** is `{ "keyset": ..., "signatures": [{ "by", "signature" }] }`. Keys are Ed25519. Keys and signatures are written in base58.
- **The hash of a list** is the sha256 of its [canonical JSON](SECURITY.md). A recovery key signs `"tickerz-keyset-v1:"` followed by the 32 bytes of that hash.
- **The next list** has the next `version` and the hash of the list before in `previous`. Version 1 has null there. Two recovery keys of the list before and two of its own must sign it. A key can be in both.
- **`last_good_log`** is the sha256 of the text of a file in [`signatures/`](signatures). Signatures in that file and the ones before it are good. Null means none is.
- **`reason`** is `lost`, `exposed` or `retired`.
- **Every list:**
  - names five different keys, and has every field above and no other;
  - closes each signing key that it replaces;
  - is issued after the list before it, and at most three hours after the log first holds a signature on it;
  - expires within 400 days of being issued.
- **A key** has one role for good, and a closed key never returns. A publisher key's `from` never moves. A new one's cannot be before the last list was issued.
- **The code pins the hash of one list.** Each release should move the pin to the newest one. Old recovery keys then have no power left.

A false or broken list is left out and stops nothing. Two good lists for one version stop every open question. When recovery keys have signed a list in the log, give it to every reader, even a broken one: a reader who sees two of their signatures and has no list stops.

## The rule

**The [signature log](README.md#when-was-it-signed) is the only clock.** [`src/signature-log.ts`](src/signature-log.ts) describes its files. The signatures on a list go in it too, as lines that start with `keyset`. A signature counts from the time written in its file (`at`). The date in a report proves nothing, and it does not matter when a reader got a report or a list.

**Bitcoin confirms that time.** A block has to hold the file, or a later file, within three days of it.

**A closed key.** Its signature counts if the log held it by the `last_good_log`. After `lost` or `retired`, so does one the log held when the list came. After `exposed` it does not, because someone else may have the key. A later list can take more away. It never gives anything back.

**A market**

- [`evm/settle.ts`](evm/README.md) decides between yes, no and void, as the contracts do. What follows is only what the keys and the log change.
- A final number counts once the log holds it and the recount's signature on it. It then waits three days for a correction, where the contracts wait one.
- Every new list makes a number that is still waiting wait three days again, from the moment the list has all its signatures in the log. A number that came before the deadline still pays, even when the deadline passes while it waits.
- A yes or a no is fixed when that wait is over. A void is fixed at the deadline, or when the correction came if that was later. No later list changes a fixed answer.

**Order and dates**

- Files count in the order of their times. Inside one file the dates in the reports decide the order.
- A correction can be in the log before the number it corrects, or before that number's recount. It then counts right after that number.
- A report dated after its file counts from its own date. One dated more than three hours after its file is refused.
- A new key's signatures count from the moment its list came, even those already in the log.
- Until a list has all its signatures, the one before it holds. What is fixed at the very time of the file that completes it is still decided under the one before.
- After a list expires nothing is decided until the next one comes.

## To settle

A reader needs four things:

1. The hash of a list, from the code.
2. The whole log, and the time of every block you know that holds each file.
3. Every list and every report the log names. `missing` in the answer lists the hashes of reports nobody gave that could change it, now or under an earlier list. A hash does not say which number it is about, so ask for those reports before you pay.
4. The log's newest file as two places show it. Ask them yourself, at least three hours after the answer was fixed. While the question is open, ask within the last day.

There is no yes, no or void until Bitcoin confirms every file up to the moment the answer was fixed.

[`test/fixtures/keyset-cases.json`](test/fixtures/keyset-cases.json) has worked cases for a program in any language.

```
npm run keys -- drill                          # lose and steal every key, with test keys
npm run keys -- check <folder> --pin <hash>    # check lists in a folder, with the log in <folder>/signatures
```

## After a loss or a theft

1. Stop signing with that key.
2. Choose the last good log. After a theft, take the last file from before the key could have leaked. If a theft cannot be ruled out, write `exposed`.
3. Write the next list with `"signatures": []` and run `npm run keys -- check` on it. The only thing it may say about it is `under_signed`. Then the holders sign it, and it is checked again. Keep every draft in that folder, with the newest log. Two good lists for one version cannot be taken back, nor can one that names a log file nobody has.
4. Publish the list in two places first. Then put its signatures in the log.
5. Sign every number after the last good log again with the new key, each number before its own correction. The recount signs each one again. The publisher's job signs only the reports named in [`keys.ts`](oracle/src/lib/oracle/keys.ts), a list a person has read. It leaves out what a person has to check first, such as a number the recount disagreed with. Start with the numbers a market still waits on: a correction has to be in the log within three days of the list.
6. If someone else may have a recovery key, or one is lost, replace it in the next list. Release a new pin before you count on the old one being dead.

## What this does not protect

- **Two stolen recovery keys.** With a place in the log, the thief can name their own keys. Tickerz would have to publish a new pin by hand. A new pin also changes what was paid under the thief's list, and a reader on the old release keeps the old answer.
- **Two recovery keys that were replaced, before the pin moves.** With a place in the log, they can sign a second list for an old version. That stops every open question for a reader whose pin is older.
- **Whoever can push to the log.** They can write a time up to three days early, or keep a file back. An answer given in between can then change. The log is in public git, so a file that appears long after its time shows.
- **A hash whose report nobody has.** It stays in `missing` for every question that was open then. Someone with the publisher's key and a place in the log can add one. A number Tickerz no longer serves leaves one too.
- **Three days without a Bitcoin block** for the log. No question about a number from then on gets an answer from this code.
- **A theft nobody sees for three days.** With both signing keys and a place in the log, a false number is paid and stays paid.
- **A void.** Someone with the publisher's key can sign a false correction. The question is void at its deadline unless a list that says `exposed` comes first. So is one whose number was signed again with a new key after its deadline.
- **A number that a list took away and nobody can count again**, because its source has moved on. Open questions about it are void.
- **The market contracts** in `evm/` and `solana/`, which are not deployed. They know nothing of the lists or the log. They can pay where this says void, and their keys cannot be replaced.
- **The Oracle program** that is live on Solana. It follows its own key and reads no list.
- **The post-quantum signature** on newer reports. It is not in the log, and no list names its key.
