"""OSM 보행 그래프. 계단·횡단보도·보도 확인 여부를 간선 플래그로 보존하고, 지형 고도를 붙인다.

플래그: 1 계단, 2 횡단보도, 4 차도 중심선(보도 여부 미확인), 8 보행 전용/보도 확인, 16 비포장, 32 휠체어 불가 표기,
       64 큰길(primary·secondary·trunk), 128 엘리베이터/실내
고도는 Copernicus GLO-30(약 30m 격자, 건물 포함 표면 고도)을 완만하게 처리한 '지형 추정'이며 실측 경사가 아니다.
"""
import math
import pathlib
import pickle

import numpy as np
from scipy import ndimage, sparse
from scipy.sparse import csgraph
from scipy.spatial import cKDTree

ROOT = pathlib.Path(__file__).resolve().parents[1]
CACHE = ROOT / "data/cache"
FOOT = {"footway", "path", "pedestrian", "steps", "corridor", "cycleway", "track", "elevator", "platform"}
ROAD = {"residential", "living_street", "service", "unclassified", "tertiary", "tertiary_link", "secondary",
        "secondary_link", "primary", "primary_link", "trunk", "trunk_link", "road"}
BIG = {"secondary", "secondary_link", "primary", "primary_link", "trunk", "trunk_link"}
STEPS, CROSS, ROADC, PED, UNPAVED, NOWHEEL, BIGROAD, INDOOR = 1, 2, 4, 8, 16, 32, 64, 128
MAX_SEG = 45.0


def way_flags(tags):
    hw = tags.get("highway")
    foot, access = tags.get("foot"), tags.get("access")
    if foot in ("no", "private", "use_sidepath") or (access in ("no", "private") and foot not in ("yes", "designated", "permissive")):
        return None
    sidewalk = {tags.get(k) for k in ("sidewalk", "sidewalk:both", "sidewalk:left", "sidewalk:right")} & {
        "both", "left", "right", "yes", "separate"}
    if hw in ("trunk", "trunk_link") and not sidewalk and foot not in ("yes", "designated"):
        return None                       # 자동차 전용에 가까운 도로는 보행 확인이 없으면 제외
    if tags.get("tunnel") == "yes" and hw in BIG and not sidewalk and foot != "yes":
        return None
    if hw in FOOT:
        f = PED
    elif hw in ROAD:
        f = PED if sidewalk or hw in ("living_street",) else ROADC
        if hw in BIG:
            f |= BIGROAD
    else:
        return None
    if hw == "cycleway" and foot not in ("yes", "designated", "permissive"):
        f = ROADC
    if hw == "steps" or tags.get("conveying"):
        f |= STEPS
    if tags.get("footway") == "crossing" or tags.get("crossing") not in (None, "no"):
        f |= CROSS
    if tags.get("surface") in ("unpaved", "gravel", "dirt", "ground", "grass", "sand", "earth", "mud", "pebblestone"):
        f |= UNPAVED
    if tags.get("wheelchair") == "no":
        f |= NOWHEEL
    if hw in ("elevator", "corridor") or tags.get("indoor") == "yes":
        f |= INDOOR
    return f


def elevation(lon, lat):
    import tifffile
    out = np.full(len(lon), np.nan)
    for lat0 in (35, 36):
        f = ROOT / f"data/raw/dem/Copernicus_DSM_COG_10_N{lat0}_00_E128_00_DEM.tif"
        z = tifffile.imread(f).astype(np.float32)
        n = z.shape[0]
        z = ndimage.gaussian_filter(ndimage.percentile_filter(z, 25, size=3), 1.5)  # 건물 높이 영향 완화
        m = (lat >= lat0) & (lat < lat0 + 1)
        out[m] = ndimage.map_coordinates(z, [(lat0 + 1 - lat[m]) * n - 0.5, (lon[m] - 128) * z.shape[1] - 0.5],
                                         order=1, mode="nearest")
    return out


def build():
    d = pickle.load(open(CACHE / "osm_daegu.pkl", "rb"))
    ids, lon, lat = d["ids"], d["lon"], d["lat"]
    kx = 111320 * math.cos(math.radians(35.87)); ky = 110950
    X, Y = lon * kx, lat * ky
    index = {int(i): k for k, i in enumerate(ids)}
    crossing = {n for n, t in d["poi"].items() if t.get("highway") == "crossing"}
    ways = []
    use = np.zeros(len(ids), np.int32)
    for wid, refs, tags in d["ways"]:
        f = way_flags(tags)
        if f is None:
            continue
        run = []
        for r in refs + [None]:
            k = index.get(r) if r is not None else None
            if k is None:
                if len(run) > 1:
                    ways.append((run, f))
                    for q in run:
                        use[q] += 1
                    use[run[0]] += 1; use[run[-1]] += 1
                run = []
            else:
                run.append(k)
    A, B, L, F = [], [], [], []
    for run, f in ways:
        start, acc, extra = run[0], 0.0, 0
        for a, b in zip(run, run[1:]):
            acc += math.hypot(X[a] - X[b], Y[a] - Y[b])
            if int(ids[b]) in crossing:
                extra |= CROSS
            if use[b] > 1 or acc >= MAX_SEG:
                if start != b:
                    A.append(start); B.append(b); L.append(acc); F.append(f | extra)
                start, acc, extra = b, 0.0, 0
    A, B, L, F = map(np.array, (A, B, L, F))
    # 계단 없이 이어진 가장 큰 연결 성분을 표시(출발지·정류소를 고립된 길에 붙이지 않기 위함)
    n = len(ids)
    ok = (F & STEPS) == 0
    _, comp = csgraph.connected_components(sparse.coo_matrix((np.ones(ok.sum()), (A[ok], B[ok])), (n, n)), directed=False)
    main = np.bincount(comp).argmax()
    _, comp_all = csgraph.connected_components(sparse.coo_matrix((np.ones(len(A)), (A, B)), (n, n)), directed=False)
    keep_edge = comp_all[A] == np.bincount(comp_all).argmax()
    A, B, L, F = A[keep_edge], B[keep_edge], L[keep_edge], F[keep_edge]
    nodes = np.unique(np.concatenate([A, B]))
    remap = np.full(n, -1); remap[nodes] = np.arange(len(nodes))
    g = dict(lon=lon[nodes], lat=lat[nodes], x=X[nodes], y=Y[nodes], a=remap[A].astype(np.int32),
             b=remap[B].astype(np.int32), length=L, flags=F.astype(np.uint8), stepfree=comp[nodes] == main,
             elev=elevation(lon[nodes], lat[nodes]), kx=kx, ky=ky)
    np.savez_compressed(CACHE / "walk.npz", **g)
    return g, d


def snapper(g, stepfree=True):
    sel = np.flatnonzero(g["stepfree"]) if stepfree else np.arange(len(g["lon"]))
    tree = cKDTree(np.c_[g["x"][sel], g["y"][sel]])

    def snap(lon, lat):
        dist, i = tree.query(np.c_[np.asarray(lon) * g["kx"], np.asarray(lat) * g["ky"]])
        return sel[i], dist
    return snap


if __name__ == "__main__":
    g, d = build()
    f = g["flags"]
    print("nodes", len(g["lon"]), "edges", len(f), "stepfree nodes", int(g["stepfree"].sum()))
    for name, bit in dict(steps=1, crossing=2, road=4, ped=8, big=64).items():
        print(name, int(((f & bit) > 0).sum()), round(g["length"][(f & bit) > 0].sum() / 1000), "km")
    print("elev", np.nanpercentile(g["elev"], [0, 50, 100]), "nan", int(np.isnan(g["elev"]).sum()))
    from collections import Counter
    print(Counter(t.get("railway") or t.get("highway") or t.get("amenity") or "etc" for t in d["poi"].values()).most_common(12))
    print(Counter(r[1].get("route") for r in d["relations"]))
