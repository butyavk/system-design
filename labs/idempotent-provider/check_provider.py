"""Exercise concurrent reservations and body conflicts independently of the recording."""
from concurrent.futures import ThreadPoolExecutor
import threading
import unittest
from unittest.mock import patch

from lab.provider import Ledger


class DispatchTest(unittest.TestCase):
    def test_pending_key(self):
        ledger = Ledger()
        entered, release = threading.Event(), threading.Event()

        def hold_dispatch(_):
            entered.set()
            self.assertTrue(release.wait(3))

        with patch("lab.provider.time.sleep", hold_dispatch), ThreadPoolExecutor(2) as pool:
            owner = pool.submit(ledger.dispatch, {"order": 8}, "same")
            self.assertTrue(entered.wait(3))
            with self.assertRaises(ValueError):
                ledger.dispatch({"order": 9}, "same")
            pending = ledger.keys["same"][1]
            waiting = threading.Event()
            get_result = pending.result

            def wait_for_dispatch():
                waiting.set()
                return get_result()

            with patch.object(pending, "result", wait_for_dispatch):
                retry = pool.submit(ledger.dispatch, {"order": 8}, "same")
                self.assertTrue(waiting.wait(3))
                self.assertFalse(retry.done())
                release.set()
                self.assertEqual(owner.result()[0], retry.result()[0])
        self.assertEqual([e[2] for e in ledger.events], ["dispatch", "replay"])
        with self.assertRaises(ValueError):
            ledger.dispatch({"order": 8, "address": "changed"}, "same")

    def test_distinct_keys(self):
        ledger = Ledger()
        for key in [None, None, "a", "b"]:
            ledger.dispatch({"order": 8}, key)
        self.assertEqual([e[2] for e in ledger.events], ["dispatch", "extra", "extra", "extra"])


if __name__ == "__main__":
    unittest.main()
