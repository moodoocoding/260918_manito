# 우리 반으로, 같이 떠나요

교사가 학급과 입장 카드를 한 번 준비하면 학생이 같은 계정으로 여러 활동에 참여하는 초등학교용 웹앱이다. 마니또 시즌이 없어도 학생은 도트 마을에 입장할 수 있다.

**운영 결정 반영** · [1~29번 답변과 적용 범위](docs/operating-decisions.md)에 따라 교사 Google 즉시 가입, 시범 학급별 서비스 선택, 2월 28일 이용 종료, 유휴 세션 유지, 자리바꾸기 자체 계산, 신고 알림 준비와 Schooldoc 연결 코드를 반영했다. [검토 기록](docs/design-reviews/2026-12-26-operator-decisions.md)에서 확인 범위를 볼 수 있다. 실제 메일 발송·외부 원본 연결·개인별 자동 파기와 변경된 Firebase 백엔드 배포가 남아 있다.

**운영 결정 전 W01~W12 로컬 검증** · 가상 학급 기준 32개 중 31개 조건을 확인했다. 남은 항목은 [개인정보 처리방침 초안](docs/privacy-policy-draft.md)의 책임자 확정이다. 실제 학생 도입, 외부 서비스 이용과 배포는 별도다.

[제품 요구사항서](docs/prd.md)에서 충족한 조건과 남은 조건을 구분했다. [개발 워크플로우](docs/workflow.md)에 재실행 방법, [작업일지](docs/work-log.md)에 가상 학급 결과를 기록했다.

## 개발 현황

[개발 요약](worklog.md) · [변경 전 기준 코드 `edd074e`](https://github.com/moodoocoding/260918_manito/commit/edd074eb1a122307cf2dda0ec711b9068e33064f) · [웹 열기](https://manito-one-blond.vercel.app/) · [작업일지](docs/work-log.md) · [이전 자료](docs/archive/README.md)

아래는 저장소 코드와 가상 학급에서 확인한 범위다. 웹과 Firebase 배포 상태는 따로 확인해야 한다.

| 영역 | 구현 및 검증 범위 | 남은 작업과 제약 |
|---|---|---|
| [학급과 입장 카드](tests/functions.integration.test.mjs) | 담당 교사의 명부 등록·인쇄·재발급·차단, 기존 학생 재입장, 다른 학급 접근 차단, 공용 기기 계정 전환을 검증했다. | 실제 시범 담당자 승인과 개발·운영 환경 분리가 필요하다. |
| [우리 반 마니또](tests/rounds.integration.test.mjs) | 두 시즌과 40명 매칭, 도움·대기 쪽지·신고 처리 전 공개 차단, 공개 후 이름 가림, 중단 관계 제외를 확인했다. | Windows Chrome·NVDA에서 입장부터 종료까지 검증했다. 실물 모바일 기기 확인이 남았다. |
| [오늘 할 일](docs/today-tasks-integration-plan.md) | 가상 원본에서 교사 과제 등록·수정, 학생 완료·취소와 재조회를 확인했다. 외부 연결은 서버에서 학급과 명부 일치를 확인한다. | 기존 한 학급의 [10월 조회 기록](docs/design-reviews/2026-10-30-today-tasks-live-verification.md)은 새 연결 방식의 검증에 포함하지 않는다. 실제 연결 설정과 교사 쓰기 권한 계약이 필요하다. |
| [우리 반 게시판과 자리바꾸기](docs/design-reviews/2026-12-26-w01-w12.md) | 공지 게시·회수, 완료자 이름과 인원 수, 자체 계산으로 4명 2쌍·40명 20쌍 생성, 명부 변경 후 새 활동과 이전 결과 보존을 검사했다. | 교사 게시판 관리는 기본적으로 에뮬레이터에서 열린다. 자체 계산을 사용하려면 Firebase 함수 배포가 필요하다. |
| [비밀 우체통](tests/teacher-mail.integration.test.mjs) | 일반 편지, 9단계 신고, 본인 접수 내역, 교사의 처리와 공개 제한을 검사했다. 학급 시범을 중지해도 담당 교사는 기존 신고를 처리할 수 있다. | 기본으로 에뮬레이터에서 켠다. 실제 메일 수신은 미확인이다. 개발 서버의 함수와 규칙, 공개 차단을 함께 검증해야 한다. |

### 계정과 학생 정보

- 학급·학생·카드·활동 기록은 기존 Firebase Authentication과 Cloud Firestore를 사용한다. 서비스마다 새 계정을 만들지 않는다. 오늘 할 일은 Schooldoc의 기존 API에 연결한다.
- **교사가 학생 명단을 등록하고 카드를 발급한다.** 학생용 회원 가입이나 개인 코드 변경 기능은 없다. 새 카드는 영문·숫자 4자리이며 기존 12자리 카드도 지원한다. 분실 시 담당 교사가 재발급한다. 이 절차만으로 특정 명단의 실제 입력자를 확인할 수는 없다.
- 마니또는 4~40명이 참여하고 교사는 시즌마다 미션 1~80개를 고른다. 교사가 공개를 승인하기 전까지 학생에게 두 친구의 이름이 보이지 않는다. [학생 정보 가림 검토](docs/design-reviews/2026-10-30-student-name-redaction.md)에서 범위를 확인할 수 있다.
- [인증 코드](functions/src/shared/authorization.ts)는 시범에서 교사 확인·승인, 학급과 서비스 허용을 함께 검사한다. Google 로그인으로 일반 교사로 가입하지만 학급 승인은 별도다. 가상 개발 환경에서는 [서버 전용 설정](docs/firestore-schema.md#승인-설정과-중지)을 명시한 경우에만 새 교사를 자동 확인하고 기존 학급과 호환한다. 설정이 없으면 입장이 차단되므로 개발 서버에 적용하기 전에 확인한다. App Check는 사용하지 않는다.

### 배포 상태와 다음 점검 순서

변경 전 [GitHub main](https://github.com/moodoocoding/260918_manito/tree/main)과 [Vercel 웹 배포](https://vercel.com/panthea0-9353s-projects/manito/EtsWHrZHSJnhC1t8euU4qiyeQyMX)의 커밋은 `edd074e`로 일치했고 배포 상태는 `READY`였다. 해당 커밋의 호출 함수는 67개이며 [이번 버전](functions/src/index.ts)는 호출 함수 76개와 신고 알림 트리거 1개다. [10월 개발 Firebase 점검 기록](docs/archive/2026-10/work-log.md)에서는 62개를 확인했다. 이번 정리에서는 실시간 함수 목록, Rules와 배포 웹 로그인 이후 동작을 다시 검사하지 않았다.

1. **실제 학급 운영 조건을 확정한다.** 운영 교사 계정 지정, 별도 운영 환경, 학교·보호자 안내, 외부 서비스 전송 범위, 보유 기간과 백업·삭제 절차를 정한다. [개인정보 처리방침](docs/privacy-policy-draft.md)은 초안이다. 현재 정보 요청 접수와 명부 제거만으로 개인 기록과 사본이 모두 삭제되지는 않는다.
2. **개발 서버를 확인한다.** 함수·Rules·인덱스와 이전 웹 호환성을 먼저 확인한다. 우체통 신고 처리와 공개 차단, 자체 짝 계산과 재시도, 학급별 과제 연결을 가상 계정으로 검증한다. 교사 과제 쓰기는 외부 권한 계약이 있어야 한다.
3. **실물 기기를 확인한다.** [브라우저·NVDA 검사](tests/student-accessibility.cjs)에 이어 실제 모바일 기기에서 입장·도움·로그아웃을 확인한다.

## 개발 문서와 코드

| 찾는 내용 | 기준 자료 |
|---|---|
| 공통 학급과 서비스의 경계 | [플랫폼 구조](docs/class-platform-architecture.md) · [개발 계획 v2.6](docs/manitto-development-plan.md) · [오늘 할 일 연동](docs/today-tasks-integration-plan.md) |
| 화면 설계와 검토 절차 | [공통 디자인](docs/world-design-system.md) · [마니또 학생 화면 계획](docs/design-revision-plan.md) · [6개 관점 검토 절차](docs/experts/README.md) · [최근 검토](docs/design-reviews/) |
| 저장 데이터와 서버 권한 | [Firestore 스키마](docs/firestore-schema.md) · [함수 계약](docs/functions-api.md) · [보안 규칙](firestore.rules) · [Firebase 배포](docs/firebase-deployment.md) |
| 실행 코드와 테스트 | [React·TypeScript·Vite 웹](web/) · [Node.js 22 서버 함수](functions/src/) · [통합·권한 테스트](tests/) · [작업 원칙](AGENTS.md) |

## 로컬 실행과 검증

```bash
npm install
npm run build
npm run test:functions
npm run test:rules
npm run test:integration
npm run test:today-tasks
npm run test:browser
npm run dev:web
```

Firestore 에뮬레이터는 Java 21이 필요하다. `.firebaserc`의 `demo-manitto`는 로컬 전용이고 `dev`는 개발 프로젝트 `manito-938cc`다. `web/.env.example`은 클라우드 기본값이다. 검증 전에 [로컬 검사 설정](docs/workflow.md)을 따라 `demo-manitto`와 `VITE_USE_EMULATORS=true`를 지정한다. 브라우저 검사에는 Chrome 또는 Edge가 필요하다. 에뮬레이터를 별도 터미널에서 시작한 뒤 `http://127.0.0.1:5173/student` 또는 `/teacher`로 접속한다. `web/index.html`을 `file://`로 직접 열면 Vite 앱이 실행되지 않는다.

기본 Emulator 포트가 이미 사용 중이면 `npm run test:rules:isolated`와 `npm run test:integration:isolated`로 별도 포트의 임시 Emulator를 실행할 수 있다.

### 기존 학급과 카드로 로컬에서 확인하기

기존 개발 Firebase에 연결할 때는 Git에서 제외된 `web/.env.cloud.local`에 공개 웹 앱 설정을 두고 아래 명령을 실행한다. 이 모드는 `manito-938cc`와 에뮬레이터 미사용을 검사한다. 클라우드와 에뮬레이터의 카드는 서로 호환되지 않는다. 연결 문제를 해결하기 위해 학급을 다시 만들거나 카드를 재발급할 필요는 없다.

```bash
npm run dev:web:cloud -- --host 127.0.0.1 --port 5175 --strictPort
```

## 배포

`vercel.json`이 `web/` 빌드와 SPA 경로를 처리한다. Vercel 프로젝트에는 개발 Firebase 웹 API 키를 `VITE_FIREBASE_API_KEY` Config 변수로 넣는다. 개발 프로젝트의 공개 `authDomain`·`projectId`·`appId`는 웹 코드 기본값을 사용한다. 다른 Firebase 프로젝트를 연결하면 해당 프로젝트의 세 값을 `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`로 모두 지정한다. Google 교사 로그인을 위해 Firebase Auth의 Google 제공업체와 Vercel 도메인 허용 설정이 필요하다.

Firebase 개발 백엔드를 배포할 때는 [배포 절차](docs/firebase-deployment.md)를 확인하고 `npm run deploy:backend -- manito-938cc --confirm manito-938cc`로 대상을 명시한다. GitHub 푸시가 연결된 Vercel 웹 배포를 시작한다. Firebase 배포, GitHub 푸시, Vercel Ready 상태는 각각 확인한다.
