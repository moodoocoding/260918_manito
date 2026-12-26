const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright-core");
const { db, auth } = require("../functions/lib/shared/firebase.js");
const api = require("../functions/lib/index.js");
const base = "http://127.0.0.1:5189";
const { execFileSync } = require("node:child_process");
const legacy = process.env.MANITTO_LEGACY === "1";
const reader = process.env.MANITTO_NVDA === "1" ? require("@guidepup/guidepup").nvda : null;

const label = (p, name) => p.getByRole("button", { name, exact: true }).first();
const wait = (p, part) => p.getByText(part, { exact: false }).first().waitFor();
let page, browser, server, step, ownerPage;
const run = (s) => {
  console.log(s);
  step = s;
};
// Preview the default feature catalog while keeping Firebase pointed at the emulator.
const catalog = "**/src/teacherNavigation.ts*";
async function previewCatalog(route) {
  const response = await route.fetch();
  const source = await response.text();
  const body = source.replace(/("VITE_USE_EMULATORS"\s*:\s*)"true"/g, '$1"false"');
  await route.fulfill({ response, body });
}
async function exercise(mode) {
  const uid = "demo" + randomUUID(),
    email = uid + "@example.test";
  const teacher = (data) => ({
    data,
    auth: { uid, token: { firebase: { sign_in_provider: "google.com" }, role: "teacher", teacherVerified: true } },
  });
  run("fixture");
  await auth.createUser({ uid, email });
  await auth.updateUser(uid, { providerToLink: { uid, providerId: "google.com", email } });
  await auth.setCustomUserClaims(uid, { role: "teacher", teacherVerified: true });
  await db.doc("teachers/" + uid).set({ verificationStatus: "verified", pilotApproved:true });
  const { classId, classCode } = await api.createClass.run(
    teacher({
      name: "가상교실",
      schoolYear: new Date().getUTCFullYear(),
      gradeBand: "middle",
      requestId: randomUUID(),
    })
  );
  const group = db.doc("classes/" + classId);
  await group.update({
    pilot: {
      active: true,
      policyVersion: "v1",
      teacherUid: uid,
      services: ["manitto", "tasks", "balance", "mail", "board"],
    },
  });
  const { students } = await api.registerStudents.run(
    teacher({ classId, displayNames: ["가상하나", "가상둘", "가상셋", "가상넷"], requestId: randomUUID() })
  );

  const make = async (w = 390) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: 844 },
      ...(mode === "touch" && { isMobile:true, hasTouch:true, deviceScaleFactor:2 }) });
    await ctx.route("**/*", (rt) =>
      ["127.0.0.1", "localhost"].includes(new URL(rt.request().url()).hostname) ? rt.continue() : rt.abort()
    );
    const p = await ctx.newPage();
    p.setDefaultTimeout(55000);
    p.on("dialog", async (d) => d.accept());
    p.on("pageerror", (e) => {
      console.error("page error", e.name);
      process.exitCode = 1;
    });
    return p;
  };
  const layout = async (p, name, widths = [320, 360, 390, 768, 1280]) => {
    let dx = 0;
    for (const width of widths) {
      await p.setViewportSize({ width, height: 844 });
      await p.evaluate(() => document.fonts.ready);
      dx = Math.max(dx, await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
    }
    assert.equal(dx, 0, name + " overflows at a tested screen width");
    await p.setViewportSize({ width: 390, height: 844 });
  };
  const login = async (p, n, remember = false) => {
    await p.locator("#student-class-code").fill(classCode);
    await p.locator("#student-card-code").fill(students[n].cardCode);
    if (remember) await p.locator("#student-remember-me").check();
    assert.ok((await p.locator(".pixel-login-card").ariaSnapshot()).includes("학급 코드"));
    await p.locator(".pixel-login-submit").press("Enter");
    await label(p, "활동 마치기").waitFor();
  };
  const finish = async (p) => {
    await label(p, "활동 마치기").click();
    await p.locator("#student-class-code").waitFor();
  };
  if (mode === "legacy") {
    run("legacy web login");
    const p = page = await make(390);
    let outbound = 0;
    p.on("request", r => { if (r.url().includes("class-missions-public")) outbound++; });
    await p.goto(base + "/student/today-tasks");
    const response = name => p.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/"+name));
    await p.locator("#student-class-code").fill(classCode);
    await p.locator("#student-card-code").fill(students[0].cardCode);
    const loginResponse = response("loginStudent");
    await p.locator(".pixel-login-submit").press("Enter");
    assert.equal((await loginResponse).status(),401);
    run("legacy web session");
    const oldToken = await auth.createCustomToken(students[0].studentUid, {
      role:"student", classId, memberId:students[0].studentUid, sessionVersion:1
    });
    const home = response("getStudentHome");
    await p.evaluate(async token=>{
      const { auth } = await import("/src/firebase.ts");
      const url = performance.getEntriesByType("resource").find(e => e.name.includes("/firebase_auth.js")).name;
      const {signInWithCustomToken} = await import(url);
      await signInWithCustomToken(auth,token);
    },oldToken);
    assert.equal((await home).status(),403);
    await p.locator("#student-class-code").waitFor();
    assert.equal(await p.locator(".classroom-map").count(),0);
    assert.equal(outbound,0);
    run("legacy passed");
    return;
  }
  if (["keys","touch","nvda"].includes(mode)) {
    page = await make(reader ? 1280 : 390);
    await require("./student-accessibility.cjs").journey({
      page, classCode, student:students[0], group, reader, step:run, mobile:mode==="touch",
    });
    run("passed");
    return;
  }
  if (mode === "full") {
    page = ownerPage = await make(1280);
    run("teacher login");
    const tpath = base + "/teacher/classes/" + classId + "/";
    await page.goto(tpath + "class-board");
    await page.waitForSelector(".teacher-entry-app");
    await layout(page,"teacher login");
    await page.setViewportSize({width:320,height:844});
    await page.screenshot({path:require("node:path").join(__dirname,"../node_modules/.wa-shots/teacher-login.png")});
    await page.setViewportSize({width:1280,height:844});
    await page.evaluate(
      async ({ uid, email }) => {
        const { auth } = await import("/src/firebase.ts");
        const path = performance
          .getEntriesByType("resource")
          .find((e) => e.name.includes("/firebase_auth.js")).name;
        const { GoogleAuthProvider, signInWithCredential } = await import(path);
        await signInWithCredential(
          auth,
          GoogleAuthProvider.credential(JSON.stringify({ sub: uid, email, email_verified: true }))
        );
      },
      { uid, email }
    );
    run("teacher services");
    await page.locator("#class-notice").waitFor();
    await page.goto(tpath + "settings");
    const servicesPanel = page.getByRole("region",{name:"사용할 서비스"});
    const tasksToggle = servicesPanel.getByLabel("오늘 할 일");
    await tasksToggle.waitFor();
    await layout(page,"service settings");
    await servicesPanel.evaluate(el=>{el.style.fontSize="200%";});
    await page.setViewportSize({width:320,height:844});
    assert.ok(await servicesPanel.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await servicesPanel.evaluate(el=>{el.style.fontSize="";});
    await page.setViewportSize({width:390,height:844});
    await servicesPanel.screenshot({path:require("node:path").join(__dirname,"../node_modules/.wa-shots/services.png")});
    for (const enabled of [false,true]) {
      await tasksToggle.press("Space");
      await servicesPanel.getByRole("button",{name:"서비스 저장"}).press("Enter");
      await wait(page,"사용할 서비스를 저장했어요.");
      assert.equal((await group.get()).get("pilot.selectedServices").includes("tasks"),enabled);
    }
    await page.goto(tpath + "class-board");
    run("teacher board");
    await page.locator("#class-notice").fill("긴글".repeat(70));
    await layout(page, "board");
    await label(page, "공지 게시").press("Enter");
    await wait(page, "학생들에게 공지를 게시했어요");
    assert.equal((await api.getTeacherClassBoard.run(teacher({ classId }))).postedText.length, 140);
    run("teacher balance");
    await label(page, "새 자리바꾸기 열기").click();
    await wait(page, "새 활동을 열었어요");
    run("teacher task");
    await page.goto(tpath + "today-tasks");
    await page.getByLabel("과제 제목").fill("가상 과제 초안");
    await page.getByLabel("설명 (선택)").fill("자세한설명".repeat(200));
    await page.locator('input[type="date"]').fill("2099-12-31");
    await label(page, "과제 등록").click();
    await wait(page, "과제를 등록했어요");
    await page.getByLabel("과제 제목").fill("가상 과제 수정");
    await label(page, "수정 저장").click();
    await wait(page, "과제를 수정했어요");
    await layout(page, "tasks-teacher");
    await page.getByLabel("과제 제목").fill("입력중");
    page.removeAllListeners("dialog");
    page.once("dialog", (d) => d.dismiss());
    await page
      .locator("select")
      .filter({ has: page.locator("option", { hasText: "새 과제" }) })
      .selectOption("");
    assert.equal(await page.getByLabel("과제 제목").inputValue(), "입력중");
    page.on("dialog", (d) => d.accept());
    run("teacher stale edit");
    const { tasks } = await api.teacherDemoTasks.run(teacher({ classId }));
    await api.teacherDemoTasks.run(teacher({ classId, task: { ...tasks[0], description: "나중에 바꾼 설명" } }));
    await label(page, "수정 저장").click();
    await wait(page, "저장 결과를 확인하지 못했어요");
    assert.equal(await page.getByText("가상 학급 과제를 수정했어요.").count(), 0);
    assert.equal(await page.getByLabel("과제 제목").inputValue(), "입력중");
    await label(page, "다시 불러오기").click();
    const picker = page.locator("select").filter({ has: page.locator("option", { hasText: "새 과제" }) });
    await picker.selectOption(tasks[0].id);
    assert.equal(await page.getByLabel("설명 (선택)").inputValue(), "나중에 바꾼 설명");
    run("teacher tasks connection only");
    await page.route(catalog, previewCatalog);
    await page.goto(tpath + "today-tasks");
    await page.locator(".teacher-service-connection").waitFor();
    assert.equal(await page.getByLabel("과제 제목").count(), 0);
    assert.equal(await label(page, "과제 등록").count(), 0);
    await page.unroute(catalog);
  }
  page = await make();
  const p = page;
  run("student login");
  await p.goto(base + "/student/community");
  await p.locator("#student-class-code").waitFor();
  await layout(p, "login");
  await login(p, 0, true);
  if (mode === "policy") {
    run("mail pending state");
    await p.route(catalog, previewCatalog);
    await p.goto(base + "/student/mail");
    await wait(p, "선생님께 직접 말씀해 주세요");
    assert.equal(await p.locator("form, textarea, #tm-body").count(), 0);
    assert.equal(await label(p, "선생님께 보내기").count(), 0);
    assert.equal(await p.getByText(/보냈어요|접수됐어요/).count(), 0);
    await layout(p, "pending mailbox");
    await p.unroute(catalog);
    run("missing task connection");
    await p.goto(base + "/student/today-tasks");
    await wait(p, "우리 반 과제 연결을 확인하지 못했어요");
    assert.equal(await label(p, "완료했어요").count(), 0);
    await label(p, "마을로 돌아가기").press("Enter");
    await p.locator(".classroom-map").waitFor();
    await p.route("**/studentTasks", (route) => route.abort("failed"));
    await p.goto(base + "/student/today-tasks");
    await wait(p, "우리 반 과제 연결을 확인하지 못했어요");
    await label(p, "선생님 도움").press("Enter");
    await p.waitForURL("**/student/help");
    run("pilot direct entry");
    await group.update({ "pilot.services": [] });
    for (const path of ["mail", "community", "today-tasks", "manitto"]) {
      await p.goto(base + "/student/" + path);
      await wait(p, "우리 반에서 아직 열지 않은 활동이에요");
      assert.equal(await p.locator("textarea").count(), 0);
    }
    await label(p, "선생님 도움").press("Enter");
    await p.waitForURL("**/student/help");
    await wait(p, "선생님께 직접 이야기해 주세요");
    await group.update({ "pilot.services": ["board"] });
    await p.goto(base + "/student/community");
    await label(p, "활동 마치기").waitFor();
    assert.equal(await label(p, "자리바꾸기 열기").count(), 0);
    run("own reveal");
    const round = group.collection("rounds").doc(),
      u = students[0].studentUid;
    await round.set({
      status: "revealed",
      title: "모의 공개",
      startsAt: new Date(Date.now() - 600000),
      endsAt: new Date(),
      activityDates: [],
      missionPlan: Array.from({ length: 80 }, (_, i) => ({
        missionId: "custom_" + i,
        text: "친구에게 먼저 인사하고 반갑게 맞이해요. ".repeat(3),
      })),
    });
    await round.collection("participants").doc(u).set({ participationStatus: "active" });
    await round
      .collection("studentData")
      .doc(u)
      .set({ targetDisplayName: "모의친구하나", incomingDisplayName: "모의친구둘" });
    await group.update({ "pilot.services": ["manitto"], lastRoundId: round.id });
    await p.goto(base + "/student/manitto");
    await label(p, "내가 챙긴 친구 보기").waitFor();
    const hidden = async () =>
      assert.deepEqual(await p.locator(".student-secret").allTextContents(), ["•••", "•••"]);
    await hidden();
    await label(p, "내가 챙긴 친구 보기").press("Enter");
    await wait(p, "모의친구하나");
    await label(p, "나를 챙긴 친구 보기").press("Enter");
    await wait(p, "모의친구둘");
    await p.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await p.waitForFunction(() => document.querySelector(".student-secret")?.textContent === "•••");
    await hidden();
    await p.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await label(p, "내가 챙긴 친구 보기").waitFor();
    await hidden();
    await layout(p, "reveal");
    await p.addStyleTag({ content: "html {font-size:200% !important;}" });
    await layout(p, "reveal zoom", [390]);
    await p.goto(base + "/student/missions");
    await wait(p, "친구에게 먼저 인사하고");
    await layout(p, "80 missions");
    await p.goto(base + "/student/help");
    await label(p, "도움 요청하기").press("Enter");
    await wait(p, "선생님께 도움을 요청했어요");
    await label(p, "활동 마치기").press("Enter");
    await p.locator("#student-class-code").waitFor();
    run("passed");
    return;
  }
  run("student reads posted text");
  await wait(p, "긴글".repeat(70));
  await layout(p, "board-student");
  await label(p, "자리바꾸기 열기").click();
  await wait(p, "자리바꾸기");
  await p.locator(".balance-choice").first().waitFor();
  await layout(p, "balance-student");
  run("student balance 10 answers");
  for (let i = 0; i < 10; i++) {
    await p.locator(".balance-choice").first().click();
    await label(p, i === 9 ? "선택 확인" : "다음 질문").click();
  }
  await label(p, "선택 제출하기").click();
  await wait(p, "선택을 저장했어요");
  await p.locator(".balance-game-progress li").first().waitFor();
  assert.equal(await p.locator(".balance-game-progress li").first().innerText(), students[0].displayName);
  await wait(p, "1 / 4");
  run("student task");
  await p.goto(base + "/student/today-tasks");
  await wait(p, "가상 과제 수정");
  await layout(p, "task-student");
  await p
    .getByRole("button", { name: /완료 표시하기|완료했어요|완료하기|완료로 표시/ })
    .first()
    .click();
  await wait(p, "완료 표시를 저장했어요");
  await p.reload();
  await p.getByText("내용·취소", { exact: true }).first().click();
  await label(p, "완료 표시 취소").click();
  await wait(p, "완료 표시를 취소했어요");
  run("student letter receipt");
  await p.goto(base + "/student/mail");
  await label(p, "편지 보내기").click();
  await p.locator("#tm-body").fill("교실에 책을 더 놓고 싶어요.");
  await label(p, "내용 확인하기").press("Enter");
  await label(p, "선생님께 보내기").click();
  await wait(p, "선생님께 편지를 보냈어요");
  await label(p, "우체통으로").click();
  run("nine report steps");
  await label(p, "신고하기").press("Enter");
  for (let j = 0; j < 9; j++) {
    if (j === 3) {
      await label(p, "다음").click();
      await p.locator('[role="alert"]').first().waitFor();
      await p.locator("#tm-incident").fill("가상 연습 상황");
    }
    await label(p, j === 8 ? "내용 확인하기" : "다음").click();
  }
  await label(p, "선생님께 보내기").click();
  await wait(p, "선생님께 신고 내용을 보냈어요");
  await label(p, "우체통으로").click();
  await label(p, "내 접수 내역 보기").press("Enter");
  await wait(p, "신고 · 접수됨");
  await wait(p, "편지 · 접수됨");
  await layout(p, "receipts");
  run("teacher resolves report");
  page = ownerPage;
  await group.update({"pilot.active":false});
  await ownerPage.goto(base + "/teacher");
  await ownerPage.getByLabel("신고를 확인할 학급").selectOption(classId);
  await ownerPage.locator(".teacher-mailbox-row").first().click();
  assert.equal(await label(ownerPage,"편지").count(),0);
  assert.equal(await ownerPage.locator(".class-code-badge").count(),0);
  await layout(ownerPage,"paused reports");
  await ownerPage.locator("#teacher-mail-resolution").fill("가상 조치 완료");
  await label(ownerPage, "기록하고 처리 완료").press("Enter");
  await wait(ownerPage, "처리 기록을 저장하고");
  await group.update({"pilot.active":true});
  page = p;
  await p.reload();
  await label(p, "내 접수 내역 보기").press("Enter");
  await wait(p, "신고 · 처리 완료");
  assert(!(await p.locator("body").innerText()).includes("가상 조치 완료"));
  run("private draft and second tab");
  await p.goto(base + "/student/mail");
  await label(p, "편지 보내기").click();
  await p.locator("#tm-body").fill("입력한개인초안".repeat(5));
  await layout(p, "mail");
  const second = await p.context().newPage();
  second.setDefaultTimeout(35000);
  await second.goto(base + "/student/community");
  await label(second, "활동 마치기").waitFor();
  // Delay one response in the page, even if Firebase signs out or changes persistence.
  await p.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/getStudentHome")) return original(input, init);
      window.fetch = original;
      return new Promise((resolve) => {
        window.releaseHome = () => resolve(new Response(
          JSON.stringify({error: {status: "PERMISSION_DENIED", message: "stale"}}),
          {status: 403, headers: {"Content-Type": "application/json"}}
        ));
      });
    };
    dispatchEvent(new Event("pageshow"));
  });
  await p.waitForFunction(() => typeof window.releaseHome === "function");
  await finish(p);
  await second.locator("#student-class-code").waitFor();
  await second.close();
  assert.equal(await p.locator("#student-remember-me").isChecked(), false);
  assert.equal(await p.locator("#student-card-code").inputValue(), "");
  assert.equal(await p.locator("#student-class-code").inputValue(), "");
  await login(p, 1);
  await p.evaluate(async () => {
    window.releaseHome();
    delete window.releaseHome;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  run("late denied response did not sign out next student");
  await p.waitForURL(base + "/student");
  await p.locator(".classroom-map").waitFor();
  const landmarks = p.locator(".world-landmarks");
  const mailbox = landmarks.getByRole("button",{name:/^비밀 우체통 /});
  await mailbox.press("Enter");
  await landmarks.getByRole("button",{name:/^비밀 우체통 상호작용/}).press("Enter");
  await label(p, "내 접수 내역 보기").press("Enter");
  await wait(p, "아직 접수한 내용이 없어요");
  await label(p, "편지 보내기").click();
  assert.equal(await p.locator("#tm-body").inputValue(), "");
  assert(!(await p.locator("body").innerText()).includes(students[0].displayName));
  run("history");
  await p.goBack();
  await label(p, "활동 마치기").waitFor();
  assert(!(await p.locator("body").innerText()).includes(students[0].displayName));
  run("revoke on resume");
  await group.collection("members").doc(students[1].studentUid).update({ sessionVersion: 2 });
  await p.evaluate(() => dispatchEvent(new Event("pageshow")));
  await p.locator("#student-class-code").waitFor();
  run("no idle logout, manual sign out");
  await p.clock.install();
  await login(p, 2);
  await p.clock.fastForward(301000);
  await label(p, "활동 마치기").press("Enter");
  await p.locator("#student-class-code").waitFor();
  run("passed");
}

async function main() {
  if (reader && /nvda\.exe/i.test(execFileSync("tasklist", ["/fi","imagename eq nvda.exe","/nh"],{encoding:"utf8"}))) {
    throw new Error("NVDA in use");
  }
  assert.equal(process.env.GCLOUD_PROJECT, "demo-manitto");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  Object.assign(process.env, {
    VITE_USE_EMULATORS: "true",
    VITE_FIREBASE_PROJECT_ID: "demo-manitto",
    VITE_FIREBASE_AUTH_DOMAIN: "demo-manitto.firebaseapp.com",
    VITE_FIREBASE_API_KEY: "demo-fake-key",
    VITE_FIREBASE_APP_ID: "demo-web",
  });
  process.env.CARD_PRINT_KEY ??= require("node:crypto").randomBytes(32).toString("base64");
  const policy = db.doc("system/pilotRequired");
  const current = await policy.get();
  const expected = {enabled:true,policyVersion:"v1",transfers:[]};
  if (current.exists) assert.deepEqual(current.data(), expected);
  else await policy.create(expected);
  const { createServer } = await import("vite");
  process.chdir(require("node:path").join(__dirname, "../web"));
  // Replay the prior tracked client against the new, local server. Fail if source is absent.
  const plugins = legacy ? [{
    name:"legacy-client", enforce:"pre",
    load(id) {
      const file = require("node:path").relative(process.cwd(),id.split("?")[0]).replaceAll("\\","/");
      if (/^src\/[\w.-]+\.(tsx?|css)$/.test(file)) {
        return execFileSync("git",["show","edd074e:web/"+file],{encoding:"utf8"});
      }
    }
  }] : [];
  server = await createServer({ plugins, server: { host: "127.0.0.1", port: 5189, strictPort: true }, logLevel: "error" });
  await server.listen();
  browser = await chromium.launch({
    headless: !reader,
    channel: process.env.MANITTO_BROWSER || "chrome",
    args: ["--disable-background-networking", ...(reader ? ["--force-renderer-accessibility"] : [])],
  });
  const modes = legacy ? ["legacy"] : reader ? ["nvda"] : process.env.MANITTO_ACCESS_ONLY === "1" ? ["keys", "touch"] : ["full","policy","keys","touch"];
  for (const mode of modes) {
    await exercise(mode);
    await Promise.all(browser.contexts().map((ctx) => ctx.close()));
  }
}
main()
  .catch((e) => {
    // Avoid logging class IDs, student details or the contents of the current page.
    console.error(
      "Browser test failed",
      step,
      e.name,
      /^speech-[a-z-]+$/.test(e.message) ? e.message : "",
      e.code || "",
      String(e.stack)
        .split("\n")
        .find(line => /(?:classroom.browser|student-accessibility)\.cjs:/.test(line))
        ?.split(".cjs:")
        .pop()
    );
    process.exitCode = 1;
  })
  .finally(async () => {

    await browser?.close();
    await server?.close();
    process.exit(process.exitCode || 0);
  });
