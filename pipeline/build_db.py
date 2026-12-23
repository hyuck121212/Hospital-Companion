"""원본 → 검증 → SQLite(data/hospital_companion.sqlite) + 브라우저용 스냅샷(web/public/data).

임시 파일에 완성한 뒤 교체하므로, 중간에 실패해도 이전 DB와 스냅샷은 그대로 남는다.
"""
import gzip
import hashlib
import json
import math
import os
import pathlib
import pickle
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timezone

import numpy as np

from . import bus, hospitals, subway, walk

ROOT = pathlib.Path(__file__).resolve().parents[1]
WEB = ROOT / "web/public/data"
DB = ROOT / "data/hospital_companion.sqlite"

SCHEMA = """
create table sources(id text primary key, name text, provider text, url text, license text, base_date text,
  portal_modified text, collected_at text, bytes int, sha256 text);
create table hospitals(id text primary key, hira_id text unique, name text not null, display text, type text, district text,
  dong text, address text, tel text, homepage text, lat real, lon real, opened text, doctors int, hours_json text,
  walk_node int, snap_m real, source_id text references sources(id));
create table hospital_departments(hospital_id text references hospitals(id), department text, primary key(hospital_id, department));
create table hospital_aliases(hospital_id text references hospitals(id), alias text, primary key(hospital_id, alias));
create table hospital_transport(hospital_id text references hospitals(id), mode text, line text, stop text, note text);
create table bus_stops(id text primary key, name text, lat real, lon real, walk_node int, snap_m real, source_id text);
create table bus_service(route text, direction text, day text, stop_id text references bus_stops(id), first_min int, last_min int,
  trips int, headway_min real, primary key(route, direction, day, stop_id));
create table bus_patterns(id integer primary key, route text, direction text, day text, stop_count int, method text);
create table bus_pattern_stops(pattern_id int references bus_patterns(id), seq int, stop_id text, offset_min int, primary key(pattern_id, seq));
create table stations(id text primary key, line int, code int, name text, full_name text, address text, tel text, lat real, lon real);
create table subway_calls(line int, direction text, day text, train text, seq int, station_id text references stations(id), arr_s int, dep_s int,
  primary key(line, direction, day, train, seq));
create table station_exits(station text, exit_no text, lat real, lon real, walk_node int, elevator text, escalator text, survey text,
  primary key(station, exit_no));
create table access_elevators(id integer primary key, line int, station text, exit_no text, detail text, capacity int, nodes_json text,
  installed text, live_status text, source_id text);
create table access_paths(line int, station text, direction text, exit_no text, status text, basis text, steps_json text, doors text, base_date text);
create table access_transfers(station text, from_line int, from_dir text, to_line int, to_dir text, status text, steps_json text);
create index i_h_name on hospitals(name); create index i_bs on bus_service(stop_id); create index i_sc on subway_calls(station_id);
"""


def sources():
    out = []
    for f in sorted((ROOT / "data/raw/portal").glob("*/meta.json")):
        m = json.loads(f.read_text(encoding="utf-8"))
        b = re.search(r"_(\d{8})$", m["name"] or "")
        out.append(dict(m, base_date=f"{b[1][:4]}-{b[1][4:6]}-{b[1][6:]}" if b else None))
    pbf = ROOT / "data/raw/osm/south-korea-latest.osm.pbf"
    stamp = datetime.fromtimestamp(pbf.stat().st_mtime, timezone.utc).isoformat()
    out.append(dict(id="osm", name="OpenStreetMap 대한민국 추출본(Geofabrik)", provider="OpenStreetMap contributors",
                    url="https://www.openstreetmap.org/copyright", license="ODbL 1.0", base_date=stamp[:10],
                    portal_modified=None, collected_at=stamp, bytes=pbf.stat().st_size, sha256=None))
    dem = ROOT / "data/raw/dem/Copernicus_DSM_COG_10_N35_00_E128_00_DEM.tif"
    stamp = datetime.fromtimestamp(dem.stat().st_mtime, timezone.utc).isoformat()
    out.append(dict(id="cop-dem", name="Copernicus DEM GLO-30", provider="ESA / Airbus",
                    url="https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM",
                    license="Copernicus DEM free licence (출처 표시)", base_date=None, portal_modified=None,
                    collected_at=stamp, bytes=dem.stat().st_size, sha256=None))
    return out


def exits(sts, poi, idx, lon, lat, access, kx, ky):
    """OSM 지하철 출입구(번호 포함)를 가장 가까운 역에 배정하고 공식 승강기 자료와 합친다."""
    from .subway import exits_in, norm, rows
    pts = defaultdict(list)
    for n, t in poi.items():
        if t.get("railway") == "station" and norm(t.get("name", "")) in {s["name"] for s in sts}:
            pts[norm(t["name"])].append((lon[idx[n]], lat[idx[n]]))
    center = {k: tuple(np.mean(v, axis=0)) for k, v in pts.items()}
    found = defaultdict(dict)
    for n, t in poi.items():
        if t.get("railway") == "subway_entrance" and t.get("ref"):
            x, y = lon[idx[n]], lat[idx[n]]
            d, name = min((math.hypot((x - c[0]) * kx, (y - c[1]) * ky), k) for k, c in center.items())
            if d < 500:
                for ref in re.findall(r"\d+(?:-\d+)?", t["ref"]):
                    found[name].setdefault(ref, (x, y))
    for r in rows("15178630")[1:]:  # 3호선 지상 에스컬레이터: 공식 출구 좌표
        found[norm(r[1])].setdefault(r[2], (float(r[4]), float(r[3])))
    escalator = defaultdict(set)
    for r in rows("15041357")[1:]:
        if r[4] != "내부":
            escalator[norm(r[2])].update([r[4]] + exits_in(r[5]))
    lifts = defaultdict(set)
    for a in access:
        if a["exit_no"]:
            lifts[a["station"]].add(a["exit_no"])
    out = []
    for name in center:
        nums = set(found[name]) | lifts[name]
        for no in sorted(nums, key=lambda s: [int(x) for x in s.split("-")]):
            p = found[name].get(no)
            e, s = no in lifts[name], no in escalator[name]
            out.append(dict(station=name, exit_no=no, lon=p and p[0], lat=p and p[1],
                            elevator="installed" if e else "not_listed", escalator="installed" if s else "not_listed",
                            survey="공식 자료에 출입구 엘리베이터 있음" if e else
                            "공식 자료에 에스컬레이터만 있음(엘리베이터 미확인)" if s else "승강 설비 자료 없음(미확인)"))
    return out, center


def calendar():
    import holidays
    y = date.today().year
    kr = holidays.KR(years=[y, y + 1])
    return {d.isoformat(): n for d, n in sorted(kr.items())}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    g = dict(np.load(ROOT / "data/cache/walk.npz"))
    snap = walk.snapper(g)
    src = sources()
    hs = hospitals.load()
    node, dist = snap([h["lon"] for h in hs], [h["lat"] for h in hs])
    for h, n, d in zip(hs, node, dist):
        h.update(uid="h" + hashlib.sha1(h["id"].encode()).hexdigest()[:10], node=int(n), snap=round(float(d), 1))

    stops = bus.load_stops()
    sched = bus.load_schedule()
    used = sorted({r[0] for v in sched.values() for r in v if r[0] in stops})
    node, dist = snap([stops[s]["lon"] for s in used], [stops[s]["lat"] for s in used])
    for s, n, d in zip(used, node, dist):
        stops[s].update(node=int(n), snap=round(float(d), 1))
    pats = {k: bus.patterns(v, stops) for k, v in sorted(sched.items())}

    acc = subway.build_access()
    trips = subway.trips()
    osm = pickle.load(open(ROOT / "data/cache/osm_daegu.pkl", "rb"))
    idx = {int(i): k for k, i in enumerate(osm["ids"])}
    ex, center = exits(acc["stations"], osm["poi"], idx, osm["lon"], osm["lat"], acc["access"], g["kx"], g["ky"])
    # 좌표 없는 출입구(엘리베이터 자료에만 있음)는 역 중심으로 대체하고 표시한다
    for e in ex:
        e["coord"] = "osm" if e["lon"] else "station_center"
        if not e["lon"]:
            e["lon"], e["lat"] = center[e["station"]]
    node, dist = snap([e["lon"] for e in ex], [e["lat"] for e in ex])
    for e, n, d in zip(ex, node, dist):
        c = center[e["station"]]
        hall = math.hypot((e["lon"] - c[0]) * g["kx"], (e["lat"] - c[1]) * g["ky"])
        e.update(node=int(n), snap=round(float(d), 1), inside=int(min(260, max(60, hall * 1.2 + 40))))

    # ---- SQLite
    tmp = DB.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    con.executescript(SCHEMA)
    con.executemany("insert into sources values(?,?,?,?,?,?,?,?,?,?)", [
        [s.get(k) for k in ("id", "name", "provider", "url", "license", "base_date", "portal_modified", "collected_at", "bytes", "sha256")] for s in src])
    con.executemany("insert into hospitals values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
        (h["uid"], h["id"], h["name"], h["display"], h["type"], h["district"], h["dong"], h["address"], h["tel"], h["homepage"],
         h["lat"], h["lon"], h["opened"], h["doctors"], json.dumps(h["hours"], ensure_ascii=False) if h["hours"] else None,
         h["node"], h["snap"], "15051059") for h in hs])
    con.executemany("insert or ignore into hospital_departments values(?,?)", [(h["uid"], d) for h in hs for d in h["departments"]])
    con.executemany("insert or ignore into hospital_aliases values(?,?)", [(h["uid"], a) for h in hs for a in h["aliases"]])
    con.executemany("insert into hospital_transport values(?,?,?,?,?)", [(h["uid"], t["mode"], t["line"], t["stop"], t["note"]) for h in hs for t in h["transport"]])
    con.executemany("insert into bus_stops values(?,?,?,?,?,?,?)", [(s, stops[s]["name"], stops[s]["lat"], stops[s]["lon"], stops[s]["node"], stops[s]["snap"], "15070487") for s in used])
    con.executemany("insert or ignore into bus_service values(?,?,?,?,?,?,?,?)", [(*k, *r) for k, v in sched.items() for r in v if r[0] in stops])
    pid = 0
    for (route, direction, day), ps in pats.items():
        for p in ps:
            pid += 1
            con.execute("insert into bus_patterns values(?,?,?,?,?,?)", (pid, route, direction, day, len(p), "first_last_bus_times"))
            con.executemany("insert into bus_pattern_stops values(?,?,?,?)", [(pid, i, s, t) for i, (s, t) in enumerate(p)])
    con.executemany("insert into stations values(?,?,?,?,?,?,?,?,?)", [
        (s["id"], s["line"], s["code"], s["name"], s["full_name"], s["address"], s["tel"], center[s["name"]][1], center[s["name"]][0]) for s in acc["stations"]])
    con.executemany("insert into subway_calls values(?,?,?,?,?,?,?,?)", [
        (ln, d, day, no, i, f"{ln}-{s}", a, b) for ln, d, day, no, seq in trips for i, (s, a, b) in enumerate(seq)])
    con.executemany("insert into station_exits values(?,?,?,?,?,?,?,?)", [
        (e["station"], e["exit_no"], e["lat"], e["lon"], e["node"], e["elevator"], e["escalator"], e["survey"]) for e in ex])
    con.executemany("insert into access_elevators(line,station,exit_no,detail,capacity,nodes_json,installed,live_status,source_id) values(?,?,?,?,?,?,?,?,?)", [
        (e["line"], e["station"], e["exit_no"], e["detail"], e["capacity"], json.dumps(e["nodes"], ensure_ascii=False), "yes", "unknown", "15041380") for e in acc["elevators"]])
    con.executemany("insert into access_paths values(?,?,?,?,?,?,?,?,?)", [
        (a["line"], a["station"], a["direction"], a["exit_no"], a["status"], "vertical_official+same_level_inferred" if a["steps"] else None,
         json.dumps(a["steps"], ensure_ascii=False), ",".join(a["doors"]), "2026-06-30") for a in acc["access"]])
    con.executemany("insert into access_transfers values(?,?,?,?,?,?,?)", [
        (t["station"], t["from_line"], t["from_dir"], t["to_line"], t["to_dir"], t["status"], json.dumps(t["steps"], ensure_ascii=False)) for t in acc["transfers"]])
    con.commit()
    assert con.execute("pragma integrity_check").fetchone()[0] == "ok"
    assert not con.execute("pragma foreign_key_check").fetchall()
    counts = {t: con.execute(f"select count(*) from {t}").fetchone()[0] for (t,) in con.execute(
        "select name from sqlite_master where type='table'").fetchall()}
    con.close()
    if counts["hospitals"] < 3000 or counts["bus_patterns"] < 300 or counts["subway_calls"] < 50000:
        raise SystemExit(f"건수가 비정상적으로 적어 교체하지 않음: {counts}")
    os.replace(tmp, DB)

    # ---- 브라우저 스냅샷
    WEB.mkdir(parents=True, exist_ok=True)

    def put(name, obj):
        p = WEB / (name + ".part")
        p.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
        os.replace(p, WEB / name)

    depts = [d for d, _ in Counter(d for h in hs for d in set(h["departments"])).most_common()]
    di = {d: i for i, d in enumerate(depts)}
    put("hospitals.json", dict(departments=depts, hospitals=[dict(
        id=h["uid"], n=h["name"], d=h["display"], t=h["type"], g=h["district"], o=h["dong"], a=h["address"], p=h["tel"], w=h["homepage"],
        y=round(h["lat"], 6), x=round(h["lon"], 6), k=h["node"], s=h["snap"], c=h["doctors"], q=sorted({di[x] for x in h["departments"]}),
        h=h["hours"], l=h["aliases"]) for h in hs]))
    si = {s: i for i, s in enumerate(used)}
    groups = []
    for (route, direction, day), ps in pats.items():
        rs = [r for r in sched[route, direction, day] if r[0] in stops]
        local = {}
        table = []
        for r in rs:
            if r[0] not in local:
                local[r[0]] = len(table)
                table.append([si[r[0]], r[1], r[2], r[3], r[4]])
        groups.append(dict(r=route, d=direction, day=day, s=table, p=[[[local[s], t] for s, t in p] for p in ps]))
    stn = {s["id"]: i for i, s in enumerate(acc["stations"])}
    st_trips = [[ln, d, day, no, [[stn[f"{ln}-{s}"], a, b] for s, a, b in seq]] for ln, d, day, no, seq in trips]
    path = [dict(l=a["line"], s=a["station"], d=a["direction"], e=a["exit_no"], v=a["status"], n=len(a["steps"]),
                 w=[x["detail"] for x in a["steps"]], o=a["doors"]) for a in acc["access"]]
    put("transit.json", dict(
        stops=[[s, stops[s]["name"], round(stops[s]["lat"], 6), round(stops[s]["lon"], 6), stops[s]["node"], stops[s]["snap"]] for s in used],
        groups=groups,
        stations=[[s["id"], s["line"], s["name"], s["tel"], round(center[s["name"]][1], 6), round(center[s["name"]][0], 6)] for s in acc["stations"]],
        trips=st_trips,
        exits=[[e["station"], e["exit_no"], round(e["lat"], 6), round(e["lon"], 6), e["node"], e["snap"], e["inside"], e["elevator"] == "installed", e["escalator"] == "installed", e["coord"]] for e in ex],
        access=path,
        transfers=[[t["station"], t["from_line"], t["from_dir"], t["to_line"], t["to_dir"], t["status"], len(t["steps"]), [x["detail"] for x in t["steps"]]] for t in acc["transfers"]],
        holidays=calendar()))
    n, m = len(g["lon"]), len(g["a"])
    lon0, lat0 = 128.0, 35.0
    buf = b"HCW1" + np.array([n, m], "<u4").tobytes()
    buf += np.round((g["lon"] - lon0) * 1e6).astype("<u4").tobytes() + np.round((g["lat"] - lat0) * 1e6).astype("<u4").tobytes()
    buf += g["a"].astype("<u4").tobytes() + g["b"].astype("<u4").tobytes()
    buf += np.round(g["elev"] * 10).astype("<i2").tobytes() + np.clip(np.round(g["length"] * 10), 1, 65535).astype("<u2").tobytes()
    buf += g["flags"].astype("u1").tobytes() + g["stepfree"].astype("u1").tobytes()
    p = WEB / "walk.bin.part"
    p.write_bytes(gzip.compress(buf, 9, mtime=0))
    os.replace(p, WEB / "walk.bin")
    put("meta.json", dict(built_at=datetime.now(timezone.utc).isoformat(), counts=counts, region="대구광역시",
                          realtime=False, sources=[{k: s.get(k) for k in ("id", "name", "provider", "url", "license", "base_date", "collected_at")} for s in src]))
    (ROOT / "data/sources.json").write_text(json.dumps([dict(s, file=None) for s in src], ensure_ascii=False, indent=1), encoding="utf-8")
    # 역별·출입구별 조사표
    import csv
    with open(ROOT / "data/station_exit_survey.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["역", "출입구", "엘리베이터(공식 자료)", "에스컬레이터(공식 자료)", "조사 결과", "위도", "경도", "좌표 근거"])
        for e in ex:
            w.writerow([e["station"], e["exit_no"], e["elevator"], e["escalator"], e["survey"], round(e["lat"], 6), round(e["lon"], 6), e["coord"]])
    with open(ROOT / "data/station_platform_access.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["호선", "역", "방향", "출입구", "무계단 동선", "승강장 문", "공식 근거"])
        for a in acc["access"]:
            w.writerow([a["line"], a["station"], a["direction"], a["exit_no"] or "-", a["status"], " ".join(a["doors"]), " → ".join(x["detail"] for x in a["steps"])])
    print(json.dumps(counts, ensure_ascii=False))
    print({f.name: f.stat().st_size for f in WEB.iterdir()})
    print("snap 거리 p50/p95/max", *[np.percentile([x["snap"] for x in v], [50, 95, 100]).round(1) for v in (hs, [stops[s] for s in used], ex)])
    print("출입구 좌표", Counter(e["coord"] for e in ex), Counter(e["survey"] for e in ex))


if __name__ == "__main__":
    main()
