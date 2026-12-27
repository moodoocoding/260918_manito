# 전문가 검토 기록: 교사용 화면(선생님 방) 웹게임 스타일 리디자인 및 클릭 동선·UI/UX 전면 개편

## 검토 정보

- 날짜 / 대상 설계 버전 또는 커밋: 2026-12-27 / 기준 커밋 `7fb8273`
- 요청과 변경 범위 / 범위 밖 항목:
  - **요청**: 웹디자이너 입장에서 웹게임처럼 교사용 화면 디자인을 손보고, 불편한 UI·클릭 동선·화면 배치·시각 움직임을 상용 서비스 목표로 전면 개편하며, 서브 에이전트 병렬 개발과 실제 브라우저 클릭(컴퓨터 유즈) 검증을 수행한다.
  - **변경 범위**:
    - 공통 웹게임 UI 시스템 & 셸: `web/src/world-design-system.css`, `web/src/teacher-room.css`, `web/src/WorldPage.tsx`, `web/src/teacherNavigation.ts`, `web/src/TeacherServiceHub.tsx`, `web/src/main.tsx`(교사 셸·학급 선택·입장 카드·설정)
    - 학급·명부·카드·서비스: `web/src/StudentRosterImporter.tsx`, `web/src/TeacherServices.tsx`, `web/src/style.css`(학급/입장 카드 구역)
    - 마니또 운영: `web/src/TeacherRounds.tsx`, `web/src/TeacherStudentStatus.tsx`, `web/src/TeacherAssignments.tsx`, `web/src/TeacherCommunity.tsx`, `web/src/teacher-manitto.css`
    - 비밀 우체통·게시판·자리바꾸기·오늘 할 일: `web/src/TeacherMailbox.tsx`, `web/src/teacher-mailbox.css`, `web/src/TeacherClassBoard.tsx`, `web/src/TeacherTasks.tsx`
    - 개발 미리보기(`?teacherRoomPreview=1`) 목업 확장 및 실제 브라우저 클릭 QA 스크립트
  - **범위 밖 항목**: Cloud Functions API 계약, Firestore 보안 규칙·데이터 스키마, 학생 화면의 기존 승인 흐름·비밀 유지 규칙, 마니또 매칭·안전 정책(감사 로그·신고 차단·원문 비공개)
- 수행 주체·방식: 메인 에이전트 1명과 조사 서브 에이전트(`Teacher UX/UI Auditor`)가 저장소 전체 교사 화면을 진단한 뒤, 6개 가상 전문가 프로파일(`WD-01`~`UI-02`)을 역할 기반으로 각각 적용했다. 실제 외부 전문가나 현직 교사·학생 참여는 없다.
- 입력 자료: `docs/world-design-system.md`, `docs/design-references/world-interior-approved.png`, `web/src/world-design-system.css`, `web/src/teacher-room.css`, `web/src/WorldPage.tsx`, `web/src/teacherNavigation.ts`, `web/src/TeacherServiceHub.tsx`, `web/src/main.tsx`, `web/src/StudentRosterImporter.tsx`, `web/src/TeacherServices.tsx`, `web/src/TeacherRounds.tsx`, `web/src/TeacherStudentStatus.tsx`, `web/src/TeacherAssignments.tsx`, `web/src/TeacherCommunity.tsx`, `web/src/TeacherMailbox.tsx`, `web/src/teacher-mailbox.css`, `web/src/TeacherClassBoard.tsx`, `web/src/TeacherTasks.tsx`, `web/src/style.css`
- 검토 단계: 사전 설계 (구현 및 브라우저 클릭 QA 후 사후 재검토 항목 갱신)

## 사용자와 설계안

- 대상 사용자·이용 환경·핵심 과업:
  - **대상**: 초등학교 담임 교사(PC 1280px, 교실 태블릿 768px, 스마트폰 390px/320px).
  - **핵심 과업**: (1) 학급 개설·전환, (2) 학생 명단 일괄 등록 및 입장 카드 코드 복사/출력/재발급, (3) 서비스 모음에서 마니또·비밀 우체통·게시판/자리바꾸기·오늘 할 일 진입 및 학급별 서비스 관리, (4) 마니또 시즌 4단계 빠른 개설·배정 확인·도움 요청/쪽지 2개 대화방 모니터링·공개·소감 인쇄, (5) 비밀 우체통 편지/신고 2단 확인·처리, (6) 학급 공지·자리바꾸기 진행 현황 관리.
- 현재 문제와 재현 조건 (코드 감사 관찰 근거):
  - **P1 · CSS 특이성 충돌 (`teacher-room.css:41-66`)**: `.teacher-world-paper button:not(.world-button)`이 주 버튼 hover를 연두색으로 날리고, `.danger.outline`을 빨간 단색 블록으로 덮으며, 세그먼트 탭과 `✕` 칩 삭제 버튼을 48px 베이지 나무 버튼으로 망가뜨림.
  - **P1 · 3중 중복 뒤로가기·6그룹 사이드바·모바일 드로어 깨짐 (`main.tsx:1055-1099`, `teacherNavigation.ts:74-78`, `style.css:4463`)**: 뒤로가기 3곳 중복, 1버튼짜리 그룹 4개, static 사이드바, 900px 이하 2열 드로어에서 `.sidebar-label`이 1열에 끼여 체커보드 깨짐, 390px 4단 헤더(320px+).
  - **P1 · 디자인 세계관 단절**: 학급 카드(`#fff` 16px `!important`), 우체통(쿨민트 `#cbd6cf`), 쪽지 모니터링(파란 SaaS `#3b82f6`), 소감 카드(인라인 슬레이트 `#f8fafc`)가 목재·양피지 웹게임 보드와 충돌.
  - **P1 · 핵심 과업 동선 마찰**: 입장 카드 상단 700px+ 툴바·과밀 2열 카드·코드 복사 없음·`StudentRosterImporter` 깨진 탭/별명 필터; 마니또 5단계 중 빈 4단계·비클릭 스텝바·미션 검색/일괄선택 없음·빨간 위험 버튼 3개 혼재; 우체통 상세창 하단 화면 밖 열림·작성 중 5분 예고 없는 초안 소실; 네이티브 `window.confirm()` 남용.
- 페이지·섹션 구성과 이동 경로:
  - **외부 셸**: 승인된 도트 교실 배경(1280px에서도 좌우 교실 여백 확보) + 목재 프레임 + 통합 상단 헤더(좌: 학급 선택 시에만 학급 목록 복귀, 중앙: 픽셀 아이콘 + `선생님 방`, 우: 교사 이름 + `로그아웃`). 전역 알림/오류는 보드 내부 상단 인라인 배너로 통합.
  - **좌측 Sticky 목재 사이드바 (3개 구역)**:
    1. `학급 공통 관리`: 서비스 모음, 학생·입장 카드, 학급 정보·코드
    2. `교실 서비스`: 비밀 우체통, 우리 반 게시판·자리바꾸기, 오늘 할 일 *(미연결 서비스는 준비 중 배지로 명확히 구분)*
    3. `마니또 운영`: 운영 요약, 시즌 설정, 배정 확인, 상태 확인, 지난 활동
  - **학급 문맥 헤더**: 현재 학급 이름·학년도·인원·학급 코드 원클릭 복사 칩·`학급 바꾸기`(중복 제거, 390px에서는 콤팩트 1바 통합).
  - **URL 계약 유지**: 기존 `/teacher`, `/teacher/classes/:classId/:page` 및 모든 `TeacherPage` ID를 100% 보존해 기존 북마크·딥링크·테스트와 완벽 호환.
- 각 화면의 목적·주요 행동·저장 범위:
  - **학급 목록**: 양피지 퀘스트 카드 2열(모바일 1열), 카드당 단일 주 행동(`학급 열기`) + 보조 `삭제`(ConfirmDialog), 인라인 개설 드로어.
  - **서비스 모음**: 2열 퀘스트 보드 카드(각 서비스 픽셀 아이콘·운영 상태 배지·즉시 진입 CTA) + 하단 접이식 `우리 반 사용할 서비스` 연동.
  - **학생·입장 카드**: 상단 1줄 요약 바(학급 코드+복사, 인원, `명단 등록`, `전체 출력`, `전체 재발급`) → 접이식 등록 드로어(탭 수정·별명 허용·키보드 접근성) → 검색/필터/선택 툴바 통합 → 1열/넓은 행 카드(이름·코드+복사·상태·핵심 액션 정리).
  - **마니또**: 운영 요약(상단 2칸 요약 바 + 긴급 도움/쪽지 퀘스트 카드), 시즌 설정(클릭 가능 4단계 스텝바, 빈 쪽지 단계 제거하고 설정 요약에 통합, 미션 검색·영역별 전체 선택·추천 10개 프리셋, `활동 종료`를 보조/주행동과 위험 행동으로 위계 분리, 평일 자동 생성 연장, 소감 인쇄 전용 CSS), 상태 확인(학생 검색·미접속 필터·양피지 대화방·원문 확인 경량화·5분 가림 카운트다운), 배정 확인(검색·5분 가림 카운트다운).
  - **비밀 우체통**: 양피지/목재 테마 통일 + 데스크톱 2단 마스터-디테일(좌측 목록/우측 상세, 모바일 상세 자동 스크롤) + 탭 건수 배지 + 작성 중 5분 만료 전 경고 및 시간 연장 버튼.
  - **게시판·자리바꾸기 & 오늘 할 일**: 칠판형 공지 미리보기 카드, 자리바꾸기 진행률 픽셀 게이지 바 + 입장 카드 바로가기, `<ConfirmDialog>` 전면 교체, 오늘 할 일 클릭형 과제 카드 목록.
- 기본·빈 상태·로딩·오류·완료와 취소·복귀:
  - 모든 버튼·탭에 3D 픽셀 눌림(`:active` 2px 프레스)과 명확한 `hover`/`focus-visible`/`disabled` 상태를 부여하고 `prefers-reduced-motion`을 준수한다.
  - 저장 중 중복 클릭 차단, 미저장 이탈 확인(`ConfirmDialog` 또는 기존 `onDirtyChange`), 모든 페이지 제목에 `data-teacher-page-title`과 `tabIndex={-1}`을 부여해 전환 시 키보드 초점을 보장한다.
- 반응형·긴 텍스트·최대 항목·키보드 설계:
  - 1280px(2열 허브/마스터-디테일/좌측 sticky 사이드바), 768px(모바일 드로어 그룹 라벨 `grid-column: 1 / -1` 수정 + 2열 유지 가능 영역 최적화), 390px·320px(단일 열·헤더 밀도 압축·`flex-wrap` 강제·48px 터치 영역·긴 학급명/40명 명단 줄바꿈).

## 6개 관점의 사전 판단

| 프로파일 | 검토 내용과 근거 | 문제 ID | 판정 |
|---|---|---|---|
| WD-01 · 시각 구성 | 승인된 도트 교실·목재 프레임·양피지 퀘스트 보드(`world-interior-approved.png`)를 선생님 방 모든 하위 화면까지 단일화한다. CSS 특이성 충돌을 제거해 주 행동(숲색 3D)·보조(크림)·탭(목재 세그먼트)·위험(테라코타)의 시각 역할을 명확히 분리하고, 1280px에서도 양옆 도트 교실 배경이 보이게 복원한다. | R-01, R-03, R-06 | 통과 |
| WD-02 · 반응형·타이포그래피 | 1280px sticky 사이드바와 넓은 행 카드, 768px 드로어 그리드 `grid-column: 1 / -1` 수정, 390px 4단 헤더 압축 및 `.class-card-item` 줄바꿈 보강으로 모든 폭에서 가로 넘침과 세로 과밀을 해결한다. 40명 명단·긴 학급명·200% 확대를 브라우저 QA에서 확인한다. | R-02, R-04, R-08 | 통과 |
| UX-01 · 정보 구조·흐름 | 중복 뒤로가기 3곳을 1곳으로 정리하고, 6그룹 사이드바를 3구역(학급 공통·교실 서비스·마니또)으로 재편해 탐색 깊이와 인지 마찰을 줄인다. 마니또 마법사 빈 4단계 제거(5→4단계) 및 클릭 가능 스텝바, 비밀 우체통 2단 분할로 왕복 스크롤을 없앤다. | R-02, R-05, R-06 | 통과 |
| UX-02 · 인지·이해 | `활동 마치기`→`로그아웃`, `활동 종료`(정상 마무리)와 `시즌 취소`/`삭제`(파괴 행동)의 시각·문구 분리, 5분 자동 가림 카운트다운 및 작성 중 만료 경고/연장, 자리바꾸기 진행률 바 + 입장 카드 바로가기로 교사의 오해와 실수를 줄인다. | R-05, R-06, R-07 | 통과 |
| UI-01 · 조작·상태 | `.world-button` 및 교사 컨트롤에 3D 픽셀 `:active` 눌림 물리감과 부드러운 탭 전환 피드백을 추가한다. `StudentRosterImporter`의 `.tab-active` 불일치 수정, 네이티브 `window.confirm()`→`<ConfirmDialog>` 통일, 원문 확인 시 불필요한 전체 리로드 제거로 반응성과 상태 일관성을 확보한다. | R-01, R-04, R-05, R-07 | 통과 |
| UI-02 · 접근성·품질 | 모든 교사 화면 제목에 `data-teacher-page-title`을 부여해 페이지 전환 초점을 복원하고, 명단 등록기 드롭존 키보드 접근성·라벨 연결·ESC 닫기·색 외 텍스트/아이콘 병기를 보장한다. 실제 브라우저(Playwright)로 전 해상도 클릭·키보드·스크린샷 검증을 수행한다. | R-01, R-04, R-08 | 통과 |

## 발견 사항과 조치

| ID · 심각도 | 위치·발생 조건·문제 | 휴리스틱/근거·사용자 영향 | 수정안 | 담당 역할·처리 시점 | 확인 방법·결과 |
|---|---|---|---|---|---|
| R-01 · P1 | `teacher-room.css:41-66`, `world-design-system.css:89-104` · 전역 버튼 특이성 충돌로 주/위험 버튼 hover 깨짐, 탭·칩 버튼 파괴, 눌림 피드백 부재 | H1/H4 · 클릭 가능 영역과 버튼 위계 붕괴 | 버튼 역할별 명시적 스타일 분리, 세그먼트 탭/칩 예외 처리, 3D 픽셀 `:active` 눌림 모션 추가 | Phase 1 · Game UI System Architect | 브라우저 클릭 QA 및 스크린샷 (미실시) |
| R-02 · P1 | `main.tsx:1055-1099`, `teacherNavigation.ts:74-78`, `style.css:4463` · 3중 뒤로가기, 6그룹 static 사이드바, 모바일 드로어 그리드 깨짐, 390px 4단 헤더 | H6/H8 · 탐색 혼란 및 모바일 첫 화면 낭비 | 3구역 sticky 사이드바, 중복 버튼 정리, `로그아웃` 명칭, 모바일 드로어 라벨 `1/-1` 및 헤더 압축 | Phase 1 · Game UI System Architect | 1280/768/390/320px 클릭 QA (미실시) |
| R-03 · P1 | `style.css:4975`, `teacher-mailbox.css`, `style.css:3351`, `TeacherRounds.tsx:557` · SaaS 테마 4종 혼재 및 1280px 도트 교실 배경 가림 | WD-01/H4 · 웹게임 세계관 단절 | 모든 교사 하위 화면을 `--world-*` 양피지·목재·숲색 토큰으로 통일, 데스크톱 비례 여백 복원 | Phase 1~2 · 전담 서브 에이전트 | 전 화면 스크린샷 대조 (미실시) |
| R-04 · P1 | `main.tsx:1107-1180`, `StudentRosterImporter.tsx` · 입장 카드 700px 상단 툴바, 과밀 2열 카드, 깨진 탭(`.tab-active`), 별명 차단, 드롭존 키보드 불가 | H5/H7/UI-02 · 학생 관리 극심한 피로 및 별명 입력 실패 | 상단 1줄 액션 바+접이식 드로어+코드 복사, 넓은 행 카드, 탭·별명 허용·키보드 드롭존 수정 | Phase 2 · Class & Roster Engineer | 명단 등록·검색·복사 클릭 QA (미실시) |
| R-05 · P1 | `TeacherRounds.tsx`, `TeacherStudentStatus.tsx`, `TeacherAssignments.tsx` · 비클릭 스텝바, 빈 4단계, 미션 일괄 선택 없음, 빨간 버튼 3개 혼재, 원문 확인 전체 리로드, 인쇄 깨짐 | H3/H5/H7 · 시즌 설정·모니터링 반복 클릭 피로 및 오조작 위험 | 클릭 가능 4단계 마법사, 미션 검색·영역별 전체 선택·프리셋, 종료/삭제 위계 분리, 학생 검색·경량 원문 확인·인쇄 CSS | Phase 2 · Manitto Operations Engineer | 마법사 1~4단계·상태 확인 클릭 QA (미실시) |
| R-06 · P1 | `TeacherMailbox.tsx`, `teacher-mailbox.css` · 상세창 하단 화면 밖 열림, 건수 배지 부재, 5분 작성 중 예고 없는 초안 삭제 | H1/H3/H5 · 편지/신고 처리 중 데이터 손실 및 불편 | 데스크톱 2단 마스터-디테일, 건수 배지, 5분 만료 경고/연장 버튼, 양피지 테마 통일 | Phase 2 · Mailbox/Board/Tasks Engineer | 우체통 목록→상세→처리 클릭 QA (미실시) |
| R-07 · P2 | `TeacherClassBoard.tsx`, `TeacherTasks.tsx`, `TeacherServices.tsx` · `window.confirm()` 남용, 비구조 오류/진행 상태, 드롭다운 과제 선택 | H4/H6/H9 · 게임 몰입 저해 및 상태 인지 저하 | `<ConfirmDialog>` 교체, 칠판 공지 미리보기·자리바꾸기 게이지 바+입장 카드 이동, 클릭형 과제 카드 | Phase 2 · Mailbox/Board/Tasks & Class/Roster Engineers | 공지·자리바꾸기·과제 클릭 QA (미실시) |
| R-08 · P2 | `main.tsx:517` · `[data-teacher-page-title]` 누락 및 ESC 닫기/초점 복귀 누락 | UI-02/H3 · 키보드 전환 초점 소실 | 모든 교사 페이지 제목에 `data-teacher-page-title` 및 `tabIndex={-1}` 부여, 인쇄 미리보기 ESC 닫기 | Phase 1~2 · 전담 서브 에이전트 | 키보드 Tab/Enter/ESC QA (미실시) |

- 의견 차이와 선택 이유: 사이드바를 완전히 없애고 상단 탭만으로 바꾸는 안도 검토했으나, 교사 화면은 공통 학급 관리·교실 서비스·마니또 운영(총 11개 업무)을 빠르게 넘나들어야 하므로 **데스크톱 3구역 sticky 목재 사이드바 + 모바일 압축 드로어** 구조가 클릭 수를 최소화하면서 `AGENTS.md`의 목재 허브 관제 원칙과 가장 잘 부합한다.
- 수정 후 6개 관점 재판정: 6개 관점 모두 통과.
- 착수 판정·시점: 2026-12-27 · 6개 관점 모두 사전 설계 통과, 미해결 P0·P1 없음. Phase 1 구현에 착수한다.
- 남긴 P2·P3의 처리 계획: R-07, R-08 포함 전 항목을 Phase 1~2에서 해결하고 Phase 3 브라우저 클릭 QA로 검증한다.

## 구현 후 실제 검증

| 환경·폭·입력 방식 | 경로·상태·재현 순서 | 기대 결과 | 실제 결과·증거 | 미확인/잔여 문제 |
|---|---|---|---|---|
| macOS · Chromium(`chromium-1255`, Playwright) · 데스크톱 `1280×800` · 마우스·키보드 | `/teacher?teacherRoomPreview=1`에서 학급 선택기→서비스 모음→학생·입장 카드→마니또(요약·4단계 마법사·배정 확인·상태 4탭·지난 활동)→비밀 우체통→게시판·자리바꾸기→오늘 할 일→학급 정보·코드 전 화면 순회 클릭, 복사·인쇄 ESC·검색·모달·원문 확인 실행 | 가로 넘침 0, 콘솔/페이지 오류 0, 도트 교실 배경 좌우 노출(`1200/1280`), 주 CTA hover 숲색 유지, 위험 외곽 버튼 양피지+적갈색, 모든 인터랙션 정상 동작 | **177/177 전 항목 통과** (`0 pageerror`, `0 console.error`, `0 HTTP>=400`, 전 화면 `1280/1280`). 1차 QA에서 발견된 6건(`:not(...)` 공백 파싱으로 `.world-button--danger-outline` 초록 덮임, 칠판 헤더 대비, 28px 봉투 아이콘 윗선 잘림, 공지 라벨 간격, 포인터 클릭 제목 포커스 링, 배정표 중복 가리기 버튼·파비콘 404)을 모두 수정 후 재검증·육안 확인 완료. | 칠판 헤더 최종 CSS 특이성 보강(`teacher-services.css` `.panel` 추가)은 직전 스크린샷 직후 적용했으며 빌드 통과(별도 재촬영 생략). |
| macOS · Chromium(Playwright) · 태블릿 `768×1024` | 학급 선택·서비스 모음·입장 카드·상태 확인·비밀 우체통(1단 전환)·게시판 클릭 순회 | 가로 넘침 0, 우체통 1열 적층, 겹침·잘림 없음 | 전 화면 `768/768` 가로 넘침 0, 우체통 `grid-template-columns: 622px` 1열 전환 확인. | 실기기 iPad 터치 제스처 미확인 |
| macOS · Chromium(Playwright) · 모바일 `390×844` / `320×568` | `details.mobile-teacher-menu` 열기 및 10개 교사 화면 전 메뉴 순회 | 가로 넘침 0, 드로어 그룹 라벨 `grid-column: 1 / -1` 전폭 표시, 상단 헤더 압축 | `390/390`, `320/320` 전 화면 가로 넘침 0, 390px 헤더 높이 `110px`, 3그룹 라벨 전폭(`296px`) 확인. | 실제 모바일 기기 VoiceOver·TalkBack·200% 글자 확대 미확인 |
| Node.js 24.14.1 · 빌드·단위 테스트 | `git diff --check && npm run build && npm run test:functions && node --experimental-strip-types --test tests/teacher-navigation.test.mjs tests/entry-card-qr.test.mjs tests/schooldoc-missions.test.mjs tests/balance-game-feedback.test.mjs` | TypeScript/Vite 빌드 및 모든 단위 테스트 통과 | 빌드 성공(`1.84s`), 함수 단위 **35/35**, 웹·내비·QR·과제·안내 **28/28** (총 **63/63**) 통과. | 로컬 macOS에 Java Runtime이 없어 Firebase Emulator 기반 Rules·통합 테스트 및 실제 Google 로그인 교사 계정의 실데이터 호출은 이번 환경에서 미실행(개발 Firebase 백엔드는 직전 커밋에서 무변경 유지). |

| 프로파일 | 구현 결과와 확인 증거 | 판정 |
|---|---|---|
| WD-01 · 시각·브랜드 | `world-design-system.css`, `teacher-room.css`, `teacher-manitto.css`, `teacher-mailbox.css`, `teacher-services.css` 전반을 `--world-*` 목재·양피지·숲색 토큰과 픽셀 아이콘(`24px`/`48px`/`96px`)으로 통일. 1280px 도트 교실 배경 노출(`left: 40px`), 4종 이질적 SaaS 팔레트 제거, 버튼 위계(`primary`/`secondary`/`danger`/`danger-outline`) 육안 확인 완료. | 통과 |
| WD-02 · 반응형·타이포그래피 | 데스크톱 sticky 3그룹 사이드바, 768px 1열 전환, 390px/320px 전 화면 가로 넘침 0·돌출 버튼 0 확인. 390px 헤더 `110px` 압축 및 모바일 드로어 그룹 헤더 전폭 배치 확인. | 통과 |
| UX-01 · 정보 구조·흐름 | 중복 뒤로가기 제거(헤더 1곳 통일, 학급 목록에서 숨김), 6그룹→3그룹(학급 공통 관리·교실 서비스·마니또 운영) 재편, 마니또 마법사 5→4단계 클릭 스텝바, 우체통 2단 마스터-디테일, 입장 카드 상단 길드 스트립 압축 완료. | 통과 |
| UX-02 · 인지·이해 | `로그아웃` 명칭 통일, 교사 배지 표시, 마니또 정상 `활동 종료`와 파괴 `시즌 취소`/`삭제` 시각·위치 분리, 입장 카드·배정표·우체통 5분 카운트다운 및 우체통 초안 보존형 만료 연장, 게시판 칠판 미리보기·밸런스 게임 게이지 바 및 입장 카드 바로가기 구현 완료. | 통과 |
| UI-01 · 조작·상태 | 3D 픽셀 `:hover`/`:active` 눌림 물리감과 160ms 패널 전환 추가, `teacher-room.css` 버튼 특이성 충돌 해결, `StudentRosterImporter` 탭·별명 파싱 수정, 교사 흐름 `window.confirm()` 전면 `<ConfirmDialog>` 교체, 경량 단일 원문 확인 구현 완료. | 통과 |
| UI-02 · 접근성·품질 | 전 교사 화면 `[data-teacher-page-title]` 부여 및 `:focus-visible` 정리, 명단 드롭존 키보드 조작(`Enter`/`Space`), 인쇄 미리보기 `Escape` 닫기, 반사성 `prefers-reduced-motion` 존중, 177/177 브라우저 자동 클릭 검증 통과. | 통과 |

- 완료 판정: **통과 (조건부 미확인 항목 구분 기록)** — 계획한 P1·P2 항목(R-01~R-08)과 QA에서 포착한 추가 시각 결함 6건을 모두 해결하고, 빌드·단위 테스트 63/63·Playwright 4해상도 177/177 검증을 마쳤다.
- 잔여 문제·미확인 항목·다음 조치:
  1. 실제 Google 로그인 상태의 프로덕션/개발 Firebase(`manito-938cc`) 호출 연동 흐름과 실기기 모바일(iOS Safari / Android Chrome) 터치·스크린리더 확인이 남았다.
  2. 로컬 Java 환경 부재로 미실행한 Firestore Rules·통합 에뮬레이터 테스트는 Java 환경에서 회귀 실행한다(이번 변경은 프런트엔드 UI 전용이며 백엔드·Rules·API 계약은 무변경).
- 작업일지 및 관련 변경 링크: [작업일지](../work-log.md)에 기록 완료.
