# Hospital Companion | 병원동행 (가칭)

어르신이 음성으로 병원 이름을 말하면 현재 위치에서 대중교통을 이용해 목적지까지 찾아가고, 예약과 귀가를 돕는 서비스. 대구 우선, 전국 확장 가능한 구조.

이 패키지는 신규 기획·개발 지침과 검증된 작은 그래프 알고리즘 출발 코드다. 완성 앱, 실제 데이터 다운로드, 모델 학습, 실시간 API 연동 및 배포는 아직 수행하지 않았다.

1. ZIP을 풀고 바탕화면 Hospital-Companion 폴더를 Claude Code 로컬 새 세션으로 선택.
2. CLAUDE_PROMPT.md 내용을 붙여넣고 개발 시작.
3. PROJECT_SPEC.md, DATA_SOURCES.md, ROUTING_AND_AI.md, SAFETY_PRIVACY.md, PUBLIC_RELEASE.md, ACCEPTANCE_CHECKLIST.md 순으로 참조.
4. 결과 보고서와 실제 성능을 검토하고 공개 승인 후 배포.

기초 코드: starter/route_baseline.py (시간이 반영된 가상 이벤트 그래프의 비용 기반 Dijkstra; 실제 교통 경로 엔진 아님). Python 표준 라이브러리 테스트: python -m unittest discover -s tests -v.

최신 우선 적용: ACCESSIBLE_ROUTING_AND_UI.md의 최소 도보·계단 회피 기본값과 고령층 UI를 먼저 반영한다. starter/accessibility_routing.py는 추가 가상 이벤트 그래프 예제이며 운영 경로 검증을 대신하지 않는다.
