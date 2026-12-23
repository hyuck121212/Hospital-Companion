"""HIRA 전국 병의원 현황에서 대구 의료기관을 뽑는다. 없는 값은 None(미확인)으로 둔다."""
import csv
import io
import pathlib
import re
import zipfile
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parents[1]
ZIP = ROOT / "data/raw/portal/15051059/15051059.zip"
DAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"]
# 어르신이 흔히 부르는 이름. 두 곳을 뜻할 수 있는 이름(동산병원)은 양쪽에 넣어 되묻게 한다.
ALIASES = {
    "경북대학교병원": ["경북대병원", "경대병원", "경북대 본원", "삼덕동 경대병원", "경대"],
    "칠곡경북대학교병원": ["칠곡경북대병원", "칠곡경대병원", "칠곡 경대병원"],
    "계명대학교동산병원": ["계명대 동산병원", "성서 동산병원", "계대 동산병원", "성서 계대병원", "새 동산병원", "동산병원"],
    "계명대학교대구동산병원": ["대구동산병원", "대구 동산병원", "서문시장 동산병원", "옛날 동산병원", "동산병원"],
    "영남대학교병원": ["영남대병원", "영대병원"],
    "대구가톨릭대학교병원": ["대구가톨릭대병원", "대가대병원", "가톨릭대병원", "가톨릭병원"],
    "대구가톨릭대학교 칠곡가톨릭병원": ["칠곡가톨릭병원", "칠곡 가톨릭병원"],
    "대구파티마병원": ["파티마병원", "파티마"],
    "한국보훈복지의료공단 대구보훈병원": ["대구보훈병원", "보훈병원"],
    "(재)미리내천주성삼성직수도회천주성삼병원": ["천주성삼병원", "성삼병원"],
    "의료법인구의료재단 구병원": ["구병원"],
    "나사렛종합병원": ["나사렛병원"],
    "더블유병원": ["W병원", "더블유 병원"],
}


def _rows(z, key):
    for info in z.infolist():
        name = info.filename
        try:
            name = name.encode("cp437").decode("cp949")
        except (UnicodeDecodeError, UnicodeEncodeError):
            pass
        if key in name:
            b = z.read(info)
            try:
                t = b.decode("utf-8-sig")
            except UnicodeDecodeError:
                t = b.decode("cp949", "replace")
            return csv.DictReader(io.StringIO(t, newline=""))
    raise KeyError(key)


def hhmm(v):
    v = (v or "").strip()
    if not re.fullmatch(r"\d{3,4}", v):
        return None
    h, m = int(v[:-2]), int(v[-2:])
    return f"{h:02d}:{m:02d}" if 0 < h <= 24 and m < 60 else None


def display_name(name):
    n = re.sub(r"^(\(.*?\)|의료법인\S*재단\s+|학교법인\S*\s+|한국보훈복지의료공단\s+)", "", name).strip()
    n = re.sub(r"^미리내천주성삼성직수도회", "", n)
    return n or name


def load(sido="대구"):
    z = zipfile.ZipFile(ZIP)
    out = {}
    for r in _rows(z, "1.병원정보"):
        if r["시도코드명"] != sido:
            continue
        try:
            lon, lat = float(r["좌표(X)"]), float(r["좌표(Y)"])
        except ValueError:
            lon = lat = None
        name = r["요양기관명"].strip()
        out[r["암호화요양기호"]] = dict(
            id=r["암호화요양기호"], name=name, display=display_name(name), type=r["종별코드명"],
            district=r["시군구코드명"].removeprefix(sido), dong=r["읍면동"], address=r["주소"].strip(" ,"),
            tel=r["전화번호"].strip() or None, homepage=r["병원홈페이지"].strip() or None, lat=lat, lon=lon,
            opened=r["개설일자"] or None, doctors=int(r["총의사수"] or 0), departments=[], hours=None,
            aliases=ALIASES.get(name, []), transport=[])
    for r in _rows(z, "진료과목정보"):
        if r["암호화요양기호"] in out:
            out[r["암호화요양기호"]]["departments"].append(r["진료과목코드명"].strip())
    for r in _rows(z, "세부정보"):
        h = out.get(r["암호화요양기호"])
        if not h:
            continue
        week = {}
        for i, d in enumerate(DAYS):
            a, b = hhmm(r[f"진료시작시간_{d}"]), hhmm(r[f"진료종료시간_{d}"])
            if a and b and a < b:
                week[str(i)] = [a, b]
        text = {k: r[c].strip() or None for k, c in dict(
            lunch="점심시간_평일", reception="접수시간_평일", reception_sat="접수시간_토요일", sunday="휴진안내_일요일",
            holiday="휴진안내_공휴일", place="위치_공공건물(장소)명").items()}
        if week or any(text.values()):
            h["hours"] = dict(week=week, **text)
    for r in _rows(z, "교통정보"):
        h = out.get(r["암호화요양기호"])
        if h:
            h["transport"].append(dict(mode=r["교통편명"], line=r["노선번호"], stop=r["하차지점"], note=" ".join(
                x for x in (r["방향"], r["거리"], r["비고"]) if x)))
    return list(out.values())
