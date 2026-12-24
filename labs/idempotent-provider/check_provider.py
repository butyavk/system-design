"""Exercise concurrent reservations and body conflicts independently of the recording."""
from concurrent.futures import Future, ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
import threading
import unittest
from unittest.mock import patch

from lab.link import Link
from lab.provider import DispatchFailed, Handler, Ledger
from lab.service import http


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

            def wait_for_dispatch(timeout):
                waiting.set()
                return get_result(timeout=timeout)

            with patch.object(pending, "result", wait_for_dispatch):
                retry = pool.submit(ledger.dispatch, {"order": 8}, "same")
                self.assertTrue(waiting.wait(3))
                self.assertFalse(retry.done())
                release.set()
                self.assertEqual(owner.result()[0], retry.result()[0])
        self.assertEqual([e[2] for e in ledger.events], ["wait", "dispatch", "replay"])
        with self.assertRaises(ValueError):
            ledger.dispatch({"order": 8, "address": "changed"}, "same")

    def test_owner_failure_releases_waiters(self):
        ledger = Ledger()
        body = {"order": 8}
        with patch.object(ledger, "_send", side_effect=RuntimeError("unavailable")):
            with self.assertRaises(DispatchFailed):
                ledger.dispatch(body, "same")
        self.assertNotIn("same", ledger.keys)
        result, _ = ledger.dispatch(body, "same")
        self.assertEqual(result["dispatch"], 1)

    def test_pending_http_conflict(self):
        body = {"order": 8}
        pending = Future()
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            server.ledger = Ledger()
            server.ledger.keys["same"] = body, pending
            with ThreadPoolExecutor(1) as pool:
                server.timeout = 3
                worker = pool.submit(server.handle_request)
                client = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                try:
                    client.request("POST", "/dispatch", json.dumps(body), {"Idempotency-Key": "same"})
                    response = client.getresponse()
                    self.assertEqual(response.status, 409)
                    self.assertEqual(json.load(response), {"error": "in_progress"})
                finally:
                    client.close()
                worker.result()
            self.assertFalse(pending.done())
            self.assertEqual(server.ledger.count, 0)

    def test_distinct_keys(self):
        ledger = Ledger()
        for key in [None, None, "a", "b"]:
            ledger.dispatch({"order": 8}, key)
        self.assertEqual([e[2] for e in ledger.events], ["dispatch", "extra", "extra", "extra"])

    def test_lost_messages(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            server.ledger = Ledger(late=(), slow=None)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            with Link(server.server_port, requests=[1], replies=[2]) as link:
                threading.Thread(target=link.serve_forever, daemon=True).start()
                for order in (1, 2):
                    with self.assertRaises(TimeoutError):
                        http(link.server_port, "/dispatch", {"order": order}, "same" + str(order), timeout=.3)
                self.assertEqual([(e[1], e[2]) for e in server.ledger.events], [(2, "dispatch")])
                for order in (1, 2):
                    http(link.server_port, "/dispatch", {"order": order}, "same" + str(order))
                self.assertEqual([(e[1], e[2]) for e in server.ledger.events],
                                 [(2, "dispatch"), (1, "dispatch"), (2, "replay")])
                self.assertEqual([e[1:3] for e in link.events], [(1, "lost-request"), (2, "lost-reply")])
                link.shutdown()
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
