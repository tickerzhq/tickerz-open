"""Local, unsigned receipt journal. One writer, caller-retained checkpoints."""

import hashlib
import sqlite3
from contextlib import closing
from pathlib import Path


def leaf(raw):
    # The entry is the digest of the original bytes. Never reserialize a report.
    return hashlib.sha256(b"\x00" + hashlib.sha256(raw).digest()).digest()


def parent(left, right):
    return hashlib.sha256(b"\x01" + left + right).digest()


def split(n):
    return 1 << ((n - 1).bit_length() - 1)


class Journal:
    def __init__(self, db):
        self.db = db
        if db.in_transaction:
            raise ValueError("open transaction")
        db.execute("PRAGMA synchronous=EXTRA")
        db.execute("CREATE TABLE IF NOT EXISTS entries(i INTEGER PRIMARY KEY, raw BLOB NOT NULL)")
        db.execute("""CREATE TABLE IF NOT EXISTS nodes(
            start INTEGER, span INTEGER, hash BLOB NOT NULL,
            PRIMARY KEY(start,span)) WITHOUT ROWID""")
        db.execute("CREATE TABLE IF NOT EXISTS heads(n INTEGER PRIMARY KEY, root BLOB NOT NULL)")

    def root(self, start, n):
        """Fold the binary frontier right to left. Only complete subtrees are cached."""
        if n < 1 or start < 0:
            raise ValueError("invalid range")
        if n & (n - 1):
            k = split(n)
            return parent(self.root(start, k), self.root(start + k, n - k))
        row = self.db.execute(
            "SELECT hash FROM nodes WHERE start=? AND span=?", (start, n)
        ).fetchone()
        if not row or len(row[0]) != 32:
            raise ValueError("missing or malformed subtree")
        return row[0]

    def head(self):
        return self.db.execute("SELECT n,root FROM heads ORDER BY n DESC LIMIT 1").fetchone()

    def append(self, records, previous):
        """Append a nonempty batch only if the expected checkpoint still matches."""
        db = self.db
        db.execute("BEGIN IMMEDIATE")
        try:
            n = db.execute("SELECT coalesce(max(i)+1,0) FROM entries").fetchone()[0]
            if self.head() != previous or (None if not n else (n, self.root(0, n))) != previous:
                raise ValueError("stale or inconsistent checkpoint")
            old = n
            for raw in records:
                if type(raw) is not bytes:
                    raise TypeError("expected bytes")
                db.execute("INSERT INTO entries VALUES (?,?)", (n, raw))
                n += 1
                span, h = 1, leaf(raw)
                # Each carry closes one complete subtree. No old entries are read.
                while True:
                    db.execute("INSERT INTO nodes VALUES (?,?,?)", (n - span, span, h))
                    if n & span:
                        break
                    h = parent(self.root(n - 2 * span, span), h)
                    span *= 2
            if n == old:
                raise ValueError("empty batch")
            head = n, self.root(0, n)
            db.execute("INSERT INTO heads VALUES (?,?)", head)
            db.execute("COMMIT")
            return head
        except BaseException:
            if db.in_transaction:
                db.execute("ROLLBACK")
            raise

    def _size(self):
        return self.db.execute(
            "SELECT min(coalesce((SELECT max(n) FROM heads),0),"
            " coalesce((SELECT max(i)+1 FROM entries),0))"
        ).fetchone()[0]

    def inclusion(self, i, n):
        if type(i) is not int or type(n) is not int or not 0 <= i < n <= self._size():
            raise ValueError("invalid leaf")
        return self._inclusion(i, n)

    def consistency(self, m, n):
        if type(m) is not int or type(n) is not int or not 0 < m <= n <= self._size():
            raise ValueError("invalid prefix")
        return self._consistency(m, n)

    def _inclusion(self, i, n, start=0):
        if n == 1:
            return []
        k = split(n)
        if i < k:
            return self._inclusion(i, k, start) + [self.root(start + k, n - k)]
        return self._inclusion(i - k, n - k, start + k) + [self.root(start, k)]

    def _consistency(self, m, n, start=0, known=True):
        if m == n:
            return [] if known else [self.root(start, n)]
        k = split(n)
        if m <= k:
            return self._consistency(m, k, start, known) + [self.root(start + k, n - k)]
        return self._consistency(m - k, n - k, start + k, False) + [self.root(start, k)]

    def restore(self, index, destination, east, west):
        """Hold a consistent read snapshot through audit and byte selection."""
        self.db.execute("BEGIN")
        try:
            # A commit may outlive one or both external saves. Never extend either
            # trusted history from local state, even when the local bytes replay.
            self._checked_heads(east, west)
            trusted = min(east, west, key=len)
            if type(index) is not int or not 0 <= index < trusted[-1][0]:
                raise ValueError("outside trusted prefix")
            self._replay(trusted)
            row = self.db.execute("SELECT raw FROM entries WHERE i=?", (index,)).fetchone()
            if row is None:
                raise ValueError("missing entry")
        finally:
            if self.db.in_transaction:
                self.db.execute("ROLLBACK")
        with Path(destination).open("xb") as output:
            output.write(row[0])

    def audit(self, east, west):
        """Compare two saved checkpoint sequences and replay every byte and cache node."""
        heads = self._checked_heads(east, west)
        if heads != east or heads != west:
            raise ValueError("incomplete history")
        if self.db.execute("SELECT max(i)+1 FROM entries").fetchone()[0] != heads[-1][0]:
            raise ValueError("unexpected tail")
        self._replay(heads)

    def _checked_heads(self, east, west):
        heads = list(self.db.execute("SELECT n,root FROM heads ORDER BY n"))
        if any(not saved or saved != heads[: len(saved)] for saved in (east, west)):
            raise ValueError("missing checkpoint or split view")
        return heads

    def _replay(self, heads):
        expected = dict(heads)
        count = 0
        for i, raw in self.db.execute(
            "SELECT i,raw FROM entries WHERE i < ? ORDER BY i", (heads[-1][0],)
        ):
            if i != count:
                raise ValueError("missing entry")
            count += 1
            span, h = 1, leaf(raw)
            while True:
                if self.root(count - span, span) != h:
                    raise ValueError("changed record or subtree")
                if count & span:
                    break
                h = parent(self.root(count - 2 * span, span), h)
                span *= 2
            if count in expected and self.root(0, count) != expected[count]:
                raise ValueError("checkpoint mismatch")
        if heads[-1][0] != count:
            raise ValueError("unexpected tail")


if __name__ == "__main__":
    fixture = Path(__file__).resolve().parents[2] / "test/fixtures/report-jobs-2026-11-01.json"
    with closing(sqlite3.connect(":memory:")) as connection:
        log = Journal(connection)
        head = log.append([fixture.read_bytes()], None)
        print(head[0], head[1].hex())
