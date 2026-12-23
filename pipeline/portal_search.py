"""공공데이터포털 목록 검색(데이터셋 탐색용). 사용: python -m pipeline.portal_search 검색어 ..."""
import concurrent.futures as cf
import html
import re
import sys
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (compatible; open-data-collector/1.0)"


def search(keyword, kind="FILE", n=20):
    q = urllib.parse.urlencode(dict(keyword=keyword, dType=kind, perPage=n, currentPage=1))
    req = urllib.request.Request(f"https://www.data.go.kr/tcs/dss/selectDataSetList.do?{q}", headers={"User-Agent": UA})
    page = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    out = []
    for m in re.finditer(r'<a href="(/data/(\d+)/(\w+)\.do)[^"]*"[^>]*>(.*?)</a>', page, re.S):
        title = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", m.group(4)))).strip()
        if title and (m.group(2), title) not in out:
            out.append((m.group(2), title))
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    seen = set()
    with cf.ThreadPoolExecutor(3) as ex:
        for kw, res in zip(sys.argv[1:], ex.map(search, sys.argv[1:])):
            print(f"## {kw} ({len(res)})")
            for pk, title in res:
                if pk not in seen:
                    seen.add(pk)
                    print("  ", pk, title[:110])
