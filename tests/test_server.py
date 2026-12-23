import unittest

import httpx
from fastapi.testclient import TestClient

from server.app import create

STOPS = {"7001000100": ("정류장가", 35.86, 128.6)}


def fake(calls, arrive=None, fail=False):
    def h(req):
        calls.append(req.url)
        if fail:
            return httpx.Response(200, text="<OpenAPI_ServiceResponse>SERVICE KEY IS NOT REGISTERED</OpenAPI_ServiceResponse>")
        if "getCrdntPrxmtSttnList" in req.url.path:
            item = [dict(nodeid="X9", nodenm="다른곳", gpslati=35.8601, gpslong=128.6, citycode=22), dict(nodeid="ABC7001000100", nodenm="정류장가", gpslati=35.86, gpslong=128.6, citycode=22)]
        else:
            item = arrive
        return httpx.Response(200, json=dict(response=dict(header=dict(resultCode="00"), body=dict(items=dict(item=item) if item else ""))))
    return httpx.MockTransport(h)


class ServerTest(unittest.TestCase):
    def test_no_key_is_honest(self):
        c = TestClient(create(None, STOPS))
        self.assertEqual(c.get("/health").json(), dict(ok=True, realtime=False))
        self.assertEqual(c.get("/arrivals/7001000100").status_code, 503)

    def test_arrivals_lowfloor_and_cache(self):
        calls = []
        rows = [dict(routeno=623, arrtime=816, arrprevstationcnt=6, vehicletp="일반차량"), dict(routeno="급행5", arrtime=120, arrprevstationcnt=1, vehicletp="저상버스"), dict(routeno="724", arrtime=60, arrprevstationcnt=1)]
        c = TestClient(create("secret-key", STOPS, fake(calls, rows)))
        r = c.get("/arrivals/7001000100").json()
        self.assertEqual([(x["route"], x["minutes"], x["lowFloor"]) for x in r], [("724", 1, None), ("급행5", 2, True), ("623", 14, False)])
        self.assertEqual(calls[1].params["nodeId"], "ABC7001000100")
        c.get("/arrivals/7001000100")
        self.assertEqual(len(calls), 2)

    def test_single_item_and_empty(self):
        c = TestClient(create("k", STOPS, fake([], dict(routeno=1, arrtime=60, arrprevstationcnt=1, vehicletp="저상버스"))))
        self.assertEqual(len(c.get("/arrivals/7001000100").json()), 1)
        self.assertEqual(TestClient(create("k", STOPS, fake([], None))).get("/arrivals/7001000100").json(), [])

    def test_failure_hides_key_and_rejects_bad_ids(self):
        c = TestClient(create("secret-key", STOPS, fake([], fail=True)))
        r = c.get("/arrivals/7001000100")
        self.assertEqual(r.status_code, 502)
        self.assertNotIn("secret-key", r.text)
        self.assertEqual(c.get("/arrivals/abc").status_code, 422)
        self.assertEqual(c.get("/arrivals/9999999999").status_code, 404)


if __name__ == "__main__":
    unittest.main()
