"""음성 명령 말뭉치. 문형(template)과 병원명을 모두 학습/평가로 나눠 누출을 막는다.

경상도 말씨는 손으로 쓴 예시이며 실제 어르신 발화를 수집한 것이 아니다.
"""
import json
import pathlib
import random
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]

# 각 의도: (학습 문형, 평가 문형). {h}=병원명, {b}=버스 번호, {d}=진료과
T = {
    "go_hospital": (
        ["{h} 가고 싶어", "{h} 가자", "{h} 가는 길 알려줘", "{h} 어떻게 가", "{h} 가야 돼", "{h}까지 가고 싶어요", "{h}에 데려다줘", "{h} 가는 버스 알려줘",
         "나 {h} 갈래", "{h} 찾아줘", "{h} 좀 가려고 하는데", "{h} 갈라 카는데", "{h} 우예 가노", "{h} 우째 가면 되노", "오늘 {h} 가는 날이야", "{h} 길 좀 가르쳐 주이소", "{h}"],
        ["{h}에 가려고 해요", "{h} 가는 방법 좀 알려 주세요", "내가 {h}에 가야 하는데", "{h} 갈라면 우예 가야 되노", "{h} 가는 길 찾아줘", "{h}로 가 주세요", "저기 {h} 좀 가고 싶은데"]),
    "call_hospital": (
        ["{h} 전화해 줘", "{h}에 전화 걸어줘", "{h} 전화번호 알려줘", "{h} 전화 좀 해 봐", "{h}에 전화하고 싶어", "{h} 전화 연결해 줘", "{h}에 전화 좀 걸어 주이소", "{h} 번호가 뭐야"],
        ["{h}에 전화 좀 해 주세요", "{h} 전화번호가 몇 번이에요", "{h}로 전화 걸어 주세요", "{h}에 전화 넣어 도"]),
    "book_hospital": (
        ["{h} 예약하고 싶어", "{h} 예약해 줘", "{h} 진료 예약하려고", "{h} 예약 좀 도와줘", "{h} 예약 어떻게 해", "예약 잡아줘", "예약 메모해 줘", "진료 날짜 적어줘"],
        ["{h} 예약 좀 하려고 하는데", "{h} 진료 예약 도와주세요", "예약 날짜를 적어 두고 싶어요"]),
    "hospital_hours": (
        ["{h} 몇 시까지 해", "{h} 오늘 문 열었어", "{h} 진료 시간 알려줘", "{h} 토요일에도 해", "{h} 언제 문 닫아", "{h} 점심시간이 언제야", "{h} 지금 하나"],
        ["{h} 몇 시에 시작해요", "{h} 일요일에 진료해요", "{h} 진료 시간이 어떻게 돼요"]),
    "find_department": (
        ["근처 {d} 찾아줘", "{d} 어디 있어", "가까운 {d} 알려줘", "{d} 가고 싶어", "이 근처에 {d} 있나", "{d} 병원 찾아줘", "여기 {d} 어데 있노"],
        ["제일 가까운 {d}가 어디예요", "{d} 진료하는 병원 알려 주세요", "집 근처 {d} 좀 찾아 주세요"]),
    "go_home": (
        ["집에 가고 싶어", "집으로 가자", "집에 갈래", "집에 가는 길 알려줘", "이제 집에 가야지", "우리 집 가자", "집에 데려다줘", "집에 갈란다", "집에 우예 가노", "귀가할래"],
        ["집에 가는 버스 알려 주세요", "이제 집으로 가고 싶어요", "집에 돌아갈래", "집에 가려면 어떻게 해"]),
    "bus_when": (
        ["버스 언제 와", "{b}번 버스 언제 와", "{b}번 언제 오노", "버스 몇 분 남았어", "{b}번 몇 분 뒤에 와", "다음 버스 언제야", "지하철 언제 와", "버스 와 안 오노", "차 언제 와"],
        ["{b}번 버스가 언제 와요", "버스가 몇 분 있으면 와요", "다음 차는 언제 와요", "버스 언제 오는교"]),
    "where_alight": (
        ["어디서 내려", "어디서 내려야 돼", "몇 정거장 남았어", "언제 내려", "내릴 데가 어디야", "몇 정류장 더 가야 돼", "어데서 내리노", "다음에 내려", "아직 멀었어"],
        ["어디에서 내리면 돼요", "내리는 곳이 어디예요", "몇 정거장 더 가야 해요", "여기서 내리면 되나"]),
    "repeat": (
        ["다시 말해 줘", "다시 한번 말해 줘", "뭐라고", "뭐라 캤노", "못 들었어", "한 번 더", "다시 읽어줘", "잘 안 들려", "다시 알려줘", "뭐라꼬"],
        ["한 번만 더 말해 주세요", "못 들었는데 다시 해 줘", "방금 뭐라고 했어요", "다시 들려줘"]),
    "slower": (
        ["천천히 말해 줘", "너무 빨라", "좀 천천히", "느리게 말해", "말이 빨라", "천천히 좀 해라"],
        ["조금만 천천히 말해 주세요", "말이 너무 빨라요", "더 느리게 읽어 줘"]),
    "stop_speech": (
        ["그만", "그만 말해", "조용히 해", "멈춰", "소리 꺼", "말하지 마", "이제 됐다"],
        ["그만 읽어 주세요", "소리 좀 꺼 줘", "안내 멈춰 줘"]),
    "boarded": (
        ["탔어", "버스 탔어", "지금 탔어요", "지하철 탔어", "탔다", "차 탔다", "올라탔어"],
        ["방금 버스 탔어요", "네 탔습니다", "이제 탔다"]),
    "arrived": (
        ["내렸어", "도착했어", "다 왔어", "내렸다", "버스에서 내렸어요", "도착했다", "정류장에 왔어", "여기 왔다"],
        ["지금 내렸어요", "정류장에 도착했어요", "이제 다 왔어요"]),
    "lost": (
        ["길을 잃었어", "여기가 어디야", "길을 모르겠어", "잘못 온 거 같아", "여기 어데고", "길을 잃어버렸어요", "반대로 온 거 같아", "버스를 잘못 탔어", "모르는 데 왔어"],
        ["길을 잃은 것 같아요", "여기가 어딘지 모르겠어요", "버스 잘못 탄 거 같아요", "내가 어디 있는지 모르겠다"]),
    "emergency": (
        ["살려줘", "도와주세요 쓰러졌어요", "구급차 불러줘", "일일구 불러줘", "숨이 안 쉬어져", "가슴이 너무 아파", "넘어져서 못 일어나겠어", "119 불러줘", "응급실 가야 돼", "사람이 쓰러졌어"],
        ["구급차 좀 불러 주세요", "숨쉬기가 힘들어요", "119에 전화해 주세요", "넘어져서 꼼짝을 못하겠어"]),
    "help": (
        ["도와줘", "어떻게 쓰는 거야", "뭘 할 수 있어", "사용법 알려줘", "도움말", "모르겠어", "이거 우예 하노"],
        ["어떻게 하는 건지 알려 주세요", "사용 방법이 궁금해요", "이거 어떻게 쓰는 거예요"]),
    "favorites": (
        ["자주 가는 병원", "자주 가는 병원 보여줘", "맨날 가던 데 가자", "저장한 병원", "늘 가던 병원 가고 싶어", "즐겨찾기"],
        ["자주 가는 병원 알려 주세요", "늘 다니던 병원 보여 줘", "저장해 둔 병원 보여줘"]),
    "yes": (["네", "응", "맞아", "그래", "맞아요", "어 그거", "좋아", "예", "오야", "맞다"], ["네 맞아요", "응 맞아", "그래 그거야"]),
    "no": (["아니", "아니야", "아니요", "그거 말고", "틀렸어", "아이다", "다른 거", "아닌데"], ["아니요 그거 아니에요", "아니 다른 병원", "그게 아니고"]),
}
BUSES = ["급행1", "급행2", "급행5", "급행7", "623", "724", "724-1", "527", "306", "349", "401", "425", "509", "518", "564", "609", "649", "650", "655", "706", "726", "730", "805", "814", "836", "937",
         "순환2", "순환3", "수성4", "북구2", "동구7", "칠곡3", "달서4", "성서2"]
DEPTS = ["내과", "정형외과", "안과", "이비인후과", "치과", "한의원", "피부과", "신경과", "비뇨의학과", "재활의학과", "외과", "산부인과", "가정의학과", "정신건강의학과", "통증의학과"]


def ro(word):
    """'병원으로' '의료원으로' '한마음내과로' — 받침이 있으면(ㄹ 제외) '으로'"""
    c = (ord(word[-1]) - 0xAC00) % 28 if "가" <= word[-1] <= "힣" else 0
    return "으로" if c not in (0, 8) else "로"


def spoken(name):
    n = re.sub(r"\(.*?\)|^의료법인\S*\s", "", name).strip()
    return re.sub(r"\s+", " ", n)


def hospital_split(seed=7):
    """큰 병원은 이름 변형을 나누고, 의원은 기관 단위로 나눈다. 반환: {split: [(발화, 병원 id)]}"""
    H = json.loads((ROOT / "web/public/data/hospitals.json").read_text(encoding="utf-8"))["hospitals"]
    rnd = random.Random(seed)
    count = {}
    for h in H:
        count[h["d"]] = count.get(h["d"], 0) + 1
    big = [h for h in H if h["t"] in ("상급종합", "종합병원")]
    small = [h for h in H if h["t"] in ("병원", "의원", "치과의원", "한의원", "요양병원", "한방병원", "치과병원", "보건소")
             and count[h["d"]] == 1 and re.fullmatch(r"[가-힣 ]{4,14}", h["d"])]
    rnd.shuffle(small)
    out = {"train": [], "val": [], "test": [], "extra": []}
    for h in big:
        names = list(dict.fromkeys([spoken(h["d"])] + h["l"]))
        for i, n in enumerate(names):
            out["test" if i % 3 == 1 else "train"].append((n, h["id"]))
    for k, a, b in (("train", 0, 260), ("val", 260, 320), ("test", 320, 440), ("extra", 440, None)):  # extra: 학습 화자로 읽힐 더 많은 이름
        out[k] += [(spoken(h["d"]), h["id"]) for h in small[a:b]]
    return out


def corpus(split, n_per_template, seed=11):
    rnd = random.Random(seed + {"train": 0, "val": 1, "test": 2}[split])
    names = hospital_split()[split]
    out = []
    for intent, (tr, te) in T.items():
        temps = tr if split == "train" else te if split == "test" else tr[::3]
        for t in temps:
            fill = "{" in t
            for _ in range(n_per_template if fill else 1):
                h, hid = rnd.choice(names)
                b, d = rnd.choice(BUSES), rnd.choice(DEPTS)
                s = t.replace("{h}로", h + ro(h)).replace("{h}", h).replace("{b}", b).replace("{d}", d)
                out.append(dict(text=s, intent=intent, hospital=hid if "{h}" in t else None, hospital_text=h if "{h}" in t else None,
                                bus=b if "{b}" in t else None, department=d if "{d}" in t else None))
    seen, uniq = set(), []
    for r in out:
        if r["text"] not in seen:
            seen.add(r["text"]); uniq.append(r)
    return uniq


def extra_corpus(n, seed=29):
    """학습 문형 × 평가·검증에 없는 병원 이름. 이름마다 한 문장씩이라 이름을 외우지 않고 소리대로 적게 한다."""
    rnd = random.Random(seed)
    H = hospital_split()
    held = {x[0].replace(" ", "") for k in ("val", "test") for x in H[k]}
    names = [x for x in H["extra"] if x[0].replace(" ", "") not in held]
    temps = [(i, t) for i, (tr, _) in T.items() for t in tr if "{h}" in t]
    out = []
    for h, hid in names[:n]:
        i, t = rnd.choice(temps); b, d = rnd.choice(BUSES), rnd.choice(DEPTS)
        out.append(dict(text=t.replace("{h}로", h + ro(h)).replace("{h}", h).replace("{b}", b).replace("{d}", d), intent=i, hospital=hid, hospital_text=h,
                        bus=b if "{b}" in t else None, department=d if "{d}" in t else None))
    return out
