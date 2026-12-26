# 교사·학생 계정 Functions API v0.2

클라이언트 호출은 `asia-northeast3`의 Firebase Callable Function을 사용한다. 신고 알림은 Firestore 생성 이벤트로 처리한다. App Check는 사용하지 않는다. 각 함수는 Firebase Auth·업무 권한을 검증하며, Firestore 쓰기는 이 함수들만 수행한다.

**서비스 경계:** 공통 학급/학생 자격과 개별 서비스의 실행 조건을 구분한다. 기존 `getStudentHome`의 optional `round`는 마니또 호환 문맥이며 통합 마을·오늘 할 일·비밀 우체통·자리바꾸기의 공통 진입 조건이 아니다. 학생 자격은 class/member/sessionVersion으로 확인한다. [상위 구조](class-platform-architecture.md)를 따르며 이 문구로 함수명/입출력/서버 권한을 변경하지 않는다.

## W04~W12 로컬 변경 · 2026-12-26

기준 커밋보다 호출 함수가 9개 늘어 총 76개다. 이와 별도로 알림 트리거 1개가 있다. 이 절은 로컬 계약이며 아래 이전 계약과 겹치는 부분에 우선한다.

- `getTeacherStatus(null)`은 유효한 Google 비학생 로그인에서 일반 교사를 즉시 `verified`로 등록한다. 시범에서는 승인 표시도 기록한다. 정지·명시적 대기·시범 승인 회수와 시스템 중지는 우회할 수 없다. 관리자 권한은 부여하지 않는다.
- 시범에서 `createClass` 결과는 `pendingApproval:true`를 포함한다. 승인 대기 중에는 `listClasses`의 `pendingClasses?: {classId,name,schoolYear}[]`에서만 보며 학생 등록이 차단된다.
- `getClassAccessInfo`는 시범 학급에 `allowedServices,selectedServices,serviceVersion`을 추가한다. `setClassServices({classId,selectedServices,serviceVersion})`는 세 값을 반환한다. 미승인 서비스는 `permission-denied`, 버전 충돌은 `aborted`, 진행 중인 마니또 끄기는 `failed-precondition`이다. 시범 학생의 해당 학년도 다음 해 2월 28일 종료 시각 이후 입장과 재접근을 막고 교사의 기록 접근은 유지한다.
- `createTeacherMail`의 사건 신고와 받은 쪽지에 대한 `createHelpRequest`는 신고와 함께 알림 한 건을 만든다. `notifyTeacherOnReport`는 발송 설정·담당자·미처리 상태·등록된 Google 주소를 확인한 뒤 중복 없이 발송 대기열에 넣는다. 메일 전송 실패와 신고 접수는 별개다.
- 시범 `loginStudent({classCode,cardCode,pilotVersion:"v1"})`은 버전이 맞을 때만 버전이 포함된 Custom Token을 발급한다. 미승인·오래된 입장 요청은 `unauthenticated`다. 기존 토큰으로 시범 학급에 복귀하거나 과거 웹이 버전을 빼고 홈을 요청하면 `permission-denied`다. 버전은 호환성 표시이며 교사·학급·학생 자격 검사를 대체하지 않는다.
- `listClasses(null)`은 기존 `classes` 외에 시범을 중지한 담당 학급이 있으면 `reportClasses?: {classId, name, schoolYear}[]`를 반환한다. 승인된 담당 교사가 기존 신고를 처리하기 위한 목록이다. 중지 학급의 학급 코드·학생 수를 제공하지 않으며 일반 학급 접근 권한을 부여하지 않는다. 교사 계정 자체가 정지되면 이 경로도 차단한다.
- 시범 학급의 `getStudentHome({pilotVersion:"v1"})`은 표시 이름·학급명·학년군·회차에 학생 화면에서 열 수 있는 `services` 배열을 추가한다. 명시적 가상 개발 모드에서 시범 미지정 학급은 이전 입력과 출력을 허용한다. 마니또 미허용 시 `round: null`이다. `loginStudent`는 입장 자격이 없을 때 일반 인증 실패를 반환한다. 기존 학생 세션과 교사 호출은 승인·소속·서비스가 맞지 않으면 `permission-denied`다. 학급 중지 중에도 교사 자격을 유지한 승인 담당자는 기존 사건 신고에 한해 `listTeacherMail`, `getTeacherMail`, `resolveTeacherMail`을 사용할 수 있다. 새 신고와 일반 편지에는 적용하지 않는다.
- 학생의 `listMyTeacherMail({cursor?})`은 최대 20건의 `items`와 `nextCursor`를 반환한다. 학생은 종류·시각·접수와 처리 여부를 확인한다. 교사 메모와 원문은 응답에서 제외한다.
- `getTeacherClassBoard({classId})` → `{version,draftText,postedText}`. `updateClassNotice({classId,action,version,requestId,text?})` → `{version,action}`. `save`는 초안만, `publish`는 초안과 공개본, `unpublish`는 공개본만 변경한다. 저장·게시 시 링크와 태그가 없는 1~140자를 받는다. `getStudentClassNotice(null)` → `{postedText}`이며 게시물이 없으면 null이다. 입력 오류는 `invalid-argument`, 버전 충돌은 `failed-precondition`이다.
- `getTeacherBalanceGame({classId})` → `{gameId,state,participantCount,completedCount,activeCount,rosterChanged,rosterVersion,canPrepare}`. `prepareBalanceGame({classId,previousGameId,rosterVersion,requestId})` → `{gameId,participantCount}`. 최초에는 이전 ID가 null이다. 기존 활동·명부 버전 불일치, 진행 중 임의 재시작, 보존 자료 불일치는 `failed-precondition`이다. 재시도는 같은 요청 ID를 쓴다.
- `getStudentBalanceGame({})`에 `gameId`를 추가했다. `submitBalanceGameChoices({gameId,choices})`와 `retryStudentBalanceMatching({gameId})`는 새 활동과 이전 요청을 구분한다. ID 생략은 기존 `current`만 허용한다. 질문 탐색만 가능하면 ID가 null이다. 계산 실패 시 응답을 유지하고 실패 또는 생성 시작 후 3분 초과 시만 재시도한다. 공개 진행 문서에서 완료자 이름과 수를 구독한다. 시범에서는 `balance` 권한과 명부를 계산 전과 확정 전에 검사한다. 자체 계산이라 외부 전송 권한이 필요 없다.
- `teacherDemoTasks({classId,task?})` → `{tasks}`는 demo-manitto 에뮬레이터 전용이다. `task`에 UUID `id`, 제목 1~100자, 설명 0~1,000자, 날짜 `dueDate`, 버전 `version`을 보낸다. 최초 버전은 0이며 수정 충돌은 `aborted`, 60개 초과는 `resource-exhausted`다. `studentTasks({missionId?,status?})`는 인증된 학급과 학생 UID로 연결한다. 구형 `identity`가 있으면 명부와 일치해야 한다. 완료·취소는 `reported`와 `unmarked`다. 응답은 `{kind:"demo",view}` 또는 `{kind:"linked",view}`이고 연결 코드와 토큰은 주지 않는다.
- `teacherLinkedTasks({classId,task?,boardVersion?})`는 `{tasks,boardVersion,savedId?}`를 반환한다. 새 과제는 `version:0`, 수정은 `version:1`로 구분하고 쓰기에 조회한 원본 버전이 필요하다. 충돌은 `aborted`, 접근 거절은 `permission-denied`, 연결 미확인은 `failed-precondition`, 통신 실패는 `unavailable`이다. [연결 조건](today-tasks-integration-plan.md)을 따른다.

## 공통 규칙

- 교사 전용 함수와 `getTeacherStatus`는 Firebase ID Token의 `firebase.sign_in_provider == "google.com"`을 요구한다. 비 Google 인증은 교사 문서 생성·자동 확인 전에 `permission-denied`로 거절한다. 학생의 카드 로그인과 Custom Token 검증 경로는 별도다. 이 보강의 로컬 검증·배포 상태는 작업일지를 따른다.
- `requestId`는 클라이언트가 한 사용자 행동마다 생성하는 8~64자의 영문·숫자·`_`·`-` 문자열이다.
- 같은 `requestId`를 네트워크 재시도로 다시 보내도 학급이나 학생이 중복 생성되지 않는다.
- 신규·재발급 카드 코드는 검증용 해시와 별도로 AES-256-GCM 암호문으로 서버 전용 `studentCredentials`에 보관한다. `CARD_PRINT_KEY`는 Firebase Secret Manager에서 관련 함수에만 바인딩하며 Firestore 직접 읽기는 모든 클라이언트에 금지한다.
- 담당 교사는 감사 기록을 남기는 `getPrintableCards`로 입장 가능한 학생의 코드를 명단에서 확인하고 카드를 다시 출력할 수 있다. 기존 암호문이 없는 카드는 원문 복원이 불가능하므로 명시적 확인 뒤 `reissueMissingCards`로 교체한다. 브라우저 메모리의 목록 코드는 페이지 이탈·탭 비활성·5분 경과 시 제거한다.
- 학생 카드 재발급은 `sessionVersion`을 올려 기존 로그인 세션도 즉시 읽기 권한을 잃게 한다.
- 재시도 명령은 작업 종류·요청자·정규화한 입력의 fingerprint가 같을 때만 같은 `requestId`를 인정한다. 다른 입력 또는 다른 명령으로 재사용하면 `already-exists`다.
- 업무 재시도에는 같은 `requestId`를 사용한다. App Check 토큰은 요구하지 않는다.

## 교사에게 보내는 비밀 우체통 · 2026-10-30 로컬 구현

2026-10-30 배포 전 함수 메타데이터 확인에서 아래 새5함수는 개발 클라우드에 없었다. 웹 공개본은 공통 준비 상수로 접수·조회 컴포넌트를 보류하며 준비 안내를 표시한다. 아래 계약은 로컬 구현이며 현재 클라우드 제공 완료를 뜻하지 않는다. 실제 배포에는 미처리 신고의 공개 차단 등 안전 의존성도 함께 검증해야 한다.

마니또 친구 쪽지와 별도인 학급 단위 기능이다. 회차가 없어도 유효한 학생 카드로 제출한다. 클라우드 배포 여부는 작업일지를 따른다.

| 함수 | 입력 | 출력·권한 |
|---|---|---|
| `createTeacherMail` | `{kind:"letter",letter:{subject?,body},requestId}` 또는 `{kind:"report",report:{relatedStudents?,occurredAt?,location?,incident,reason?,witnesses?,feelings?,desiredAction?,neededHelp?},requestId}` | `{mailId,status:"received"}`. 학생 토큰의 학급·본인·현재 sessionVersion을 검증하고 담당 교사 수신함에만 저장. 수신자/다른 학급 ID를 입력받지 않음. 같은 내용·요청ID 재시도는 단일 접수 |
| `listMyTeacherMail` | `null` 또는 `{cursor?}` | `{items:[{mailId,kind,status,createdAt,resolvedAt?}],nextCursor}`. 본인 영수증만 최신20건, 원문/제목/관련 학생 이름/교사 내부 처리기록 없음 |
| `listTeacherMail` | `{classId,kind:"letter"\|"report",status:"received"\|"resolved",cursor?}` | `{items:[{mailId,kind,status,studentName,createdAt,resolvedAt?}],nextCursor}`. 담당 교사·활성 학급 검증 후 감사된 요약20건. 원문·제목 미노출 |
| `getTeacherMail` | `{classId,mailId}` | 위 요약과 `letter` 또는 `report`, 처리 후 `resolution` 반환. 담당 교사만 감사 조회. 읽기만으로 처리 완료 상태를 변경하지 않음 |
| `resolveTeacherMail` | `{classId,mailId,resolution,requestId}` | `{mailId,status:"resolved"}`. 내부 처리기록 필수1~1000자. 담당교사/상태 재검증, 멱등 완료·학생 영수증 상태 갱신·감사 기록 |

- `subject` 최대80자, `body` 필수1~4000자, `incident` 필수1~6000자. 문단/줄바꿈은 보존하고 NFC·CRLF 정규화/양끝 공백 제거를 적용한다.
- `relatedStudents`는 자유입력 이름 배열 최대40명/각80자. 다른 학생 명부를 제공하지 않는다. `occurredAt`/`location` 최대200자, `reason`/`feelings`/`desiredAction`/`neededHelp` 최대1000자. 사건 설명 외에는 모름을 빈 값으로 허용한다.
- `witnesses`는 최대40개의 `{name,otherClass:boolean,className?}`. 이름80자, 다른반이면 반80자 필수. 학생이 기록한 내용이며 확인된 사실/명부 매칭 결과로 표현하지 않는다.
- `cursor`는 직전 페이지의 마지막 mailId이며 서버에서 해당 목록에 속하는지 확인한다. `nextCursor:null`이면 다음 목록이 없다. 시각은 서버가 기록한 ISO 문자열이다. 사건 시점은 학생이 아는 자유 문장이다.
- 모든 신규 경로의 클라이언트 Firestore 직접 접근은 거절한다. 원문·이름을 로그/URL/감사 이벤트 본문에 넣지 않는다. 학급의 미처리 신고가 있으면 `revealRound`는 `failed-precondition`으로 공개를 막는다.

## `createClass`

확인된 교사만 호출한다. `classCode`를 생략하면 6자리 영문·숫자 난수가 자동 생성되며, 지정 시 4~12자 영문·숫자 중복 검사를 거쳐 등록한다.

```ts
request: {
  name: string;                         // 1~40자
  schoolYear: number;                   // 현재 연도 ±1
  gradeBand: "lower" | "middle" | "upper";
  classCode?: string;                   // 4~12자 영문 대소문자·숫자 (선택)
  requestId: string;
}
response: {
  classId: string;
  classCode: string;                    // 확정된 4~12자 학급 코드
}
```

## `registerStudents`

담당 교사가 학급에 학생 1~40명을 추가한다. 학급 전체 최대 인원도 40명이다. 동일 이름은 허용하며 UID로 구분한다. 신규 카드는 4자리 영문·숫자 난수(`cardCode`)로 발급된다.

```ts
request: {
  classId: string;
  displayNames: string[];
  requestId: string;
}
response: {
  students: Array<{
    studentUid: string;
    displayName: string;
    cardCode: string;                   // 4자리 영문·숫자 난수 (최초 성공 응답에서만 제공)
  }>;
  requiresCredentialRotation: boolean; // 재시도 응답이면 true
}
```

`scrypt` 해시는 메모리 사용 급증을 막기 위해 학생별로 순차 처리한다.
재시도 시 학급 소유권을 다시 확인한다. 같은 명령의 응답을 잃은 경우 등록 학생 ID와 이름을 반환하되 카드 원문은 반환하지 않고 `requiresCredentialRotation: true`로 안내한다. 등록된 새 카드는 `getPrintableCards`로 재조회할 수 있다.

## `loginStudent`

로그인 전 학생이 호출한다. 오류는 학급·학생 존재 여부를 구분하지 않는 공통 메시지로 반환한다. 알려진 카드의 비밀번호가 5회 틀리면 15분간 잠근다. 신규 4자리 카드(`XXXX`)와 기존 12자리 카드(`XXXX-YYYYYYYY`)를 모두 지원한다.

```ts
request: {
  classCode: string; // 4~12자 영문·숫자
  cardCode: string;  // 4자리(신규) 또는 12자리(기존) 영문·숫자
  pilotVersion?: "v1"; // 시범 학급은 필수
}
response: {
  customToken: string;
  classId: string;
}
```

웹 클라이언트는 받은 토큰을 `signInWithCustomToken`에 전달하고 공용기기에서는 세션 지속성을 사용한다.
비밀 코드 검증 뒤 자격·명부·학급 상태를 트랜잭션에서 다시 확인한다. 재발급이 겹치면 이전 카드로 새 세션 버전의 토큰을 만들지 않는다.

## `rotateStudentCredential`

담당 교사가 분실·노출된 학생 카드를 교체한다. 교체된 카드는 `getPrintableCards`로 재조회할 수 있다. 같은 요청의 응답을 잃은 경우 해당 함수로 출력하고, 같은 `requestId`의 재발급 호출은 거절한다.

```ts
request: {
  classId: string;
  studentUid: string;
  requestId: string;
}
response: {
  studentUid: string;
  cardCode: string;
}
```

## 교사 계정 준비

Google 로그인한 비학생 계정에 대해 다음 두 값을 확인한다. 열린 시범과 명시적 가상 개발 설정에서 일반 교사 가입을 자동 승인한다. 시범에서는 별도로 `teachers/{uid}.pilotApproved == true`가 필요하며 해당 학급·기능의 자격도 다시 확인한다.

1. Auth Custom Claims: `role: "teacher"`, `teacherVerified: true`
2. `teachers/{uid}`: `verificationStatus: "verified"`

운영자가 `scripts/manage-teacher.mjs`로 계정을 `suspended`로 중지하면 모든 학급·학생 관리 함수와 Firestore 읽기가 즉시 거절된다.

## D1 추가 함수

모두 `asia-northeast3`의 Callable Function이다. 아래 추가 함수는 로컬 코드와 Emulator에서 구현·검증했고 Firebase 개발 프로젝트 `manito-938cc`에 배포했다.

| 함수 | 요청 | 응답 | 권한·오류 |
|---|---|---|---|
| `getTeacherStatus` | `null` | `{status:"pending"\|"verified"\|"suspended", displayName}` | Google 교사 계정과 현재 승인 상태 확인. 시범에서는 별도 승인이 없으면 대기 |
| `listClasses` | `null` | `{classes:[{classId,classCode,name,schoolYear,gradeBand,memberCount}],reportClasses?}` | 승인된 담당 학급과 중지 중 신고 처리용 최소 목록을 구분 |
| `getClassAccessInfo` | `{ classId }` | `{ classId, classCode, name, schoolYear, gradeBand, memberCount }` | 담당 교사만 학급 코드를 재조회. 다른 학급은 `permission-denied` |
| `getStudentHome` | `{pilotVersion:"v1"}`, 미지정 가상 학급은 `null`도 가능 | `{displayName,className,gradeBand,services?,round:null\|{roundId,title,status}}` | 학생 토큰·버전·소속 확인. 회차가 없거나 마니또 미허용이면 `round: null`. 배정과 타인 명부는 제외 |
| `setStudentAccess` | `{ classId, studentUid, status: "active" \| "blocked", requestId }` | `{ studentUid, status }` | 담당 교사만 변경, 세션 버전 증가, 감사 기록. 같은 요청 재시도는 동일 결과 |

`scripts/manage-teacher.mjs`는 Callable이 아닌 신뢰된 관리자 실행 환경의 도구다. ADC의 Firebase Auth·Firestore 관리 권한이 있는 운영자만 사용한다. `--project=manito-938cc --uid=... --status=verified|suspended --operator=...`를 명시해 교사 계정을 중지(`suspended`)하거나 복구(`verified`)할 수 있으며, 실행 감사 기록은 `operatorAuditLogs`에 남긴다.

## D2~D5 시즌·활동 API (2026-09-28 개발 배포)

아래 함수는 로컬 코드와 `demo-manitto` 에뮬레이터의 가상 학급 두 회차에서 검증하고 개발 Firebase `manito-938cc`에 배포했다. 클라우드 로그인 전체 흐름 검증은 별도다. 모든 교사용 함수는 확인된 교사와 담당 학급을 검사한다. 학생용 함수는 Custom Token의 `classId`, `memberId`, `sessionVersion`, 활성 참여와 회차 상태를 검사한다.

| 함수 | 주요 입력 | 반환·상태 제한 |
|---|---|---|
| `listRounds` | `{classId}` | 회차 목록과 명부. 담당 교사만 |
| `getRoundSettingsForTeacher` | `{classId,roundId}` | 참가 UID·제외 관계·미션·수업일. 감사 기록 |
| `createRound` | `{classId,title,startsAt,endsAt,activityDates,participantIds,excludedPairs,allowFreeTextMessages,missionIds,requestId}` | `{roundId}`. 4~40명, 서로 다른 수업일 3~20개, 기간 30일 이내, 명단 활성 상태 |
| `updateRound` | 위 필드와 `roundId` | 초안·준비 완료 상태만 수정, `rosterVersion` 증가·준비 상태 해제 |
| `prepareRound` | `{classId,roundId}` | 배정 가능성·참가 상태·미션 검증 뒤 `{status:"ready",rosterVersion}` |
| `startRound` | `{classId,roundId,rosterVersion,requestId}` | 학급 잠금과 배정 전체를 단일 트랜잭션으로 확정. 활성 회차 중복 시작 거절 |
| `changeRoundStatus` | `{classId,roundId,action,requestId}` | `pause`, `resume`, `end`, `cancel`, `archive` 전이. `resume`은 종료 전만 |
| `deleteRound` | `{classId,roundId,requestId}` | 담당 교사가 회차(진행 중 포함)를 즉시 중지하고 회차 문서·하위 컬렉션·설정(`roundSettings`)을 완전 삭제. 활성 회차일 경우 `activeRoundId` 해제 및 해당 회차로 추가된 `pairHistory` 차감/정리, 감사 기록 및 멱등 처리 |
| `extendRound` | `{classId,roundId,endsAt,activityDates,requestId}` | 종료 시각 전 일시정지 회차만 기간 연장. 기존 수업일 유지, 전체 기간 30일 이내 |
| `stopRoundParticipation` | `{classId,roundId,studentUid,requestId}` | 학생 제출·공개 차단, 감사 기록 |
| `getAssignmentsForTeacher` | `{classId,roundId}` | `{participantCount,assignments:[{giverUid,giverName,receiverUid,receiverName}]}`. 담당 교사 열람마다 감사. 확정 참가자 모두가 서로 다른 한 명을 맡고 서로 다른 한 명에게 맡겨지는지 검증하며 누락·중복·자기 배정·명단 불일치면 `failed-precondition` |
| `getMissionCatalog` | `{classId,gradeBand}` | 담당 학급의 학년군별 4개 카테고리×10개 기본 미션과 학급 전용 미션 |
| `createCustomMission` | `{classId,text,requestId}` | 담당 교사가 학급 미션을 100자 이내로 추가. 학급당 최대 40개, 멱등 처리 |
| `updateCustomMission` | `{classId,missionId,text,requestId}` | 담당 교사가 학급 전용 미션(`custom_*`) 문구를 1~100자로 수정. 감사 기록 및 멱등 처리 |
| `deleteCustomMission` | `{classId,missionId,requestId}` | 담당 교사가 학급 전용 미션(`custom_*`)을 삭제하고 `draft`·`ready` 회차 설정의 `missionIds`에서 제거하며 `customMissionCount`를 차감 |
| `updateClassInfo` | `{classId,name,schoolYear,gradeBand,classCode?,requestId}` | 담당 교사가 학급 기본 정보(이름·학년도·학년군·학급 코드)를 수정. 중복 학급 코드 검사, 기존 코드 정리, 감사 기록 및 멱등 처리 |
| `updateStudentName` | `{classId,studentUid,displayName,requestId}` | 담당 교사가 학생 표시 이름을 수정하고 진행·준비 회차의 `participants` 표시 이름도 함께 동기화 |
| `removeStudentMember` | `{classId,studentUid,requestId}` | 진행 중 회차에 참여 중이지 않은 학생을 명부에서 제거하고 카드 자격과 조회 키를 삭제한다. 준비 회차 설정을 갱신하고 `memberCount`를 차감한다. [이 함수](../functions/src/students/setStudentAccess.ts)는 Auth 계정과 과거 회차 기록을 삭제하지 않는다. |
| `getRoundReflectionsForTeacher` | `{classId,roundId}` | `revealed`·`archived` 회차에서 참가 학생별 챙긴 친구·마니또·보낸 감사 인사·받은 감사 인사·활동 소감을 일괄 조회. 열람 감사 기록 |
| `getStudentActivity` | `null` 또는 `{roundId}` | 현재 또는 본인의 지난 회차 미션·받은 쪽지·보낸 쪽지 상태·도움 요청 상태. 관계 이름은 `revealed`·`archived`에서만 반환하며 그 전에는 `targetDisplayName`·`incomingDisplayName` 모두 `null`. 한국 날짜 `koreaDate`, 시즌 날짜 `startsOn`·`endsOn`, 당일 발송 가능 여부 `canSendMessage`, 다음 수업일 `nextActivityDate`, 저장된 `reflectionText`, 감사 전송 여부 `thankYouSent` 포함. `missions[]`에 공개 범주 `category`를, `missionSummary`에 본인 현재 유효 미션의 `done`·`todo`·`skipped`·`total` 수를 반환한다. `replaced` 원본은 요약에서 제외한다. 유효한 개인 선택 `focusMissionId`는 본인에게만 반환한다. 구 시즌의 불명 범주는 `기타 미션`이다. `inbox[]`·`sent[]`에는 본인 사본의 답장 체인을 따라 정한 `conversation:"caredFor"\|"carer"\|"unknown"`과 정확한 시각을 노출하지 않는 합산 정렬 번호 `sequence`를 추가한다. 발신자·수신자 UID와 공개 전 이름은 반환하지 않는다. |
| `listStudentRounds` | `null` | 본인이 참가한 공개 완료·보관 회차의 ID·제목·상태만 조회 |
| `setMissionStatus` | `{missionId,status:"done"\|"skipped"}` | 진행 중 회차에서 본인 미션 변경 |
| `setStudentMissionFocus` | `{roundId,missionId:string\|null,requestId}` | 본인 현재 유효 `todo` 미션을 ‘이번에 해볼 미션’으로 선택하거나 해제. 완료·쉬기·교체 시 선택을 해제한다. 참가 자격·활성 시즌·카드 세션을 검사하고 요청 ID로 멱등 처리 |
| `getStudentCommunity` | `{roundId?}` | 본인 참여 시즌의 `contentOnly` 상태, 검토된 배려 예시 최대 2개, 게시된 교사 안내·게시 시각만 반환. 학급 합계·학생별 기록·초안·비공개 사유는 반환하지 않음 |
| `getTeacherCommunity` | `{classId,roundId}` | 담당 교사의 시즌별 안내 초안·게시본·게시 시각 조회 |
| `updateRoundCommunity` | `{classId,roundId,action:"save"\|"publish"\|"unpublish",text?,requestId}` | 담당 교사가 140자 이하 링크·HTML 없는 평문 초안을 저장하고, 저장된 초안만 게시하거나 게시본을 내림. 취소·보관 시즌 변경 거절, 요청 ID 멱등 처리·감사 기록. 숫자 공개 설정은 제공하지 않음 |
| `replaceMission` | `{missionId,requestId}` | 같은 학년군의 미사용 미션으로 교체, 연속 2회 한도 |
| `sendMessage` | `{kind:"preset"\|"free",text,replyToMessageId?,requestId}` | 첫 쪽지는 서버 배정 상대, 답장은 실제 받은 쪽지의 발신자에게만 즉시 전달. 수업일 학생당 10건, 자유 입력 200자 |
| `reviewMessage` | `{classId,roundId,messageId,decision:"approve"\|"reject",requestId}` | 변경 전 접수된 `pending` 자유 쪽지의 호환용 처리, 감사 기록 |
| `hideMessage` | `{messageId}` | 수신자 본인 쪽지 숨김 |
| `reactToMessage` | `{messageId,requestId}` | 수신자 본인이 전달된 쪽지에 한 번만 `고마워요` 반응. 중복 반응 거절 |
| `createHelpRequest` | `{roundId?,category,note?,messageId?,requestId}` | 현재 또는 지난 회차의 본인 도움 요청. `messageId`는 본인 수신함 항목만 |
| `resolveHelpRequest` | `{classId,roundId,helpId,resolution,requestId}` | 교사 처리, 감사 기록 |
| `getTeacherRoundOverview` | `{classId,roundId,summaryOnly?:boolean}` | 기본 조회는 도움 요청·대기 쪽지의 비공개 상세와 참가 상태·일정, 감사 기록. `summaryOnly:true`는 원문·이름 없이 `helpCount`, `pendingMessageCount`, `participantCount`, `activityDates`만 반환 |
| `getTeacherStudentStatus` | `{classId,roundId}` | 담당 교사에게 해당 시즌 참가자별 표시 이름·참여 상태·현재 유효 미션의 완료/전체 수·실제 발송 쪽지 수를 명부순으로 반환. 쪽지 원문 없이 감사 기록 |
| `getTeacherStudentDetail` | `{classId,roundId,studentUid}` | 담당 교사와 시즌 참가자를 재검증하고 그 학생의 현재 유효 미션 상태 및 직접 보낸/받은 시즌 쪽지 원문 전체를 최신순으로 반환. 감사 인사 포함. 민감 열람마다 감사 기록, 타 교사·학생·비참가자 거절 |
| `getMessageForReview` | `{classId,roundId,messageId}` | 담당 교사의 안전 대응용 발신자·원문 열람. 매번 감사 기록 |
| `listTeacherMessages` | `{classId,roundId,cursor?}` | 최신순 50건의 발신·수신자와 상태, `nextCursor`. 원문은 미포함, 조회 감사 |
| `moderateMessage` | `{classId,roundId,messageId,requestId}` | 담당 교사가 전달된 쪽지를 수신 화면에서 숨기고 답장 차단, 감사·멱등 처리 |
| `revealRound` | `{classId,roundId,requestId}` | 공개 대기·미처리 도움/쪽지 0건일 때 활성 관계만 공개 |
| `sendThankYou` | `{text,requestId}` | 공개 후 준비된 감사 문구 1건 |
| `saveReflection` | `{text}` | 공개 후 본인 돌아보기 최대 300자 |
| `copyRoundSettings` | `{classId,sourceRoundId,title,startsAt,endsAt,requestId}` | 종료 회차에서 설정만 새 초안으로 복사. 새 수업일 확인·저장 필요 |
| `deleteClassData` | `{classId,requestId}` | 모든 회차 종료 후 학급 소유 교사만. 재시도 가능한 삭제 작업으로 학급 하위 문서, 카드 자격, 코드 조회, 학생 Auth 계정을 삭제 |
| `createRightsRequest` | `{kind:"access"\|"correction"\|"deletion",note?,requestId}` | 학생 본인의 열람·정정·삭제 요청 접수. 동일 요청은 멱등 처리 |
| `listMyRightsRequests` | `null` | 학생 본인이 접수한 요청의 종류·상태만 조회 |
| `getRightsRequestsForTeacher` | `{classId}` | 담당 교사가 요청 원문과 학생 이름을 비공개 조회. 매번 감사 기록 |

`excludedPairs` 요청은 `[[studentUid,studentUid], ...]`, 저장값은 Firestore 중첩 배열 제한에 맞춘 `[{a,b}, ...]`다. 새 시즌의 `missionIds`는 서로 다른 1~80개를 선택한다. 이전 클라이언트·저장 초안의 빈 배열은 기본 3개로 시작하는 호환 경로다. 학급 전용 미션 ID는 해당 학급의 서버 전용 문서에 실제로 존재해야 준비·시작할 수 있다. 시작 때 선택 ID·원문을 `round.missionPlan`에 고정하고 학생별 완료·쉬기·교체는 필요할 때만 미션 문서에 기록한다. 이전 시즌의 학생별 미션 문서는 그대로 지원한다. 학생에게 내려주는 쪽지에는 발신 UID와 원본 작성 시각을 넣지 않는다. `failed-precondition`은 시즌 상태·수업일·일일 한도·제외 조건·미처리 안전 사안에 사용하고, 소속·세션·교사 권한 위반은 `permission-denied`다.

## 카드 재출력 API (2026-09-27)

| 함수 | 요청 | 응답 | 권한·상태 |
|---|---|---|---|
| `getPrintableCards` | `{classId,studentUids:string[]}` (1~40명, 중복 없음) | `{cards:[{studentUid,displayName,cardCode}],missingStudentUids:string[]}` | 확인된 담당 교사, 활성 학생과 자격·세션 버전 일치. 기존 코드가 복원되지 않는 학생은 `missingStudentUids`에 넣고 나머지 카드 코드는 반환한다. 모든 요청을 감사 기록 |
| `reissueMissingCards` | `{classId,studentUids:string[],requestId}` (1~40명, 중복 없음) | `{studentUids}` | 확인된 담당 교사만. 암호문이 없는 기존 카드만 원자적으로 교체하고 `sessionVersion` 증가·기존 조회 키 삭제·감사 기록. 동일 요청 재시도는 중복 재발급 없음 |

카드 코드는 HTTPS Callable 응답, 교사 카드 명단의 일시적 DOM, 인쇄 DOM에서만 다루며 URL·분석·오류 로그·영구 브라우저 저장소에 넣지 않는다. 교사 화면은 페이지 이탈·탭 비활성·5분 경과 시 코드를 가린다. 비밀 키를 잃으면 암호문을 복원할 수 없으므로 개발/운영 프로젝트별 Secret Manager 접근·백업 정책이 필요하다. 기존 카드 재발급은 이전 카드와 로그인 세션을 무효화한다.

교사 시즌 날짜 화면은 한국 날짜의 시작일 00:00과 종료일 23:59:59.999를 각각 ISO 시각으로 변환해 기존 `startsAt`·`endsAt` 필드에 전달한다. 5/10/15/20일 빠른 선택은 시작일을 포함한 달력 일수이며, 월~금 수업일을 자동 제안한다. 서버는 시각을 기준으로 시작·종료 상태를 판정한다.
`startRound`는 서버 시각이 `startsAt`보다 이르면 `failed-precondition`으로 거절한다. 시작일 전에 배정·학생 화면이 공개되지 않는다.

권리 요청은 현재 접수와 비공개 조회까지만 구현했다. 본인 확인, 처리 기한, 개별 정정·삭제 및 백업 처리 절차는 운영 정책 확정 전이다. `deleteClassData`는 학급 전체 삭제를 검증하는 개발 기능이며 실제 학생 운영에 대한 법적 준비 완료를 뜻하지 않는다.

## 자리바꾸기 API (2026-10-30)

| 함수 | 요청 | 응답·제한 |
|---|---|---|
| `getStudentBalanceGame` | `{}` (`roundId` 구입력은 범위 결정에 사용하지 않음) | 검증한 본인 학급의 질문10개·준비상태·본인응답·공개진행수·본인짝만 반환 |
| `submitBalanceGameChoices` | `{gameId,choices:Choice[10]}` | `Choice`는 `A`/`B`. 본인 최초응답만 저장하고 전원 제출 뒤 서버에서 자체 매칭 시작 |
| `retryStudentBalanceMatching` | `{gameId}` | 전원 제출 뒤 실패 또는3분 이상 지난 생성만 재시도하며 한 시도만 허용 |

자리바꾸기는 마니또 회차/기간과 독립적인 학급 활동이다. 기존 활성 학생 카드 검증 뒤 본인 토큰의 `classId`만 사용하며, 클라이언트가 학급이나 수신자를 지정하지 못한다. 첫 조회에서 활성 학급 명부2~40명 짝수를 서버에서 고정한다. 명부 부족·홀수·시작 후 변경이어도 질문10개는 반환하지만 `gameId:null`, `canSubmit:false`, `availabilityMessage`, `progress:null`로 준비불가를 알리고 제출/짝 확정은 차단한다. 정상 응답은 `gameId:'current'`, `canSubmit`, `availabilityMessage:null`, `progress:{completedCount,participantCount}`를 포함한다. 상태는 `collecting|matching|complete|failed`다.

실시간 경로는 학급 직속 `classes/{classId}/balanceGamePublic/progress`다. 완료한 이름·완료수·참가수·단계만 담고, 현재 카드 자격을 가진 고정 명부 참가자만 읽는다. 원문 선택·UID별짝·전체명부는 `classes/{classId}/balanceGameSecrets/current`와 `submissions`에 서버전용으로 보관한다. Callable은 본인 저장선택과 본인 상대 이름만 반환한다. 구 round 아래 자리바꾸기 기록은 이동·복사·삭제하지 않는다.

카드·학급 상태와 명부를 초기화·제출·재시도 트랜잭션에서 검사한다. 마지막 제출에서 단일 계산 시도를 시작한다. 활동별 임의 ID로 가능한 모든 쌍의 가중치를 1에 선택 일치 수를 더한 값으로 두고 최대 가중치 매칭을 구한다. 자기 자신·중복·누락·명부 밖의 ID·점수 오류를 거절한다. 확정 전 시도 ID와 명부를 다시 대조하고 감사 기록을 남긴다. 새 활동은 교사가 시작하며 이전 응답과 결과를 보관한다.

[2026-10-30 외부 매칭 시험](design-reviews/2026-10-30-balance-live-ai-e2e.md)은 이전 배포 이력이다. 로컬 변경에는 외부 AI 호출과 해당 키가 필요 없다.
