# 출처와 이용 조건

이 저장소에는 이용 조건이 서로 다른 자료가 함께 들어 있습니다. 다시 배포할 때는 아래 표시를 함께 옮겨 주세요.

| 들어 있는 것 | 원자료 | 조건 |
|---|---|---|
| `web/public/data/hospitals.json` | 건강보험심사평가원 전국 병의원 및 약국 현황(공공데이터포털) | 공공저작물 출처표시(제1유형) — 출처: 건강보험심사평가원 |
| `web/public/data/transit.json` | 대구광역시·대구교통공사·국가철도공단·국토교통부 공개 파일. 파일별 주소·기준일은 `data/sources.json` | 파일별 표기(대부분 이용허락범위 제한 없음) |
| `web/public/data/walk.bin` (보행망) | © OpenStreetMap 기여자 | **ODbL 1.0** — OSM에서 뽑아 만든 데이터베이스이므로 이 파일도 ODbL로 제공합니다. 만드는 코드는 `pipeline/osm_extract.py`, `pipeline/walk.py` |
| 같은 파일의 고도 값 | Copernicus WorldDEM-30(변형하여 사용) | 아래 고지 |
| 지도 그림(저장소에 없음, 볼 때만 받음) | OpenStreetMap 표준 타일 | [타일 이용 정책](https://operations.osmfoundation.org/policies/tiles/) — 이용자가 많아지면 별도 타일 서비스가 필요합니다 |
| `web/public/models/` 음성인식 | [openai/whisper-base](https://huggingface.co/openai/whisper-base)를 미세조정 | 원모델 Apache-2.0 |
| 학습용 합성 음성(저장소에 없음), `web/e2e/audio` | Supertonic-2 (Supertone Inc.) | 모델 OpenRAIL-M |
| 학습·평가용 실제 음성(저장소에 없음) | Mozilla Common Voice ko (CC0), Zeroth-Korean (CC BY 4.0), Google FLEURS ko (CC BY 4.0) | 왼쪽 표기 |

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
>
> The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.

이 앱은 위 기관들이 만들거나 보증한 것이 아닙니다.

비교 실험에만 쓰고 배포하지 않은 모델: `seastar105/whisper-*-komixv2`(이용 조건 표기 없음), `SungBeom/whisper-small-ko`, `syp1229/whisper-small-ko-elder70`(Apache-2.0 표기).

## 원본에서 바로잡은 값

공공데이터를 그대로 쓰지 않은 곳은 다음 두 가지다. 규칙은 `pipeline/subway.py`에 있고, 근거가 없는 불일치가 나오면 자료 구축이 멈춘다.

| 자료 | 원본 | 바로잡은 값 | 근거 |
|---|---|---|---|
| 도시철도 역주소(15119035) | 중앙로역 역번호 140(방촌역과 같음) | 131 | 1호선 시각표의 모든 열차가 반월당(130)과 대구역(132) 사이에 중앙로에 선다. 131번은 비어 있다. |
| 1호선 상행 시각표(15065526) 평일 | 도착과 출발 이름표가 서로 바뀜 | 두 이름표를 맞바꿈 | 모든 칸에서 출발이 도착보다 빠르고, 같은 시각이 토요일 표에는 바르게 적혀 있다. |
