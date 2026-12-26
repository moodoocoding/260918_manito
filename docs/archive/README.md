# 이전 개발 자료

[현재 개발 현황](../../README.md#개발-현황) · [최근 작업일지](../work-log.md) · [현재 화면 기준](../world-design-system.md) · [최근 검토 기록](../design-reviews/)

이전 화면의 결정 근거와 당시 검증 결과를 보존한다. 9월 문서의 마니또 단독 구조나 10월 중간 시안에 적힌 ‘현재’와 ‘미구현’은 각각 작성일 기준이다.

| 월 | 문서와 화면 자료 | 작업일지 |
|---|---|---|
| 2026년 9월 | [마니또 검토 39건](2026-09/design-reviews/) · [화면 12장](2026-09/design-reviews/assets/) · [초기 설계](2026-09/ui-concept.md)와 [시안 1장](2026-09/design/ui-concept-v1.png) | [60건](2026-09/work-log.md) |
| 2026년 10월 | [교체된 시안·임시 연결 점검 14건](2026-10/design-reviews/) · [화면 18장](2026-10/design-reviews/assets/) | [55건](2026-10/work-log.md) |

## 이전 경로로 찾기

기존 `docs/` 뒤에 `archive/연도-월/`을 넣으면 같은 파일명으로 찾을 수 있다. 작업일지의 월별 기록은 위 표에서 연다. 당시에만 존재했던 로컬 서버 주소와 임시 파일명은 당시 검증 환경을 설명하기 위해 남겼다.

| 찾는 근거 | 이전 기록 | 현재 참고할 문서 |
|---|---|---|
| 카드 발급과 출력 | [카드·시즌](2026-09/design-reviews/2026-09-27-cards-and-seasons.md) · [QR](2026-09/design-reviews/2026-09-28-entry-card-qr.md) | [함수 계약](../functions-api.md) |
| 학생의 배정 이름 비공개 | [비공개 검토](2026-09/design-reviews/2026-09-28-student-friend-secrecy.md) | [이름 가림](../design-reviews/2026-10-30-student-name-redaction.md) |
| 학생의 마을 입장 | [초기 교실](2026-10/design-reviews/2026-10-30-class-space-main.md) · [로그인과 지도](2026-10/design-reviews/2026-10-30-pixel-world-login-and-map.md) | [학급 구조](../class-platform-architecture.md) |
| 선생님 방 | [첫 설계](2026-10/design-reviews/2026-10-30-teacher-room-service-hub.md) | [운영 범위 조정](../design-reviews/2026-10-30-teacher-workspace-scope-correction.md) |
| 오늘 할 일 | [초기 연결](2026-10/design-reviews/2026-10-30-classroom-today-link.md) · [첫 화면](2026-10/design-reviews/2026-10-30-today-tasks-page.md) | [자동 연결 검증](../design-reviews/2026-10-30-today-tasks-live-verification.md) |

## Git에 포함되지 않았던 화면 자료

[10월 작업일지](2026-10/work-log.md)에 따르면 당시 실연동 화면 11장은 개인 정보가 포함될 가능성이 있어 Git에 넣지 않고 로컬에서만 보관했다. 이 저장소에서 확인할 수 있는 대체 근거는 아래와 같다.

| 화면 | 남아 있는 기록 |
|---|---|
| 교사 입장과 학급 첫 질문 각 1장 | [교사 접속 점검](2026-10/design-reviews/2026-10-30-teacher-login-local-cloud-connection.md) · [학급 입장 점검](../design-reviews/2026-10-30-class-platform-5175-verification.md) |
| 오늘 할 일 조회와 완료·복원 6장 | [Schooldoc 연동 검증](../design-reviews/2026-10-30-today-tasks-live-verification.md) |
| 자리바꾸기 제출·대기·오류 3장 | [AI 연동 검토](../design-reviews/2026-10-30-balance-live-ai-e2e.md) · [서버 결과](../design-reviews/assets/balance-live-ai-server-verification-2026-10-30.json) |

## 보관 범위

- 2026-12-26에 기존 Markdown 54개와 PNG 32개를 옮겼다. 작업일지 2개와 이 목차는 별도로 작성했다. 기존 Markdown의 로컬 링크를 새 위치에 맞췄다. 같은 날 중복 이미지 1개를 정리했다. [오늘 할 일 1280px](2026-10/design-reviews/assets/today-tasks-1280.png)을 포함해 PNG 31개가 남아 있다.
- 9월 작업일지와 관련 검토 문서에서 학생 실명 및 해당 작업의 학교·학급·문서 식별 정보를 가렸다. 이전 Git 기록에는 원문이 남아 있으므로 과거 버전을 공유할 때 주의한다.
- 현재 서비스 기준, 검토 양식, 승인된 디자인, 최신 검증 자료와 미해결 문제의 근거는 기존 `docs/` 아래에서 관리한다. 실행 코드와 테스트용 파일은 옮기지 않았다.
