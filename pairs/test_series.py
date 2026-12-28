import unittest

import numpy as np

from series import HIDDEN, OPEN, T, changes, distinct, ranks, varies


class Comparisons(unittest.TestCase):
    def test_ties_use_the_midpoint(self):
        a = ranks(np.array([[5, 2, 2, 1], [1, 2, 2, 5]], dtype=float))
        np.testing.assert_allclose(a[0], np.array([1, 0, 0, -1]) / np.sqrt(2), atol=1e-7)
        self.assertAlmostEqual(float(a[0] @ a[1]), -1, places=6)

    def test_constant_residuals_do_not_correlate(self):
        a = np.tile(np.arange(T - 1), (4, 1)).astype(float)
        a[1, OPEN] = 0
        a[2, HIDDEN] = 2
        a[3] = 0
        self.assertEqual(varies(a).tolist(), [True, False, False, False])
        self.assertTrue((ranks(a)[3] == 0).all())

    def test_annual_cycle_leaves_no_rounding_noise(self):
        cycle = np.tile(np.arange(1, 13), 12)[:T][None]
        for adjust in (False, True):
            residual, moved = changes(cycle, adjust)
            self.assertTrue(moved[0])
            self.assertFalse(varies(residual)[0])
            self.assertTrue((residual == 0).all())

    def test_check_the_complete_row_in_both_versions(self):
        raw = np.tile(np.arange(T - 1), (5, 1)).astype("f4")
        adjusted = raw.copy()
        raw[1, -1] += 1
        raw[2, 65] += 1
        adjusted[3, -2] += 1
        raw[4, 0] = -0.0
        self.assertEqual(distinct(raw, adjusted).tolist(), [0, 1, 2, 3])

    def test_midrank_batches_are_independent(self):
        x = np.random.default_rng(808).integers(0, 5, size=(8193, 10))
        np.testing.assert_array_equal(ranks(x)[-1], ranks(x[-1:])[0])
