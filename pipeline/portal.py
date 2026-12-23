"""공공데이터포털 파일데이터 수집기 (로그인 불필요한 공개 파일 전용).

포털의 다운로드 제한(CAPTCHA 요구)이 감지되면 우회하지 않고 중단한다.
사용: python -m pipeline.portal 15149872 15041380 ...
"""
import concurrent.futures as cf
import hashlib
import http.cookiejar
import json
import pathlib
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw" / "portal"
BASE = "https://www.data.go.kr"
UA = "Mozilla/5.0 (compatible; open-data-collector/1.0)"


class PortalLimit(RuntimeError):
    """포털이 CAPTCHA를 요구함: 사람이 직접 내려받아야 한다."""


def _opener():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = [("User-Agent", UA)]
    return op


def metadata(op, pk, timeout=25):
    url = f"{BASE}/data/{pk}/fileData.do"
    page = op.open(url, timeout=timeout).read().decode("utf-8", "replace")
    m = re.search(r'\{"@context":"https?://schema\.org".*?\}\s*(?=</script>|\n)', page, re.S)
    ld = json.loads(m.group(0)) if m else {}
    down = re.search(r"fn_fileDataDown\('(\d+)',\s*'([^']+)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\)", page)
    return url, ld, down


def fetch(pk, timeout=100):
    op = _opener()
    url, ld, down = metadata(op, pk)
    if not down:
        raise RuntimeError(f"{pk}: 공개 다운로드 단추를 찾지 못함")
    _, detail, atch, sn, _hist = down.groups()

    def post(path, form):
        req = urllib.request.Request(BASE + path, urllib.parse.urlencode(form).encode(),
                                     {"Referer": url, "X-Requested-With": "XMLHttpRequest"})
        return json.loads(op.open(req, timeout=25).read().decode("utf-8"))

    info = post("/tcs/dss/selectFileDataDownload.do",
                dict(publicDataDetailPk=detail, publicDataPk=pk, atchFileId=atch, fileDetailSn=sn,
                     publicDataTyCode="PR0051"))
    if info.get("status") is not True:
        raise RuntimeError(f"{pk}: {info.get('error') or '다운로드 정보 조회 실패'}")
    ids = dict(atchFileId=info["atchFileId"], fileDetailSn=info["fileDetailSn"])
    if post("/cmm/cmm/check-limit.json", ids).get("needCaptcha"):
        raise PortalLimit(f"{pk}: 포털이 CAPTCHA를 요구함. {url} 에서 직접 내려받으세요.")
    name = info["dataSetFileDetailInfo"].get("dataNm") or ld.get("alternateName") or pk
    q = urllib.parse.urlencode({**ids, "dataNm": name})
    res = op.open(urllib.request.Request(f"{BASE}/cmm/cmm/fileDownload.do?{q}", headers={"Referer": url}),
                  timeout=timeout)
    body = res.read()
    if body[:200].lstrip().lower().startswith((b"<!doctype", b"<html")):
        raise RuntimeError(f"{pk}: 파일 대신 HTML 응답")
    ext = "zip" if body[:4] == b"PK\x03\x04" else "csv"
    if ext == "zip" and b"xl/workbook.xml" in body:
        ext = "xlsx"
    out = RAW / pk
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{pk}.{ext}"
    tmp = path.with_suffix(".part")
    tmp.write_bytes(body)
    tmp.replace(path)
    lic = ld.get("license")
    meta = dict(id=pk, name=ld.get("alternateName") or name, provider=(ld.get("creator") or {}).get("name"),
                url=url, license=lic.get("name") if isinstance(lic, dict) else lic,
                portal_modified=ld.get("dateModified"), collected_at=datetime.now(timezone.utc).isoformat(),
                file=str(path.relative_to(ROOT)).replace("\\", "/"), bytes=len(body),
                sha256=hashlib.sha256(body).hexdigest())
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return meta


def main(pks):
    sys.stdout.reconfigure(encoding="utf-8")
    failed = 0
    with cf.ThreadPoolExecutor(3) as ex:
        jobs = {ex.submit(fetch, pk): pk for pk in pks}
        for job in cf.as_completed(jobs):
            try:
                m = job.result()
                print("OK  ", m["id"], m["name"], m["bytes"], m["license"], flush=True)
            except Exception as e:  # 한 건의 실패가 나머지를 막지 않게 한다
                failed += 1
                print("FAIL", jobs[job], type(e).__name__, e, flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
