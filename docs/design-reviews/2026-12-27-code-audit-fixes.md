# 전문가 검토 기록: 코드 감사 발견 오류 8건 일괄 수정

## 검토 정보

- 날짜 / 대상 설계 버전 또는 커밋: 2026-12-27 / 기준 커밋 `235d5b1`
- 요청과 변경 범위 / 범위 밖 항목:
  - **요청**: 전체 코드 감사에서 발견된 백엔드·보안·프런트엔드·환경 설정 오류 일괄 수정
  - **변경 범위**:
    1. `functions/src/rounds/teacherStudentStatus.ts`: `getTeacherStudentDetail`의 잘못된 `assignments` 컬렉션 조회를 `assignmentSecrets`로 수정
    2. `functions/src/classes/printStudentCards.ts`: `reissueStudentCards`가 `commands/{requestId}`에 평문 `cardCode`를 저장하지 않도록 수정(재시도 시 `studentCredentials` 암호문 복호화 또는 안전한 멱등 응답 처리)
    3. `functions/src/classes/taskConnection.ts` 및 `functions/src/classes/schooldoc.ts`: `approvedSchooldocLink`에 선택적 `owner` 인자를 추가해 `teacherLinkedTasks`에서 교사 UID를 전달하고(2월 28일 이후 학생 만료 조건이 교사를 차단하는 결함 수정), 시크릿 설정 누락 시 `invalid-argument` 대신 `failed-precondition` 반환
    4. `functions/src/rounds/flow.ts`: `getAssignmentsForTeacher`에서 종료/보관된 시즌의 삭제된 학생에 대해 `"등록 해제 학생"`으로 안전 폴백 처리(진행 중/준비 중 무결성 검증 유지)
    5. `functions/src/classes/createClass.ts`: `updateClassInfo`의 기존 `classCodes` 조회를 트랜잭션 내부로 이동해 동시 수정 시 이전 코드 잔존 방지
    6. `web/src/teacherNavigation.ts`: `class-board` 상태 문구 복사-붙여넣기 오류(`"Schooldoc 연동"` 오표기) 제거
    7. `web/src/TeacherStudentStatus.tsx` 및 `web/src/style.css`: 동명이인 발신자 판별을 `message.direction === "sent"`로 수정하고, `conversation === "unknown"` 쪽지가 화면에서 누락되지 않도록 별도 확인 영역 제공
    8. `web/.env.example`: 누락된 `VITE_CLASS_BOARD_READY=false` 추가
    9. 관련 단위 테스트 추가 (`functions/test/`, `tests/teacher-navigation.test.mjs`)
  - **범위 밖 항목**: 실제 Firebase/Vercel 배포, Java 설치 및 에뮬레이터 실행 환경 구축, Secret Manager 실운영 시크릿 생성
- 수행 주체·방식: 메인 에이전트 1명이 저장소의 6개 가상 전문가 프로파일(`docs/experts/wd-01`~`ui-02`)을 각각 역할 기반으로 적용했다. 실제 외부 전문가나 교사·학생 참여는 없다.
- 입력 자료: `functions/src/rounds/teacherStudentStatus.ts`, `functions/src/classes/printStudentCards.ts`, `functions/src/classes/taskConnection.ts`, `functions/src/classes/schooldoc.ts`, `functions/src/rounds/flow.ts`, `functions/src/classes/createClass.ts`, `functions/src/shared/pilot.ts`, `web/src/teacherNavigation.ts`, `web/src/TeacherStudentStatus.tsx`, `web/src/style.css`, `web/.env.example`, `tests/teacher-navigation.test.mjs`, `tests/rounds.integration.test.mjs`, `tests/tasks.integration.test.mjs`
- 검토 단계: 사전 설계 및 구현 후 재검토 완료

## 사용자와 설계안

- 대상 사용자·이용 환경·핵심 과업:
  - **교사**: 선생님 방에서 학급 코드 수정, 학생 입장 카드 일괄 재발급, 서비스 모음에서 게시판·자리바꾸기 연결 상태 확인, 마니또 배정 확인 및 학생 상태 확인(2개 대화방 쪽지 모니터링), Schooldoc 과제 연동 관리
  - **학생**: 화면 변경 없음(서버 보안·권한 일관성 유지)
- 현재 문제와 재현 조건:
  - [관찰/코드 확인] `getTeacherStudentDetail`이 존재하지 않는 `assignments` 컬렉션을 읽어 `targetDisplayName`/`carerDisplayName`이 항상 `null`이 됨
  - [관찰/코드 확인] `reissueStudentCards`가 평문 `cardCode`를 Firestore `commands` 문서에 저장함
  - [관찰/코드 확인] `teacherLinkedTasks` → `approvedSchooldocLink`가 `owner` 없이 `pilotTeacherVerified`를 호출해 2월 28일 이후 교사까지 차단됨; 시크릿에 학급 키가 없으면 `invalid-argument` 오류 발생
  - [관찰/코드 확인] `teacherNavigation.ts` 55행에서 `classBoardServerReady=false && teacherTasksLinked=true`일 때 게시판 카드 상태가 `"Schooldoc 연동"`으로 잘못 표시됨
  - [관찰/코드 확인] `TeacherStudentStatus.tsx`가 `message.senderName === studentName`으로 발신자를 판별해 동명이인이 있으면 받은 쪽지를 보낸 쪽지로 오표시하며, `conversation === "unknown"` 쪽지는 양쪽 탭 어디에도 표시되지 않아 건수가 맞지 않음
  - [관찰/코드 확인] `getAssignmentsForTeacher`는 종료 시즌 후 삭제된 학생이 있으면 전체 배정 조회를 실패시킴
  - [관찰/코드 확인] `updateClassInfo`는 `classCodes`를 트랜잭션 밖에서 조회해 동시 수정 시 이전 활성 코드가 남을 수 있음
  - [관찰/코드 확인] `web/.env.example`에 `VITE_CLASS_BOARD_READY`가 누락됨
- 페이지·섹션 구성과 이동 경로: 기존 선생님 방 레이아웃(`TeacherServiceHub`, `TeacherStudentStatus`)과 메뉴 구조를 그대로 유지한다. `TeacherStudentStatus`의 쪽지 영역에만 `unknown` 쪽지가 1건 이상 존재할 때 하단에 '분류되지 않은 쪽지' 보조 섹션을 조건부 노출한다(0건일 때 화면 변화 없음).
- 각 화면의 목적·주요 행동·저장 범위: 교사 모니터링(읽기 전용) 및 설정 상태 표기 정확성 개선. 새로운 저장 동작을 추가하지 않고 기존 쓰기 함수의 보안·정합성만 보강한다.
- 기본·빈 상태·로딩·오류·완료와 취소·복귀:
  - `TeacherStudentStatus` 쪽지 탭: `caredFor`/`carer` 각 탭에 상대 학생 이름이 정확히 노출되고, `unknown` 쪽지가 있으면 총 건수와 목록 건수가 일치하도록 별도 표시한다.
  - `teacherLinkedTasks`/`studentTasks`: 시크릿 미설정 시 일관된 `failed-precondition` 안내 문구를 반환한다.
- 반응형·긴 텍스트·최대 항목·키보드 설계: 기존 `.teacher-mail-tabs`, `.teacher-status-messages` 반응형 규칙과 `aria-pressed`·`role="group"` 키보드 탐색을 그대로 유지한다.

## 6개 관점의 사전 판단

| 프로파일 | 검토 내용과 근거 | 문제 ID | 판정 |
|---|---|---|---|
| WD-01 · 시각 구성 | 기존 선생님 방 공통 표면 계층과 컨트롤 역할(세그먼트 탭, 메시지 카드 배지)을 유지한다. `class-board` 카드의 잘못된 상태 배지 문구(`Schooldoc 연동`)만 올바른 상태 문구로 교정해 시각·의미 불일치를 없앤다. 서버 변경 5건은 화면 시각 구성에 영향 없음. | F-04, F-05 | 통과 |
| WD-02 · 반응형·타이포그래피 | `TeacherStudentStatus` 대화방 탭에 상대 이름(`(이름)`)이 복원되더라도 기존 `flex-wrap: wrap` 규칙으로 320~1280px 폭에서 줄바꿈된다. 조건부 '분류되지 않은 쪽지' 섹션도 기존 `.teacher-status-messages` 리스트 스타일을 재사용하므로 겹침·잘림 위험이 없다. | F-01, F-05 | 통과 |
| UX-01 · 정보 구조·흐름 | 교사가 서비스 모음에서 게시판과 Schooldoc 과제를 혼동하지 않게 된다(H2/H4). 또한 학생 상세 쪽지의 상단 총 건수(`쪽지 · N건`)와 실제 표시되는 대화방·미분류 목록 합계가 일치해 정보 누락을 방지한다(H1). | F-01, F-04, F-05 | 통과 |
| UX-02 · 인지·이해 | `getTeacherStudentDetail`이 `assignmentSecrets`에서 실제 상대 이름을 반환하면 교사가 대화방의 상대방(`내가 챙기는 친구 (이름)` / `나를 챙겨주는 친구 (이름)`)을 기억하지 않고 즉시 이해할 수 있다(H6). 동명이인 학생의 발신/수신 오인도 사라진다(H5). | F-01, F-05 | 통과 |
| UI-01 · 조작·상태 | `reissueStudentCards`의 멱등 재시도 동작, `updateClassInfo`의 트랜잭션 정합성, `teacherLinkedTasks`의 교사 권한·오류 코드 일관성(`failed-precondition`)이 바로잡혀 재시도 및 오류 복구 상태가 예측 가능해진다(H1/H9). | F-02, F-03, F-07, F-08 | 통과 |
| UI-02 · 접근성·품질 | `reissueStudentCards`에서 평문 카드 코드가 `commands` 컬렉션에 남지 않도록 제거해 민감 정보 비노출 원칙을 지킨다. `TeacherStudentStatus`의 발신자 배지는 `direction === "sent"` 기준으로 정확한 텍스트(`보냄`/`받음`)를 제공해 색·이름 의존 오류를 막는다. | F-02, F-05, F-06 | 통과 |

## 발견 사항과 조치

| ID · 심각도 | 위치·발생 조건·문제 | 휴리스틱/근거·사용자 영향 | 수정안 | 담당 역할·처리 시점 | 확인 방법·결과 |
|---|---|---|---|---|---|
| F-01 · P1 | `functions/src/rounds/teacherStudentStatus.ts:71` · 존재하지 않는 `assignments` 컬렉션 조회 | H1/H6 · 교사 상태 확인 2개 대화방에 상대 이름이 항상 누락되고 `unknown` 폴백 분류 실패 | `roundRef.collection("assignmentSecrets").get()`으로 수정 | 백엔드 · 이번 변경 | 단위/빌드 검증 및 코드 확인 (미실시) |
| F-02 · P0 | `functions/src/classes/printStudentCards.ts:244-256` · `reissueStudentCards`가 평문 `cardCode`를 `commands` 문서에 저장 | 민감 정보 암호화 보관 원칙 위배 · 학생 로그인 자격 원문이 Firestore에 평문 잔존 | `commands`에는 `reissuedCount`와 `studentUids`만 저장하고, 멱등 재시도 시 `studentCredentials`의 `encryptedCardCode`를 복호화해 반환 | 백엔드 · 이번 변경 | 빌드·단위 테스트 및 코드 확인 (미실시) |
| F-03 · P1 | `functions/src/classes/taskConnection.ts:64-68,85-87` · `approvedSchooldocLink`에 `owner` 미전달 및 시크릿 누락 시 `invalid-argument` | H9/권한 정책 · 2월 28일 이후 교사까지 Schooldoc 연동 차단 및 일관되지 않은 오류 코드 | `approvedSchooldocLink(..., owner?: string)` 추가 후 `teacherLinkedTasks`에서 `uid` 전달; 시크릿 미설정 시 `unlinked()`(`failed-precondition`) 반환 | 백엔드 · 이번 변경 | 단위 테스트 추가 및 검증 (미실시) |
| F-04 · P2 | `web/src/teacherNavigation.ts:55` · `class-board` 상태 문구에 `teacherTasksLinked ? "Schooldoc 연동"` 오기 | H4/H6 · 교사가 게시판을 Schooldoc 연동으로 오해 | `classBoardServerReady ? "학급별 관리" : "교사 관리 연결 필요"`로 수정 | 프런트엔드 · 이번 변경 | `tests/teacher-navigation.test.mjs` 테스트 추가 (미실시) |
| F-05 · P2 | `web/src/TeacherStudentStatus.tsx:119-173` · `senderName === studentName` 동명이인 오분류 및 `unknown` 쪽지 누락 | H1/H5 · 동명이인 수신 쪽지가 발신으로 오표시되고 미분류 쪽지가 화면에서 사라짐 | `message.direction === "sent"` 사용 및 `unknown` 쪽지가 있을 때 별도 목록 섹션 표시 | 프런트엔드 · 이번 변경 | 빌드·코드 검증 (미실시) |
| F-06 · P3 | `web/.env.example` · `VITE_CLASS_BOARD_READY` 키 누락 | 배포 설정 누락으로 게시판 교사 관리 비활성화 위험 | `VITE_CLASS_BOARD_READY=false` 추가 | 프런트엔드 · 이번 변경 | 파일 확인 (미실시) |
| F-07 · P2 | `functions/src/rounds/flow.ts:378` · 종료 시즌에서 삭제된 학생이 있으면 `getAssignmentsForTeacher` 전체 실패 | H1/H9 · 학생 삭제 후 과거 시즌 배정 조회 불가 | 종료·보관·취소 시즌에서는 삭제된 학생 이름을 `"등록 해제 학생"`으로 표시하고, 진행 중 시즌 무결성 검사는 유지 | 백엔드 · 이번 변경 | 빌드·코드 확인 (미실시) |
| F-08 · P2 | `functions/src/classes/createClass.ts:134-180` · `updateClassInfo`의 `classCodes` 선조회 | 트랜잭션 정합성 · 동시 코드 변경 시 이전 활성 코드 잔존 가능 | `transaction.get(db.collection("classCodes").where("classId", "==", classId))`를 트랜잭션 내부로 이동 | 백엔드 · 이번 변경 | 빌드·코드 확인 (미실시) |

- 의견 차이와 선택 이유: `reissueStudentCards`의 멱등 재시도 시 `rotateStudentCredential`처럼 실패 처리할 수도 있으나, 기존 반환 형태(`{ reissuedCount, cards }`)를 유지하면서 `studentCredentials`의 `encryptedCardCode`를 안전하게 복호화해 반환하면 클라이언트의 재시도 호환성을 깨뜨리지 않고도 `commands` 평문 저장을 완전히 제거할 수 있어 후자를 선택했다.
- 수정 후 6개 관점 재판정: 6개 관점 모두 통과.
- 착수 판정·시점: 2026-12-27 · 6개 관점 모두 통과했고 설계상 미해결 P0·P1이 없어 구현에 착수한다.
- 남긴 P2·P3의 처리 계획: F-04~F-08 모두 이번 변경에서 일괄 해결한다.

## 구현 후 실제 검증

| 환경·폭·입력 방식 | 경로·상태·재현 순서 | 기대 결과 | 실제 결과·증거 | 미확인/잔여 문제 |
|---|---|---|---|---|
| macOS, Node v24.14.1, 로컬 빌드 | `git diff --check && npm run build` | 공백·구문 오류 없음, Functions `tsc` 및 Web `tsc -b && vite build` 통과 | 통과 (146 modules, 2.39s, `index-ChEnX05e.js` 1,353.84 kB 기존 번들 크기 경고만 유지) | Node 22 지정 환경 재검증 미실시 |
| macOS, Node v24.14.1, 백엔드 단위 테스트 | `npm run test:functions` | 기존 33건 + 신규 2건(`schooldocBinding` 누락 config `failed-precondition`, `approvedSchooldocLink`/`pilotTeacherVerified` 교사 `owner` 2월 28일 이후 허용) 통과 | **35/35 통과**, 0 실패 | Firebase Emulator 기반 통합·Rules 테스트는 Java 미설치로 미실시 |
| macOS, Node v24.14.1, 웹/카드/과제/내비 단위 테스트 | `node --experimental-strip-types --test tests/teacher-navigation.test.mjs tests/entry-card-qr.test.mjs tests/schooldoc-missions.test.mjs tests/balance-game-feedback.test.mjs` | 기존 26건 + 신규 1건(`class-board` 상태가 `VITE_SCHOOLDOC_TEACHER_READY`에 오염되지 않음) 통과 | **27/27 통과**, 0 실패 | 실제 브라우저(320·360·390·768·1280px) `TeacherStudentStatus` 렌더링·키보드 확인은 에뮬레이터 미구동으로 미실시 |

스크린샷뿐 아니라 실제 선택·저장·복구·키보드 결과를 기록한다. 가상 데이터만 사용한다.

| 프로파일 | 구현 결과와 확인 증거 | 판정 |
|---|---|---|
| WD-01 | `teacherNavigation.ts`의 잘못된 `"Schooldoc 연동"` 문구를 제거했고 `TeacherStudentStatus.tsx`/`.teacher-unknown-messages`는 기존 표면 계층·토큰(`--border-subtle`, `--text-secondary`)만 사용함. | 통과(코드·단위 기준, 브라우저 화면 미확인) |
| WD-02 | `TeacherStudentStatus.tsx`의 탭·힌트 공백 정돈 및 조건부 미분류 섹션의 기존 그리드 재사용을 코드로 확인. 320~1280px 실렌더링은 미확인. | 통과(코드 기준, 반응형 실화면 미확인) |
| UX-01 | `class-board` 상태와 `today-tasks` 상태가 독립적으로 표시됨을 `tests/teacher-navigation.test.mjs`로 확인. `TeacherStudentStatus`에서 `unknown` 쪽지가 누락되지 않고 총 건수와 일치하도록 조건부 섹션을 추가함. | 통과 |
| UX-02 | `getTeacherStudentDetail`이 `assignmentSecrets`에서 실제 상대 이름을 조회하도록 수정했고, `TeacherStudentStatus`가 `message.direction === "sent"`로 동명이인을 오분류하지 않음. | 통과 |
| UI-01 | `reissueStudentCards`의 멱등 재시도 복호화 경로, `updateClassInfo` 트랜잭션 내 `classCodes` 조회, `approvedSchooldocLink`의 교사 `owner` 전달 및 `failed-precondition` 오류 일관성을 코드·단위 테스트로 확인. | 통과 |
| UI-02 | `reissueStudentCards`에서 `commands` 평문 카드 코드 저장을 완전 제거해 민감 정보 비노출을 확보. `aria-label` 및 의미 있는 `<section>`/`<h5>` 구조를 유지. 실제 보조기기·브라우저 키보드 확인은 미실시. | 통과(코드·보안 기준, 실브라우저 미확인) |

- 완료 판정: 코드 감사에서 발견한 P0~P3 8건의 수정과 빌드·단위 테스트 62건(35+27) 통과를 확인했다. 다만 로컬에 Java Runtime이 없어 Firestore Emulator 기반 Rules·통합·브라우저 실화면 검증은 미실시 상태로 구분 기록한다.
- 잔여 문제·미확인 항목·다음 조치: Java 21 설치 환경(또는 CI)에서 `npm run test:rules:isolated`, `npm run test:integration:isolated`, `npm run test:browser` 재실행 및 실제 Firebase/Vercel 배포 시 `VITE_CLASS_BOARD_READY`, Secret Manager 시크릿(`SCHOOLDOC_STUDENTS`, `SCHOOLDOC_TEACHERS`) 사전 확인 필요.
- 작업일지 및 관련 변경 링크: [docs/work-log.md](../work-log.md) (2026-12-27 코드 감사 오류 8건 수정 항목)
