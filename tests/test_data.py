"""만들어진 자료의 약속을 검사한다(원본을 다시 받지 않아도 된다)."""
import json
import math
import pathlib
import unittest

D = pathlib.Path(__file__).resolve().parents[1] / "web/public/data"


class DataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = json.loads((D / "transit.json").read_text(encoding="utf-8"))
        cls.h = json.loads((D / "hospitals.json").read_text(encoding="utf-8"))
        cls.m = json.loads((D / "meta.json").read_text(encoding="utf-8"))

    def test_hospitals(self):
        hs = self.h["hospitals"]
        self.assertEqual(len(hs), self.m["counts"]["hospitals"]); self.assertEqual(len({h["id"] for h in hs}), len(hs))
        for h in hs:
            self.assertTrue(35.5 < h["y"] < 36.4 and 128.3 < h["x"] < 128.9, h["n"])
            self.assertTrue(h["p"] is None or 7 <= sum(c.isdigit() for c in h["p"]) <= 12, h["p"])
            self.assertTrue(all(0 <= i < len(self.h["departments"]) for i in h["q"]))

    def test_bus_patterns(self):
        n = len(self.t["stops"])
        for g in self.t["groups"]:
            self.assertTrue(all(0 <= s[0] < n and s[1] <= s[2] and s[3] >= 1 and s[4] >= 0 for s in g["s"]), g["r"])
            for p in g["p"]:
                self.assertGreater(len(p), 1); self.assertTrue(all(a[1] <= b[1] for a, b in zip(p, p[1:])), g["r"])

    def test_subway_time_never_goes_back(self):
        for line, _, _, no, calls in self.t["trips"]:
            for a, b in zip(calls, calls[1:]):
                self.assertLessEqual(a[2], b[1], (line, no))

    def test_access_claims_have_evidence(self):
        """'확인됨'이라고 적힌 모든 동선에는 근거 문장과 출입구가 있어야 한다. 근거 없는 곳은 미확인이어야 한다."""
        exits = {(e[0], e[1]): e for e in self.t["exits"]}
        for a in self.t["access"]:
            if a["v"] == "unverified":
                self.assertFalse(a["w"] and a["e"], a)
            else:
                self.assertTrue(a["w"] and a["e"] and a["n"] >= 1, a); self.assertTrue(exits[(a["s"], a["e"])][7], a)

    def test_no_nan_and_sources(self):
        for f in D.glob("*.json"):
            json.loads(f.read_text(encoding="utf-8"), parse_constant=lambda c: self.fail(f"{f.name}: {c}"))
        for s in self.m["sources"]:
            self.assertTrue(s["url"].startswith("https://") and s["license"], s["id"])
        self.assertFalse(self.m["realtime"]); self.assertTrue(math.isfinite(self.m["counts"]["bus_stops"]))


if __name__ == "__main__":
    unittest.main()
