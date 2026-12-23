"""독립 검증: 병원이 심평원에 신고한 지하철역·버스 노선이 우리 교통 자료에서도 병원 근처에 나오는가."""
import json
import math
import pathlib
import re
import sqlite3
import sys

from .subway import norm

ROOT = pathlib.Path(__file__).resolve().parents[1]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    c = sqlite3.connect(ROOT / "data/hospital_companion.sqlite")
    H = {r[0]: r[1:] for r in c.execute("select id,lat,lon,display,type from hospitals")}
    st = {}
    for name, la, lo in c.execute("select distinct name,lat,lon from stations"):
        st[name] = (la, lo)
    stops = {i: (la, lo) for i, la, lo in c.execute("select id,lat,lon from bus_stops")}
    routes = {}
    for r, s in c.execute("select distinct route, stop_id from bus_service"):
        routes.setdefault(s, set()).add(r)
    known = set().union(*routes.values())
    d = lambda a, b: math.hypot((a[0] - b[0]) * 110950, (a[1] - b[1]) * 90200)
    sub, bus, old, misses = [], [], 0, []
    for hid, mode, line, stop in c.execute("select hospital_id,mode,line,stop from hospital_transport"):
        p = H[hid][:2]
        if "지하철" in mode:
            names = [n for n in st if n in norm(re.sub(r"역.*", "역", stop or "")) or n + "역" in (stop or "")]
            if names:
                n = max(names, key=len)
                rank = sorted(st, key=lambda k: d(st[k], p)).index(n)
                sub.append((rank, d(st[n], p)))
        elif "버스" in mode:
            for r in re.findall(r"(?:급행|순환|동구|북구|남구|서구|수성|달서|달성|성서|칠곡|팔공|가창|직행)?\d+(?:-\d+)?", line or ""):
                if r not in known:
                    old += 1; continue
                near = min((d(q, p) for s, q in stops.items() if r in routes.get(s, ())), default=9e9)
                bus.append(near <= 600)
                if near > 600: misses.append((H[hid][2], r, round(near)))
    out = dict(subway_mentions=len(sub), station_nearest_top1=round(sum(r == 0 for r, _ in sub) / len(sub), 4), station_nearest_top3=round(sum(r < 3 for r, _ in sub) / len(sub), 4),
               bus_mentions=len(bus), bus_route_within_600m=round(sum(bus) / len(bus), 4), bus_mentions_of_discontinued_routes=old, bus_miss_examples=misses[:12])
    # 첫차 사슬과 막차 사슬이 같은 순서를 말하는가 (복원 순서의 내부 일치도)
    from . import bus as B
    S, G = B.load_stops(), B.load_schedule()
    agree = total = 0
    whole = []
    for k, rows in G.items():
        rows = [r for r in rows if r[0] in S]
        ps = B.patterns(rows, S)
        n = len({r[0] for r in rows})
        whole.append(max(map(len, ps), default=0) / n if n else 0)
        T = {r[0]: r for r in rows}
        for a, b in ((x[0], y[0]) for p in ps[:1] for x, y in zip(p, p[1:])):
            df, dl = T[b][1] - T[a][1], T[b][2] - T[a][2]
            total += 1
            agree += abs(df - dl) <= 1
    out.update(route_groups=len(whole), full_sequence_groups=round(sum(w == 1 for w in whole) / len(whole), 4), median_coverage=sorted(whole)[len(whole) // 2], consecutive_pairs=total, first_last_interval_agree_within_1min=round(agree / total, 4))
    (ROOT / "data/eval").mkdir(exist_ok=True)
    (ROOT / "data/eval/transit_validation.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
