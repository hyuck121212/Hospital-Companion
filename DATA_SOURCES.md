# 공식 데이터 조사 및 취득 계획 (2026-12-23 확인 후보)

현재 URL과 메타데이터를 확인한 계획이다. 실제 파일 및 API 키는 아직 확보되지 않았다. 개발 중 최신 기준일, 이용조건, API 스키마, 요청 제한, 좌표계, 인증 및 제공 범위를 재검증한다.

| 자료 | 공식 URL | 용도 |
|---|---|---|
| 건강보험심사평가원 전국 병의원 및 약국 현황 | https://www.data.go.kr/data/15051059/fileData.do | 병원 DB 스냅샷, 이름/주소/전화 등 실제 컬럼 확인 |
| HIRA 병원정보서비스 | https://www.data.go.kr/data/15001698/openapi.do | 기관 목록, 좌표·기본 정보 후보 |
| HIRA 의료기관별상세정보 | https://www.data.go.kr/data/15001699/openapi.do | 진료과목, 교통, 시설 등 |
| 국립중앙의료원 전국 병·의원 찾기 | https://www.data.go.kr/data/15000736/openapi.do | 진료요일/시간/기관 검색, 최신 여부·공휴일 확인 |
| 대구버스정보시스템 | https://www.data.go.kr/data/15139134/openapi.do | 정류장·노선·노선 순서·실시간 도착/차량 위치(실제 지원 오퍼레이션 확인) |
| 대구교통공사 열차시각표 | https://www.data.go.kr/data/15133855/openapi.do | 1~3호선 역별·요일별 운행 시간 |
| 전국버스정류소표준데이터 | https://www.data.go.kr/data/15096280/standard.do | 정류소 번호/위치 |
| TAGO 버스도착정보 | https://www.data.go.kr/data/15098530/openapi.do | 확대 지역의 도착 예정, 지원 도시 검증 |
| 대구교통공사 엘리베이터 | https://www.data.go.kr/data/15041380/fileData.do | 역/출입구/시설 자료, 실시간 가동은 별도 |
| OSM | https://www.openstreetmap.org/copyright | 보행로와 공간 연결; ODbL 및 타일 정책 |
| 카카오맵 REST 대중교통 | https://developers.kakao.com/docs/ko/kakaomap/rest-api | 실제 경로 비교/대체 옵션; 접근/쿼터/운영 요금 검증 |
| ODsay 대중교통 | https://lab.odsay.com/guide/sustainReference | 실제 경로 비교/대체 옵션; 키/비용/약관 확인 |
| AI Hub 자유대화 음성(노인남여) | https://aihub.or.kr/aihubdata/data/view.do?dataSetSn=107 | 고령층 한국어 음성, 권리·신청 조건 및 실제 학습 범위 확인 |
| Whisper | https://github.com/openai/whisper | 오픈소스 다국어 음성인식, 모델/코드 라이선스 확인 |
| OpenTripPlanner | https://www.opentripplanner.org/ | GTFS+OSM 기반 후보(국내 실제 GTFS 확보 여부에 따라) |

추가: 포털에서 대구 버스 노선·정류소 순서·운행시간·배차간격·저상버스·교통약자 접근성·공식 지하철 역/출입구·교통 운행 변경 정보 검색. GTFS/GTFS-RT는 실제 제공 여부를 확인하고 존재한다고 가정하지 않는다. 정류장 좌표만으로 시간표나 경로를 만들지 않는다. 승인 없이 지도·병원 홈페이지 스크래핑/로그인/자동 예약하지 않는다.

## DB 및 수집
- 병원: stable ID, HIRA 암호화 식별자(원본 그대로), 명칭/별칭, 종류, 진료과/주소/좌표/대표전화, 공식 URL, 진료시간/공휴일, 출처, 관측일/확인일. 운영시간/예약 가능성은 실제 근거 없으면 unknown. 병원명 비슷한 지점 구분. 개설/폐업 및 전화 충돌 확인. 전화는 사용자 확인 후 연결.
- 교통: 기관/지역/정류소 ID/번호/방향/좌표, route/route pattern/sequence, trip/service calendar, stop_times/frequency, 도보 연결, 환승, accessibility 상태, live arrival.timestamp 및 source, 만료. 정류장명·노선번호만으로 조인 금지. 역/정류장 중복 및 이동 방향 검증.
- 원본 보관 local-private(data/raw)·버전 관리; API로 수집 시 페이지 처리, 캐시+백오프, 제한 준수, 오류 payload 검증, 값/좌표 누락 및 단위, 중복 제거, 안전한 스키마, 데이터 갱신 시 atomic replace 및 rollback. sources.json에 기관/URL/제공범위/권리/조회·관측일/해시/재배포 조건/실제 개수 기록.
- 실시간은 제공 시각·수신 시각·TTL 표시. 오래된 정보는 예상/이전 정보/조회 불가로 다르게 표시. 정상 운행 종료·API 실패·미래 도착정보 없음 구분. 공식 데이터라 해도 현장 변화/누락 가능.
- 사용자 GPS/음성/예약 메모는 학습 데이터와 분리. 동의 없는 수집·재배포·개인정보 저장 금지. 데이터 접근이 안 되면 공개 스냅샷 및 가상 테스트를 명확히 표기, 실제 길 안내에 가상 데이터 사용 금지.

## 추가 접근성 데이터
ACCESSIBLE_ROUTING_AND_UI.md 4절의 대구교통공사 역사별 장애인 편의시설 현황(15149872), 국가철도공단 대구교통공사 및 3호선 엘리베이터(15041380, 15041383)를 수집·대조. 역의 설치 현황과 현재 운행 상태, 실질적인 출입구→승강장 연결 검증을 분리할 것.
