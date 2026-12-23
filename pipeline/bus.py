"""대구 시내버스: 정류소별 첫차·막차 공식 시각에서 운행 순서와 구간 시간을 복원한다.

공개 파일에는 '노선별 정류소 순서'가 없다. 대신 정류소마다 첫차/막차 통과 예정 시각이 있다.
같은 차량이 지나간 정류소들은 시각이 이어지고 이동 속도가 현실적이므로, 시각순으로 훑으며
물리적으로 가능한 연결만 이어 붙여 사슬(chain)을 만든다. 이을 수 없으면 끊는다(추정으로 잇지 않는다).
"""
import csv
import glob
import math
import pathlib
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parents[1]
P = ROOT / "data/raw/portal"
DAYS = {"평일": "weekday", "휴일": "holiday", "토요일(감차)": "saturday", "공통": "all", "토요일(1,3,5주)": "saturday_135"}


def minutes(s):
    h, m = map(int, s.strip().split(":")[:2])
    v = h * 60 + m
    return v + 1440 if v < 180 else v


def load_stops():
    import shapefile
    from pyproj import Transformer
    d = P / "15070487/x"
    if not d.exists():
        import zipfile
        zipfile.ZipFile(P / "15070487/15070487.zip").extractall(d)
    tr = Transformer.from_crs((next(d.glob("bs_*.prj"))).read_text(), 4326, always_xy=True)
    rd = shapefile.Reader(shp=open(next(d.glob("bs_*.shp")), "rb"), dbf=open(next(d.glob("bs_*.dbf")), "rb"),
                          encoding="utf-8", encodingErrors="replace")
    out = {}
    for sr in rd.iterShapeRecords():
        x, y = sr.shape.points[0]
        lon, lat = tr.transform(x, y)
        r = sr.record
        out[r["bs_id"]] = dict(id=r["bs_id"], name=r["bs_nm"].strip(), x=x, y=y, lon=lon, lat=lat,
                               routes=[s.strip() for s in r["route_no"].split(",") if s.strip()])
    return out


def load_schedule():
    rows = list(csv.reader(open(P / "15060936/15060936.csv", encoding="utf-8-sig", newline="")))[1:]
    g = defaultdict(list)
    for sid, _name, route, direction, day, first, last, trips, headway in rows:
        try:
            h = float(headway or 0)
            g[route, direction, DAYS[day]].append(  # 하루 1회 운행이면 원본 배차간격이 'NaN'
                (sid, minutes(first), minutes(last), int(trips), h if math.isfinite(h) else 0.0))
        except ValueError:
            continue
    return g


def dist(a, b):
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def plausible(dt, d):
    """dt분(정류소 시각은 분 단위 반올림) 동안 직선 d미터를 갈 수 있는가."""
    if d > (dt + 1) * 1100:            # 약 66km/h 초과
        return False
    if dt > 3 + d / 100 and dt > 4:    # 거의 제자리인데 오래 걸림: 서로 다른 차량
        return False
    return d <= 6000 or dt >= 5


def chains(rows, stops, key):
    """시각순 다중 추적. 각 정류소를 가장 가까운(가능한) 사슬 끝에 붙인다."""
    todo = sorted(rows, key=lambda r: r[key])
    out = []
    i = 0
    while i < len(todo):
        j = i
        while j < len(todo) and todo[j][key] == todo[i][key]:
            j += 1
        group = list(todo[i:j])
        while group:  # 같은 분에 찍힌 정류소는 사슬 끝에서 가까운 순으로 배치
            best = None
            for r in group:
                for c in out:
                    tail = c[-1]
                    d = dist(stops[tail[0]], stops[r[0]])
                    if tail[0] != r[0] and plausible(r[key] - tail[key], d):
                        score = d + 60 * (r[key] - tail[key])
                        if best is None or score < best[0]:
                            best = (score, r, c)
            if best:
                best[2].append(best[1])
                group.remove(best[1])
            else:
                out.append([group.pop(0)])
        i = j
    return out


def patterns(rows, stops):
    """첫차 사슬과 막차 사슬 가운데 다른 사슬에 포함되지 않는 것만 남긴다."""
    rows = [r for r in rows if r[0] in stops]
    cand = []
    for key in (2, 1):
        for c in chains(rows, stops, key):
            if len(c) >= 2:
                base = c[0][key]
                cand.append([(r[0], r[key] - base) for r in c])
    cand.sort(key=len, reverse=True)
    kept = []
    for c in cand:
        ids = [s for s, _ in c]
        dup = False
        for k in kept:
            pos = {s: i for i, (s, _) in enumerate(k)}
            seq = [pos.get(s, -1) for s in ids]
            if min(seq) >= 0 and all(a < b for a, b in zip(seq, seq[1:])):
                dup = True
                break
        if not dup:
            kept.append(c)
    return kept
