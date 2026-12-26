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
            for _, arr, dep in calls:
                self.assertLessEqual(arr, dep, (line, no))

    def test_trains_follow_the_station_list(self):
        """브라우저는 역 목록 순서로 노선을 그린다. 원본 역번호 오류로 중앙로가 해안과 방촌 사이에 들어간 적이 있다."""
        order = {}
        for i, s in enumerate(self.t["stations"]):
            order.setdefault(s[1], []).append(i)
        pos = {i: k for ids in order.values() for k, i in enumerate(ids)}
        for line, direction, _, no, calls in self.t["trips"]:
            step = 1 if direction == "down" else -1
            for a, b in zip(calls, calls[1:]):
                self.assertEqual(pos[b[0]] - pos[a[0]], step, (line, direction, no, self.t["stations"][a[0]][2], self.t["stations"][b[0]][2]))
        names = [self.t["stations"][i][2] for i in order[1]]
        self.assertEqual(names[names.index("반월당"):][:3], ["반월당", "중앙로", "대구역"])

    def test_platform_elevator_matches_direction(self):
        """마지막 엘리베이터 설명에 이웃 역 방향이 적혀 있으면 안내하는 방향과 같아야 한다(반대편 승강장 안내 방지)."""
        order, checked = {}, 0
        for s in self.t["stations"]:
            order.setdefault(s[1], []).append(s[2])
        for a in self.t["access"]:
            if not a["w"]:
                continue
            seq = order[a["l"]]; k = seq.index(a["s"]); last = a["w"][-1]
            near = {"up": seq[k - 1] if k else None, "down": seq[k + 1] if k + 1 < len(seq) else None}
            said = {d for d, n in near.items() if n and f"{n.removesuffix('역')}역방향" in last}
            if said:
                checked += 1; self.assertIn(a["d"], said, a)
        self.assertGreater(checked, 50)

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
