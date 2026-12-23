"""대구권 OSM 보행로·교통 시설 추출 (Geofabrik 전국 pbf → data/cache/osm_daegu.pkl).

세 번 훑는다: 범위 안 노드 → 보행 관련 길 → 버스·도시철도 노선 관계.
"""
import pickle
import pathlib
import sys
import time

import numpy as np
import osmium
import osmium.osm as oo

ROOT = pathlib.Path(__file__).resolve().parents[1]
PBF = ROOT / "data/raw/osm/south-korea-latest.osm.pbf"
OUT = ROOT / "data/cache/osm_daegu.pkl"
BBOX = (128.33, 35.60, 128.92, 36.34)  # 대구(군위 포함)·경산·하양
WAY_KEYS = ("highway", "foot", "footway", "sidewalk", "access", "surface", "incline", "wheelchair", "bridge",
            "tunnel", "layer", "level", "name", "ramp", "ramp:wheelchair", "handrail", "step_count", "crossing",
            "crossing:signals", "smoothness", "width", "indoor", "conveying", "sidewalk:both", "sidewalk:left",
            "sidewalk:right", "lit", "oneway:foot")
POI = {"railway": {"subway_entrance", "station", "stop"}, "highway": {"crossing", "elevator", "bus_stop"},
       "public_transport": {"platform", "stop_position"}, "amenity": {"hospital", "bench", "shelter", "toilets"},
       "entrance": None, "barrier": None, "kerb": None}


def main():
    t = time.time()
    x0, y0, x1, y1 = BBOX
    ids, lon, lat, poi = [], [], [], {}
    for n in osmium.FileProcessor(str(PBF), oo.NODE):
        loc = n.location
        if x0 <= loc.lon <= x1 and y0 <= loc.lat <= y1:
            ids.append(n.id); lon.append(loc.lon); lat.append(loc.lat)
            if len(n.tags):
                tags = dict(n.tags)
                if any(k in tags and (v is None or tags[k] in v) for k, v in POI.items()):
                    poi[n.id] = tags
    ids = np.array(ids, np.int64); lon = np.array(lon); lat = np.array(lat)
    print("nodes", len(ids), "poi", len(poi), round(time.time() - t), flush=True)
    inside = set(ids.tolist())

    ways, relations = [], []
    fp = osmium.FileProcessor(str(PBF), oo.WAY).with_filter(osmium.filter.KeyFilter("highway"))
    for w in fp:
        refs = [r.ref for r in w.nodes]
        if any(r in inside for r in refs):
            ways.append((w.id, refs, {k: w.tags[k] for k in WAY_KEYS if k in w.tags}))
    print("ways", len(ways), round(time.time() - t), flush=True)
    fp = osmium.FileProcessor(str(PBF), oo.RELATION).with_filter(
        osmium.filter.TagFilter(("route", "bus"), ("route", "subway"), ("route", "monorail"), ("route", "light_rail")))
    for r in fp:
        mem = [(m.type, m.ref, m.role) for m in r.members]
        if any(ty == "n" and ref in inside for ty, ref, _ in mem):
            relations.append((r.id, dict(r.tags), mem))
    print("relations", len(relations), round(time.time() - t), flush=True)
    used = np.unique(np.array([r for _, refs, _ in ways for r in refs] + list(poi), np.int64))
    keep = np.isin(ids, used)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "wb") as f:
        pickle.dump(dict(bbox=BBOX, ids=ids[keep], lon=lon[keep], lat=lat[keep], poi=poi, ways=ways,
                         relations=relations), f, protocol=4)
    print("saved", keep.sum(), OUT.stat().st_size, round(time.time() - t), flush=True)


if __name__ == "__main__":
    sys.exit(main())
