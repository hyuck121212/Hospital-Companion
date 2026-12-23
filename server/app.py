"""선택 서버: 국토교통부(TAGO) 버스 도착정보를 대신 조회해 인증키를 숨긴다. 키가 없으면 realtime=false로만 답한다.

받는 것은 정류소 번호뿐이다. 이용자 위치·음성·병원·이름은 받지도 기록하지도 않는다.
실행: DATA_GO_KR_KEY=... ALLOW_ORIGIN=https://... uvicorn server.app:app --port 8787
"""
import json
import math
import os
import pathlib
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Path
from fastapi.middleware.cors import CORSMiddleware

ROOT = pathlib.Path(__file__).resolve().parents[1]
API = "https://apis.data.go.kr/1613000"
CACHE_S, LIMIT_PER_DAY = 20, int(os.getenv("UPSTREAM_DAILY_LIMIT", "9000"))


class Upstream(Exception):
    pass


class Tago:
    def __init__(self, key, stops, transport=None):
        self.key, self.stops = key, stops
        self.http = httpx.AsyncClient(timeout=6, transport=transport)
        self.city, self.nodes, self.cache, self.day, self.used = None, {}, {}, None, 0

    async def get(self, path, **q):
        today = time.strftime("%Y%m%d")
        if self.day != today:
            self.day, self.used = today, 0
        if self.used >= LIMIT_PER_DAY:
            raise Upstream("daily limit")
        self.used += 1
        try:
            r = await self.http.get(f"{API}/{path}", params=dict(q, serviceKey=self.key, _type="json", numOfRows=100, pageNo=1))
            body = r.json()["response"]
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as e:
            raise Upstream(type(e).__name__) from None  # 주소에 키가 들어 있으므로 원래 오류를 남기지 않는다
        if str(body.get("header", {}).get("resultCode")) not in ("00", "0"):
            raise Upstream("upstream refused")
        items = (body.get("body") or {}).get("items") or {}
        item = items.get("item", []) if isinstance(items, dict) else []
        return item if isinstance(item, list) else [item]

    async def node(self, stop):
        """우리 정류소 번호 → TAGO 정류소 ID. 좌표로 찾은 공식 목록에서 번호가 같거나, 이름이 같고 30m 안인 것만 쓴다."""
        if stop not in self.nodes:
            name, lat, lon = self.stops[stop]
            found = None
            for x in await self.get("BusSttnInfoInqireService/getCrdntPrxmtSttnList", gpsLati=lat, gpsLong=lon):
                far = math.hypot((float(x["gpslati"]) - lat) * 111000, (float(x["gpslong"]) - lon) * 90000)
                if str(x["nodeid"]).endswith(stop) or (x["nodenm"].replace(" ", "") == name.replace(" ", "") and far < 30):
                    found = (str(x["nodeid"]), str(x.get("citycode", "")))
                    break
            self.nodes[stop] = found
        return self.nodes[stop]

    async def arrivals(self, stop):
        hit = self.cache.get(stop)
        if hit and time.time() - hit[0] < CACHE_S:
            return hit[1]
        node = await self.node(stop)
        if not node:
            return []
        at = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        rows = [dict(route=str(x["routeno"]), minutes=round(int(x["arrtime"]) / 60), stopsLeft=int(x["arrprevstationcnt"]),
                     lowFloor={"저상버스": True, "일반차량": False}.get(x.get("vehicletp")), at=at)
                for x in await self.get("ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList", cityCode=node[1], nodeId=node[0])]
        rows.sort(key=lambda r: r["minutes"])
        if len(self.cache) > 5000:
            self.cache.clear()
        self.cache[stop] = (time.time(), rows)
        return rows


def create(key=None, stops=None, transport=None):
    stops = stops or {s[0]: (s[1], s[2], s[3]) for s in json.loads((ROOT / "web/public/data/transit.json").read_text(encoding="utf-8"))["stops"]}
    tago = Tago(key, stops, transport) if key else None

    @asynccontextmanager
    async def life(_):
        yield
        if tago:
            await tago.http.aclose()

    app = FastAPI(title="병원동행 실시간 도착", docs_url=None, redoc_url=None, openapi_url=None, lifespan=life)
    app.add_middleware(CORSMiddleware, allow_origins=[o for o in os.getenv("ALLOW_ORIGIN", "http://localhost:5179").split(",") if o], allow_methods=["GET"])

    @app.get("/health")
    async def health():
        return dict(ok=True, realtime=bool(tago))

    @app.get("/arrivals/{stop}")
    async def arrivals(stop: str = Path(pattern=r"^\d{6,12}$")):
        if not tago:
            raise HTTPException(503, "실시간 조회 미연결")
        if stop not in stops:
            raise HTTPException(404, "모르는 정류소")
        try:
            return await tago.arrivals(stop)
        except Upstream:
            raise HTTPException(502, "실시간 자료를 받지 못했습니다") from None

    return app


app = create(os.getenv("DATA_GO_KR_KEY"))
