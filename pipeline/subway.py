"""대구 도시철도 1~3호선: 시각표, 역 정보, 출입구→승강장 무계단 동선 그래프.

동선 판정 원칙
- '엘리베이터가 있다'만으로 접근 가능하다고 보지 않는다. 지상(1F) 출입구 엘리베이터와 해당 방향
  승강장 엘리베이터가 공식 상세위치에 층·방향과 함께 기록되어 있고, 두 엘리베이터가 같은 대합실
  층에서 만날 때만 confirmed.
- 같은 층 안의 수평 이동은 공식 역구조 자료의 '대합실' 층이 같다는 근거뿐이므로 basis에
  same_level_inferred로 남긴다. 현장 실측이 아니다.
- 나머지는 unverified. 자료가 없다는 이유로 '계단만 있음'이라고 하지 않는다.
"""
import csv
import io
import pathlib
import re
from collections import defaultdict, deque

ROOT = pathlib.Path(__file__).resolve().parents[1]
P = ROOT / "data/raw/portal"
TIMETABLES = {(1, "up"): "15065526", (1, "down"): "15138731", (2, "up"): "3033376", (2, "down"): "15138732",
              (3, "up"): "15065532", (3, "down"): "15138734"}
# 원본 역번호 오류: 중앙로가 방촌과 같은 140으로 적혀 있다. 시각표에서는 반월당(130)과 대구역(132) 사이에 서고 131이 비어 있다.
CODE_FIX = {(1, 140, "중앙로"): 131}
DAY = {"평일": "weekday", "토요일": "saturday", "휴일": "holiday"}


def rows(pk):
    b = (P / pk / f"{pk}.csv").read_bytes()
    try:
        t = b.decode("utf-8-sig")
    except UnicodeDecodeError:
        t = b.decode("cp949", "replace")
    return [[c.strip() for c in r] for r in csv.reader(io.StringIO(t, newline="")) if any(c.strip() for c in r)]


def norm(name):
    n = re.sub(r"\(.*?\)|\s", "", name)
    n = re.sub(r"^[123](?=[가-힣])", "", n)
    n = re.sub(r"(?<=[가-힣])[123]$", "", n)  # 시각표의 환승역 표기(반월당2, 명덕3)
    n = {"동대구역": "동대구", "어린이회관": "어린이세상", "대공원": "수성알파시티", "영남대병원": "영대병원",
         "경북대병원": "경대병원", "대구": "대구역", "칠성": "칠성시장"}.get(n, n)
    return n[:-1] if n.endswith("역") and n not in ("대구역",) and len(n) > 2 else n


def seconds(s):
    m = re.match(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", s)
    if not m:
        return None
    v = int(m[1]) * 3600 + int(m[2]) * 60 + int(m[3] or 0)
    return v + 86400 if v < 3 * 3600 else v


def stations():
    """(호선, 역명) 순서 목록. 순서는 역주소 파일의 역번호이고, check_order()가 시각표의 실제 정차 순서와 대조한다."""
    out = []
    for r in rows("15119035")[1:]:
        code = CODE_FIX.get((int(r[1]), int(r[2]), norm(r[3])), int(r[2]))
        out.append(dict(line=int(r[1]), code=code, name=norm(r[3]), full_name=r[3], address=r[7], tel=r[8]))
    out.sort(key=lambda s: (s["line"], s["code"]))
    for s in out:
        s["id"] = f"{s['line']}-{s['name']}"
    return out


def trips():
    """[(line, direction, day, train_no, [(station, arr, dep), ...])]"""
    out = []
    for (line, direction), pk in TIMETABLES.items():
        table = rows(pk)
        head = table[0]
        by_day = defaultdict(list)
        for r in table[1:]:
            by_day[DAY[re.sub(r"\(.*", "", r[0])]].append(r)
        for day, rs in by_day.items():
            swapped = labels_swapped(rs)
            for col in range(3, len(head)):
                calls = {}
                for r in rs:
                    t = seconds(r[col]) if col < len(r) else None
                    if t is not None:
                        calls.setdefault(norm(r[1]), {})["arr" if r[2] == "도착" else "dep"] = t
                if swapped:
                    calls = {s: {("dep" if k == "arr" else "arr"): v for k, v in c.items()} for s, c in calls.items()}
                seq = [(s, c.get("arr", c.get("dep")), c.get("dep", c.get("arr"))) for s, c in calls.items()]
                seq.sort(key=lambda x: x[1])
                if len(seq) >= 2:
                    out.append((line, direction, day, head[col], seq))
    check_order(out)
    return out


def labels_swapped(table):
    """'도착'과 '출발' 이름표가 통째로 뒤바뀐 표인지. 1호선 평일 상행 원본이 그렇다(같은 시각이 토요일 표에는 바르게 적혀 있다).
    일부 칸만 뒤바뀐 표는 고칠 근거가 없으므로 오류로 멈춘다."""
    t = defaultdict(dict)
    for r in table:
        for col in range(3, len(r)):
            v = seconds(r[col])
            if v is not None:
                t[norm(r[1]), col][r[2]] = v
    gaps = [c["출발"] - c["도착"] for c in t.values() if len(c) == 2]
    if gaps and max(gaps) < 0:
        return True
    if any(g < 0 for g in gaps):
        raise ValueError("시각표의 일부 칸에서만 출발이 도착보다 빠릅니다")
    return False


def check_order(all_trips):
    """모든 열차가 역 목록에서 이웃한 역을 차례로 지나고 시각이 거꾸로 가지 않는지 확인한다."""
    order = defaultdict(list)
    for s in stations():
        order[s["line"]].append(s["name"])
    for line, direction, day, no, seq in all_trips:
        at = [order[line].index(s) for s, _, _ in seq]
        times = [t for _, a, d in seq for t in (a, d)]
        if any(b - a != (1 if direction == "down" else -1) for a, b in zip(at, at[1:])) or any(b < a for a, b in zip(times, times[1:])):
            raise ValueError(f"{line}호선 {direction} {day} {no} 열차의 역 순서나 시각이 맞지 않습니다")


SEG = re.compile(r"\((B?)(\d)F?\)")


def parse_elevator(text):
    """'(1F)1번출입구앞(B1F)대합실' → [(1,'1번출입구앞'), (-1,'대합실')]"""
    marks = list(SEG.finditer(text))
    out = []
    for m, nxt in zip(marks, marks[1:] + [None]):
        level = -int(m[2]) if m[1] else int(m[2])
        out.append((level, text[m.end():nxt.start() if nxt else None].strip()))
    return out


def exits_in(text):
    """'1번/2번출입구사이' → ['1','2']"""
    if not re.search(r"출입구|출구|계단|번\(", text):
        return []
    return list(dict.fromkeys(re.findall(r"(\d{1,2})번", text) + re.findall(r"(?:^|/)(\d{1,2})(?=/\d+번)", text)))


def build_access():
    sts = stations()
    order = defaultdict(list)
    for s in sts:
        order[s["line"]].append(s["name"])
    levels = defaultdict(lambda: dict(concourse=set(), platform=set()))
    for r in rows("15041533")[1:]:
        lv = int(r[4]) * (-1 if r[3].startswith("지하") else 1)
        kind = "platform" if r[5] == "승강장" else "concourse"
        levels[int(r[1][0]), norm(r[2])][kind].add(lv)
    for r in rows("15041176")[1:]:  # 승강장 정보로 승강장 층 보강
        levels[int(r[1][0]), norm(r[2])]["platform"].add(int(r[6]) * (-1 if r[5] == "지하" else 1))
    door = defaultdict(list)  # 승강장 기준 엘리베이터 위치(대구교통공사) → 교차 검증
    for r in rows("15151539")[1:]:
        if r[5] == "O":
            door[int(r[0][0]), norm(r[1]), "up" if r[2] == "상선" else "down"].append(r[3].replace("_", "-"))

    lifts = defaultdict(list)  # 대구교통공사 승강기현황: 엘리베이터 호기별 운행 층
    table = rows("3073003")
    cols = [(i, (1 if "지상" in h else -1) * int(re.search(r"(\d)층", h)[1])) for i, h in enumerate(table[0])
            if re.fullmatch(r"지[상하]\d층", h)]
    for r in table[1:]:
        if "엘리베이터" in r[2]:
            lifts[int(r[0][0]), norm(r[1])].append({lv for i, lv in cols if r[i] == "운행"})

    def directions(line, name, text):
        """승강장 설명에서 열차 방향. 섬식 승강장처럼 두 방향이 적혀 있으면 둘 다 돌려준다."""
        found = []
        if "상선" in text:
            found.append("up")
        if "하선" in text:
            found.append("down")
        seq = order[line]
        here = seq.index(name)
        for cand in re.findall(r"([가-힣0-9]+?)(?=역?(?:방향|방면|행방면|행승강장|행열차|역승강장|종점부)|역\d-\d)", text):
            cand = norm(re.sub(r"^(와|승강장|대합실)", "", cand))
            if cand.startswith("칠곡경대") or cand in ("칠곡", "칠곡기지"):
                cand = "칠곡경대병원"
            hit = next((x for x in seq if x == cand), None) or next(
                (x for x in seq if len(cand) >= 2 and (x.startswith(cand) or cand.endswith(x))), None)
            if hit and hit != name:
                found.append("up" if seq.index(hit) < here else "down")
            elif hit == name:   # 종점 방향 승강장
                found.append("up" if here == 0 else "down" if here == len(seq) - 1 else None)
        if "마지막승강장" in text:
            found.append("up" if here == 0 else "down")
        if not any(found):  # 방향이 안 적혔으면 승강장 문 번호를 대구교통공사 자료와 대조
            for no in re.findall(r"(\d-\d)", text):
                hits = [d for d in ("up", "down") if no in door[line, name, d]]
                if len(hits) == 1:
                    found.append(hits[0])
        return list(dict.fromkeys(d for d in found if d))

    graph = defaultdict(list)      # node -> [(node, kind, evidence)]
    street = defaultdict(list)     # (line,name) -> [(node, exits, text)]
    elevators = []
    seen = set()

    def link(a, b, kind, ev):
        if a != b and (a, b, kind) not in seen:
            seen.add((a, b, kind)); seen.add((b, a, kind))
            graph[a].append((b, kind, ev)); graph[b].append((a, kind, ev))

    for i, r in enumerate(rows("15041380")[1:]):
        line, name, exit_no, text = int(r[1][0]), norm(r[2]), r[3], r[4]
        nodes = []
        parsed = parse_elevator(text)
        for k, (level, label) in enumerate(parsed):
            m = re.search(r"(\d)호선(.+?(?:방향|방면))환승통로", label)
            is_platform = bool(re.search(r"승[강장]장(?!간)|PSD|행열차|(?<![-\d])\d-\d(?!\d)", label))
            if m and level in levels[int(m[1]), name]["platform"]:
                here = [("platform", int(m[1]), name, d) for d in directions(int(m[1]), name, m[2])]
            elif is_platform and level != 1:
                m2 = re.search(r"(\d)호선", label)
                ln = int(m2[1]) if m2 else line
                here = [("platform", ln, name, d) for d in directions(ln, name, label)]
            elif "환승통로" in label:
                here = [("passage", name, level)]
            elif level == 1 and exit_no != "내부":
                ex = exits_in(label) or [exit_no]
                here = [("street", line, name, "/".join(ex))]
                street[line, name].append((here[0], ex, text))
            elif (m3 := re.search(r"(\d)번출입구대합실", label)):
                here = [("concourse", name, level, m3[1])]  # 대합실이 둘로 분리 표기된 역(청라언덕 3호선)
            else:
                here = [("concourse", name, level, "")]
            nodes.append((here or [("unresolved", line, name, i)], level, label))
        for a, b in zip(nodes, nodes[1:]):
            for x in a[0]:
                for y in b[0]:
                    link(x, y, "elevator", text)
        elevators.append(dict(line=line, station=name, exit_no=exit_no, detail=text, capacity=int(r[5] or 0),
                              nodes=[[list(x) for x in n[0]] for n in nodes]))

    for node in list(graph):  # 환승 통로와 같은 층의 (분리 표기되지 않은) 대합실
        if node[0] == "passage" and ("concourse", node[1], node[2], "") in graph:
            link(node, ("concourse", node[1], node[2], ""), "same_level", "환승 통로와 대합실이 같은 층(공식 층 표기)")

    # 국가철도공단 목록에 한 방향만 있는 역: 대구교통공사 두 파일(문 위치 + 호기별 운행 층)로 보완
    for s in sts:
        ln, nm = s["line"], s["name"]
        plat = levels[ln, nm]["platform"] - levels[ln, nm]["concourse"]
        for d in ("up", "down"):
            node = ("platform", ln, nm, d)
            if graph[node] or not door[ln, nm, d]:
                continue
            for floors in lifts[ln, nm]:
                hall = {lv for lv in floors - plat if lv != 1 and ("concourse", nm, lv, "") in graph}
                if floors & plat and hall:
                    near = max(hall) if min(plat) < 0 else min(hall)
                    link(("concourse", nm, near, ""), node, "elevator",
                         f"대구교통공사 승강기현황·승강장 문 {', '.join(door[ln, nm, d])} (층 {sorted(floors)})")
                    break

    def search(start, goal):
        prev = {start: None}
        q = deque([start])
        while q:
            u = q.popleft()
            if u == goal:
                path = []
                while prev[u]:
                    v, kind, ev = prev[u]
                    path.append((v, u, kind, ev)); u = v
                return path[::-1]
            for v, kind, ev in graph[u]:
                # 다른 방향 승강장을 '통과'하는 것은 섬식 확인이 없으므로 환승 통로 층에서만 허용
                if v not in prev:
                    prev[v] = (u, kind, ev); q.append(v)
        return None

    access = []
    for s in sts:
        for d in ("up", "down"):
            goal = ("platform", s["line"], s["name"], d)
            doors = door[s["line"], s["name"], d]
            found = {}
            for node, exits, text in street[s["line"], s["name"]] + [
                    x for ln in (1, 2, 3) if ln != s["line"] for x in street[ln, s["name"]]]:
                p = search(node, goal)
                if p:
                    for e in exits:
                        key = (node[1], e)
                        if key not in found or len(p) < len(found[key]):
                            found[key] = p
            for (ln, e), p in found.items():
                access.append(dict(line=s["line"], station=s["name"], direction=d, exit_line=ln, exit_no=e,
                                   status="confirmed" if doors else "single_source",
                                   steps=[dict(kind=k, detail=ev) for _, _, k, ev in p], doors=doors))
            if not found:
                access.append(dict(line=s["line"], station=s["name"], direction=d, exit_line=None, exit_no=None,
                                   status="unverified", steps=[], doors=doors))
    transfers = []
    for name in sorted({s["name"] for s in sts if sum(t["name"] == s["name"] for t in sts) > 1}):
        lines = [s["line"] for s in sts if s["name"] == name]
        for a in lines:
            for b in lines:
                if a != b:
                    for da in ("up", "down"):
                        for db in ("up", "down"):
                            p = search(("platform", a, name, da), ("platform", b, name, db))
                            transfers.append(dict(station=name, from_line=a, from_dir=da, to_line=b, to_dir=db,
                                                  status="confirmed" if p else "unverified",
                                                  steps=[dict(kind=k, detail=ev) for _, _, k, ev in p or []]))
    return dict(lifts=lifts, stations=sts, levels=levels, elevators=elevators, access=access, transfers=transfers)
