import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../web/src/teacherNavigation.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { teacherLanding, teacherLocation, teacherNavigationGroups, teacherPages, teacherServiceCatalog } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

test("sign-in opens the existing one-class service hub without creating or substituting a class", () => {
  assert.deepEqual(teacherLanding("/teacher", ["existing-class"]), { classId: "existing-class", page: "services" });
});

test("zero or several classes keep explicit class selection", () => {
  for (const ids of [[], ["class-a", "class-b"]]) {
    assert.deepEqual(teacherLanding("/teacher", ids), { classId: null, page: "classes" });
  }
});

test("an explicit class route survives a different sole class and is left for server authorization", () => {
  assert.deepEqual(teacherLanding("/teacher/classes/requested-class/students", ["different-class"]), {
    classId: "requested-class", page: "students",
  });
});

test("every service card opens a restorable class-scoped route", () => {
  for (const service of teacherServiceCatalog) {
    assert.deepEqual(teacherLocation(`/teacher/classes/existing-class/${service.page}`), {
      classId: "existing-class", page: service.page,
    });
  }
});

test("legacy safety and unknown class subpages retain the selected class", () => {
  assert.deepEqual(teacherLocation("/teacher/classes/existing-class/safety"), { classId: "existing-class", page: "status" });
  assert.deepEqual(teacherLocation("/teacher/classes/existing-class/obsolete-view"), { classId: "existing-class", page: "services" });
});

test("a student path cannot be interpreted as a teacher class deep link", () => {
  assert.deepEqual(teacherLocation("/student/classes/example/status"), { classId: null, page: "classes" });
});

test("teacher management of mailbox, board and tasks stays closed by default and opens for the emulator", async () => {
  const local = outputText.replaceAll("import.meta.env", "({ VITE_USE_EMULATORS: 'true' })");
  const demo = await import(`data:text/javascript;base64,${Buffer.from(local).toString("base64")}`);
  for (const id of ["teacher-mailbox", "class-board", "today-tasks"]) {
    assert.equal(teacherServiceCatalog.find((service) => service.id === id).operational, false);
    assert.equal(demo.teacherServiceCatalog.find((service) => service.id === id).operational, true);
  }
});

test("class-board status depends only on VITE_CLASS_BOARD_READY and not VITE_SCHOOLDOC_TEACHER_READY", async () => {
  const schooldocOnlySrc = outputText.replaceAll(
    "import.meta.env",
    "({ VITE_SCHOOLDOC_TEACHER_READY: 'true', VITE_CLASS_BOARD_READY: 'false' })",
  );
  const schooldocOnly = await import(`data:text/javascript;base64,${Buffer.from(schooldocOnlySrc).toString("base64")}`);
  const boardUnready = schooldocOnly.teacherServiceCatalog.find((service) => service.id === "class-board");
  assert.equal(boardUnready.status, "교사 관리 연결 필요");
  assert.equal(boardUnready.operational, false);

  const boardReadySrc = outputText.replaceAll(
    "import.meta.env",
    "({ VITE_CLASS_BOARD_READY: 'true' })",
  );
  const boardReady = await import(`data:text/javascript;base64,${Buffer.from(boardReadySrc).toString("base64")}`);
  const boardOperational = boardReady.teacherServiceCatalog.find((service) => service.id === "class-board");
  assert.equal(boardOperational.status, "학급별 관리");
  assert.equal(boardOperational.operational, true);
});

test("sidebar navigation is consolidated into 3 groups while preserving all routes and page IDs", () => {
  assert.deepEqual(
    teacherNavigationGroups.map((group) => group.label),
    ["학급 공통 관리", "교실 서비스", "마니또 운영"],
  );
  assert.deepEqual(
    teacherNavigationGroups.map((group) => group.pages.map((page) => page.id)),
    [
      ["services", "students", "settings"],
      ["today-tasks", "mailbox", "class-board"],
      ["overview", "rounds", "assignments", "status", "history"],
    ],
  );
  for (const page of teacherPages) {
    if (page.id === "classes") {
      assert.deepEqual(teacherLocation("/teacher"), { classId: null, page: "classes" });
    } else {
      assert.deepEqual(teacherLocation(`/teacher/classes/c1/${page.id}`), { classId: "c1", page: page.id });
    }
  }
});
