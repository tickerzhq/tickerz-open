"""Offline tests and an optional matched, generated-data benchmark."""

import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from functools import cache
from pathlib import Path
from time import perf_counter

from merkle import Journal, leaf, parent

REPORT = Path(__file__).resolve().parents[2] / "test/fixtures/report-jobs-2026-11-01.json"


class Rebuild:
    """Reference tree over all original bytes, with no SQLite node lookups."""

    def __init__(self, data):
        self.hashes = list(map(leaf, data))
        self.root = cache(self.root)

    def root(self, start, n):
        if n == 1:
            return self.hashes[start]
        k = 1
        while 2 * k < n:
            k *= 2
        return parent(self.root(start, k), self.root(start + k, n - k))

    inclusion = Journal._inclusion
    _inclusion = Journal._inclusion
    consistency = Journal._consistency
    _consistency = Journal._consistency


def paths(tree, m, n):
    return tree.root(0, n), tree.inclusion(2, n), tree.consistency(m, n)


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "test.db"
        self.raw = REPORT.read_bytes()
        with closing(sqlite3.connect(self.path)) as db:
            self.first = Journal(db).append([self.raw], None)

    def test_restart_and_proofs(self):
        data = [self.raw]
        head = self.first
        with closing(sqlite3.connect(self.path)) as db:
            log = Journal(db)
            for n in range(2, 66):
                data.append(bytes([n]))
                head = log.append(data[-1:], head)
                reference = Rebuild(data)
                self.assertEqual(head, (n, reference.root(0, n)))
                for i in range(n):
                    self.assertEqual(log.inclusion(i, n), reference.inclusion(i, n))
                    self.assertEqual(log.consistency(i + 1, n), reference.consistency(i + 1, n))
            self.assertEqual(log.inclusion(0, 1), [])
            with self.assertRaises(ValueError):
                log.append([b"stale"], self.first)

    def test_crash(self):
        cmd = """
import os, sqlite3, sys
from merkle import Journal
db = sqlite3.connect(sys.argv[1])
log = Journal(db)
def crash():
    os._exit(55)
db.create_function("crash",0,crash)
if sys.argv[2] not in ("commit", "east"):
    db.execute("CREATE TEMP TRIGGER stop AFTER INSERT ON "+sys.argv[2]+" BEGIN SELECT crash(); END")
first = (1, bytes.fromhex(sys.argv[3]))
head = log.append([b"two",b"three"], first)
if sys.argv[2] == "east":
    with open(sys.argv[1]+".east","xb") as f:
        f.write(head[1])
        f.flush()
        os.fsync(f.fileno())
crash()
"""
        for stage in ("entries", "nodes", "heads", "commit", "east"):
            path = self.path.with_name(stage + ".db")
            path.write_bytes(self.path.read_bytes())
            p = subprocess.run(
                [sys.executable, "-B", "-c", cmd, path, stage, self.first[1].hex()],
                cwd=Path(__file__).parent,
                timeout=10,
            )
            self.assertEqual(p.returncode, 55)
            with closing(sqlite3.connect(path)) as db:
                log = Journal(db)
                committed = stage in ("commit", "east")
                self.assertEqual(log.head()[0], 3 if committed else 1)
                east, west = [self.first], [self.first]
                if stage == "east":
                    east.append((3, Path(str(path) + ".east").read_bytes()))
                if committed:
                    with self.assertRaises(ValueError):
                        log.audit(east, west)
                    with self.assertRaises(ValueError):
                        log.restore(1, path.with_suffix(".blocked"), east, west)
                else:
                    log.audit(east, west)
                out = path.with_suffix(".json")
                log.restore(0, out, east, west)
                self.assertEqual(out.read_bytes(), self.raw)

    @unittest.skipUnless(sys.version_info >= (3, 12), "autocommit added in Python 3.12")
    def test_autocommit_retry(self):
        with closing(sqlite3.connect(self.path, autocommit=True)) as db:
            log = Journal(db)
            saved = [self.first]
            out = self.path.with_suffix(".json")
            with self.assertRaises(ValueError):
                log.restore(1, out, saved, saved)
            self.assertFalse(db.in_transaction)
            log.restore(0, out, saved, saved)
            self.assertFalse(db.in_transaction)
            with self.assertRaises(TypeError):
                log.append([b"partial", None], self.first)
            self.assertFalse(db.in_transaction)
            saved.append(log.append([b"retry"], self.first))
            retry = self.path.with_suffix(".retry")
            log.restore(1, retry, saved, saved)
            self.assertEqual(retry.read_bytes(), b"retry")
            self.assertFalse(db.in_transaction)

    def test_proof_bounds(self):
        with closing(sqlite3.connect(self.path)) as db:
            log = Journal(db)
            log.append([b"two", b"three", b"four"], self.first)
            self.assertEqual(log.inclusion(1, 2), [leaf(self.raw)])
            self.assertEqual(log.consistency(3, 3), [])
            for call in (
                lambda: log.inclusion(4, 5),
                lambda: log.consistency(5, 5),
                lambda: log.consistency(1, 5),
                lambda: log.inclusion(-1, 1),
            ):
                with self.assertRaises(ValueError):
                    call()

    def test_fork_and_restore(self):
        with closing(sqlite3.connect(self.path)) as db:
            log = Journal(db)
            head = log.append([b"two"], self.first)
            east = [self.first, head]
            fork = [self.first, (2, parent(self.first[1], leaf(b"other")))]
            destination = self.path.with_name("report.json")
            for west in (fork, []):
                with self.assertRaises(ValueError):
                    log.restore(0, destination, east, west)
                self.assertFalse(destination.exists())
            log.restore(0, destination, east, list(east))
            self.assertEqual(destination.read_bytes(), self.raw)
            with self.assertRaises(FileExistsError):
                log.restore(0, destination, east, list(east))
            db.execute("UPDATE entries SET raw=? WHERE i=0", (self.raw + b" ",))
            with self.assertRaises(ValueError):
                log.audit(east, east)

    def test_seven_leaf_paths(self):
        data = [self.raw] + [bytes([i]) for i in range(1, 7)]
        a, b, c, d, e, f, j = map(leaf, data)
        g, h, i = parent(a, b), parent(c, d), parent(e, f)
        k, l = parent(g, h), parent(i, j)
        with closing(sqlite3.connect(self.path)) as db:
            log = Journal(db)
            self.assertEqual(log.append(data[1:], self.first), (7, parent(k, l)))
            self.assertEqual(log.inclusion(0, 7), [b, h, l])
            self.assertEqual(log.inclusion(6, 7), [i, k])
            self.assertEqual(log.consistency(3, 7), [c, d, g, l])
            self.assertEqual(log.consistency(4, 7), [l])
            self.assertEqual(log.consistency(6, 7), [i, j, k])

    def test_cache_damage(self):
        with closing(sqlite3.connect(self.path)) as db:
            log = Journal(db)
            with db:
                db.execute("DELETE FROM nodes")
            with self.assertRaises(ValueError):
                log.append([b"two"], self.first)


def bench():
    with tempfile.TemporaryDirectory() as tmp:
        for n in (1000, 65000):
            batch = [f"filler:{i}".encode() for i in range(n)]
            outputs = []
            for mode in ("rebuild", "cached"):
                path = Path(tmp) / f"{mode}-{n}.db"
                with closing(sqlite3.connect(path)) as db:
                    log = Journal(db)
                    if mode == "cached":
                        prior = log.append(batch[:-1], None)
                    else:
                        with db:
                            db.executemany(
                                "INSERT INTO entries VALUES (?,?)", enumerate(batch[:-1])
                            )
                            prior = (n - 1, Rebuild(batch[:-1]).root(0, n - 1))
                            db.execute("INSERT INTO heads VALUES (?,?)", prior)
                    start = perf_counter()
                    if mode == "cached":
                        head = log.append(batch[-1:], prior)
                        proof = paths(log, n - 1, n)
                    else:
                        db.execute("BEGIN IMMEDIATE")
                        data = [row[0] for row in db.execute("SELECT raw FROM entries ORDER BY i")]
                        if Rebuild(data).root(0, n - 1) != prior[1]:
                            raise ValueError("prior mismatch")
                        db.execute("INSERT INTO entries VALUES (?,?)", (n - 1, batch[-1]))
                        proof = paths(Rebuild(data + batch[-1:]), n - 1, n)
                        head = (n, proof[0])
                        db.execute("INSERT INTO heads VALUES (?,?)", head)
                        db.commit()
                    print(
                        n,
                        mode,
                        round((perf_counter() - start) * 1000, 3),
                        "ms",
                        path.stat().st_size,
                        "bytes",
                    )
                    outputs.append((head, proof))
            if outputs[0] != outputs[1]:
                raise ValueError("different checkpoints or paths")


if __name__ == "__main__":
    if sys.argv[1:] == ["--bench"]:
        bench()
    else:
        unittest.main()
