"""화면 여러 장을 한 장으로 이어 붙여 눈으로 훑기: python scripts/sheet.py 출력.png 입력.png ..."""
import sys
from PIL import Image
ims = [Image.open(f).convert("RGB") for f in sys.argv[2:]]
h = min(1500, max(i.height for i in ims)); o = Image.new("RGB", (sum(i.width + 10 for i in ims), h), "#999"); x = 0
for i in ims:
    o.paste(i.crop((0, 0, i.width, min(h, i.height))), (x, 0)); x += i.width + 10
o.save(sys.argv[1])
