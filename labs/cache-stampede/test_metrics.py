"""Regression checks for the simulator's measured counterparts."""
import os
import unittest
from unittest.mock import patch

from lab import config
from lab.stats import Series


class SimulatorMetrics(unittest.TestCase):
    def test_failed_hot_reads_cost_the_request_timeout_only_in_hot_p99(self):
        for status in ("timeout", "db_reject", "shed", "unavailable"):
            with self.subTest(status=status):
                series = Series()
                series.add(0, status, .0008, 0, True)
                self.assertEqual(series.hot_p99(), 1500)
                self.assertEqual(series.rows()[0]["p99"], .8)

    def test_successful_reads_keep_latency_and_scope(self):
        series = Series()
        series.add(-1, "timeout", 1, 0, True)
        series.add(0, "db_reject", .8, 0, False)
        series.add(0, "stale", .0004, 0, True)
        self.assertEqual(series.hot_p99(), .4)
        series.add(0, "ok", .886, 0, True)
        self.assertEqual(series.hot_p99(), 886)

    def test_empty_setting_uses_default(self):
        for raw in ("", "   "):
            with patch.dict(os.environ, STAMPEDE_RATE=raw):
                self.assertEqual(config.setting("RATE", 300), 300)
        with patch.dict(os.environ, STAMPEDE_RATE="foo"):
            with self.assertRaisesRegex(ValueError, "^Invalid STAMPEDE_RATE$"):
                config.setting("RATE", 300)
