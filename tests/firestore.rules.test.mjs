import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocFromServer, setDoc } from "firebase/firestore";
import { readFile } from "node:fs/promises";

const projectId = "demo-manitto-rules";
const firestorePort = Number(process.env.MANITTO_TEST_FIRESTORE_PORT ?? 8080);
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: "127.0.0.1",
      port: firestorePort,
      rules: await readFile("firestore.rules", "utf8"),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "system/development"), {virtualOnly:true});
    await setDoc(doc(db, "teachers/teacher-a"), { verificationStatus: "verified", pilotApproved:true });
    await setDoc(doc(db, "teachers/teacher-b"), { verificationStatus: "verified" });
    await setDoc(doc(db, "classes/class-a"), {
      status: "active",
      teacherUids: ["teacher-a"], schoolYear:new Date().getUTCFullYear(),
      activeRoundId: "round-a",
    });
    await setDoc(doc(db, "classes/class-a/members/student-a"), {
      displayName: "가람",
      accessStatus: "active",
      sessionVersion: 1,
    });
    await setDoc(doc(db, "classes/class-a/members/student-b"), {
      displayName: "나래",
      accessStatus: "active",
      sessionVersion: 1,
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a"), {
      status: "active",
      title: "첫 번째 작전",
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a/participants/student-a"), {
      participationStatus: "active",
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a/participants/student-b"), {
      participationStatus: "active",
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a"), {
      targetDisplayName: "나래",
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-b"), {
      targetDisplayName: "가람",
    });
    await setDoc(doc(db, "classes/class-a/rounds/round-a/assignmentSecrets/student-a"), {
      giverUid: "student-a",
      receiverUid: "student-b",
    });
    await setDoc(doc(db, "studentCredentials/student-a"), {
      classId: "class-a",
      studentUid: "student-a",
      secretHash: "never-visible",
    });
    await setDoc(doc(db, "classCodes/ABCDEFGH"), {
      classId: "class-a",
      status: "active",
    });
  });
});

after(async () => {
  await testEnv.cleanup();
});

function teacherDb(uid) {
  return testEnv.authenticatedContext(uid, {
    firebase: { sign_in_provider: "google.com" },
    role: "teacher",
    teacherVerified: true,
  }).firestore();
}

function studentDb(uid, classId = "class-a", sessionVersion = 1) {
  return testEnv.authenticatedContext(uid, {
    role: "student", pilotVersion:"v1",
    classId,
    memberId: uid,
    sessionVersion,
  }).firestore();
}

test("signed-out users cannot read a class", async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "classes/class-a")));
});

test("the assigned teacher can read the class but private student data needs an audited function", async () => {
  const db = teacherDb("teacher-a");
  await assertSucceeds(getDoc(doc(db, "classes/class-a")));
  await assertFails(
    getDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a")),
  );
});

test("a teacher from another class cannot read the class", async () => {
  const db = teacherDb("teacher-b");
  await assertFails(getDoc(doc(db, "classes/class-a")));
});

test("suspended and unverified teachers cannot read student data", async () => {
  const unverified = testEnv.authenticatedContext("teacher-a", { role: "teacher" }).firestore();
  await assertFails(getDoc(doc(unverified, "classes/class-a")));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "teachers/teacher-a"), { verificationStatus: "suspended" });
  });
  await assertFails(getDoc(doc(teacherDb("teacher-a"), "classes/class-a/members/student-a")));
});

test("non-Google teacher credentials cannot read teacher data", async () => {
  for (const provider of ["password", "custom", "apple.com"]) {
    const db = testEnv.authenticatedContext("teacher-a", {
      firebase: { sign_in_provider: provider },
      role: "teacher",
      teacherVerified: true,
    }).firestore();
    await assertFails(getDoc(doc(db, "classes/class-a")));
  }
});

test("a student cannot directly read a round view containing a legacy assigned name", async () => {
  const db = studentDb("student-a");
  await assertFails(
    getDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a")),
  );
  await assertFails(
    getDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-b")),
  );
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "classes/class-a/rounds/round-a"), {status:"revealed"}, {merge:true});
  });
  await assertFails(getDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a")));
});

test("a student can still read their own mission child after the private parent is blocked", async () => {
  const path = "classes/class-a/rounds/round-a/studentData/student-a/missions/mission-a";
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), {text:"가상 미션", status:"todo"});
  });
  await assertSucceeds(getDoc(doc(studentDb("student-a"), path)));
  await assertFails(getDoc(doc(studentDb("student-b"), path)));
});

test("an outdated student session cannot read student data", async () => {
  const db = studentDb("student-a", "class-a", 0);
  await assertFails(
    getDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a")),
  );
});

test("a stopped participant cannot keep reading their round data", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "classes/class-a/rounds/round-a/participants/student-a"), {
      participationStatus: "stopped",
    });
  });
  await assertFails(getDoc(doc(studentDb("student-a"), "classes/class-a/rounds/round-a/studentData/student-a")));
});

test("relationship secrets are denied even to a classroom teacher", async () => {
  const db = teacherDb("teacher-a");
  await assertFails(
    getDoc(doc(db, "classes/class-a/rounds/round-a/assignmentSecrets/student-a")),
  );
});

test("teacher mail originals, receipts and commands are callable-only for every browser role", async () => {
  const paths = [
    "classes/class-a/teacherMailSecrets/mail-private",
    "classes/class-a/members/student-a/teacherMailReceipts/mail-private",
    "classes/class-a/teacherMailCommands/command-private",
  ];
  await testEnv.withSecurityRulesDisabled(async (context) => {
    for (const path of paths) await setDoc(doc(context.firestore(), path), { status: "received", kind: "report" });
  });
  const browsers = [testEnv.unauthenticatedContext().firestore(), teacherDb("teacher-a"), teacherDb("teacher-b"),
    studentDb("student-a"), studentDb("student-b")];
  for (const db of browsers) {
    for (const path of paths) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(setDoc(doc(db, path), { status: "resolved" }));
    }
  }
});

test("login credentials and class-code lookups are server-only", async () => {
  const db = teacherDb("teacher-a");
  await assertFails(getDoc(doc(db, "studentCredentials/student-a")));
  await assertFails(getDoc(doc(db, "classCodes/ABCDEFGH")));
});

test("teacher-created mission text is available only through audited functions", async () => {
  const path = "classes/class-a/customMissions/mission-a";
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), {text:"가상 미션"});
  });
  await assertFails(getDoc(doc(teacherDb("teacher-a"), path)));
  await assertFails(getDoc(doc(studentDb("student-a"), path)));
  await assertFails(setDoc(doc(teacherDb("teacher-a"), path), {text:"바꾼 미션"}));
});

test("student rights requests are available only through audited functions", async () => {
  const path = "classes/class-a/rightsRequests/request-a";
  await assertFails(getDoc(doc(studentDb("student-a"), path)));
  await assertFails(getDoc(doc(teacherDb("teacher-a"), path)));
  await assertFails(setDoc(doc(studentDb("student-a"), path), { kind: "deletion" }));
});

test("browser clients cannot write application documents", async () => {
  const db = studentDb("student-a");
  await assertFails(
    setDoc(doc(db, "classes/class-a/rounds/round-a/studentData/student-a/helpRequests/help-a"), {
      category: "talk_privately",
    }),
  );
  assert.ok(true);
});

test("pilot requires active approval and separates services and private documents", async () => {
  const student = studentDb("student-a");
  const teacher = teacherDb("teacher-a");
  const pilot = { active:true, teacherUid:"teacher-a", policyVersion:"v1", services:["board"] };
  const access = (value) => testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(),"classes/class-a"), {pilot:value}, {merge:true});
  });
  await access(pilot);
  await assertSucceeds(getDoc(doc(student,"classes/class-a/members/student-a")));
  await assertFails(getDoc(doc(student,"classes/class-a/rounds/round-a")));
  await assertFails(getDoc(doc(teacher,"classes/class-a/rounds/round-a")));
  for (const path of ["classBoard/notice", "taskConnections/schooldoc","reportAlerts/private", "demoTasks/board",
    "demoTaskChecks/student-a", "balanceGameSecrets/archive_current", "rightsRequests/private"]) {
    for (const db of [teacher,student]) {
      const ref = doc(db,"classes/class-a/"+path);
      await assertFails(getDoc(ref));
      await assertFails(setDoc(ref,{status:"fake"}));
    }
  }
  await access({...pilot, services:["manitto"]});
  await assertSucceeds(getDoc(doc(student,"classes/class-a/rounds/round-a")));
  await access({...pilot, services:["manitto"],selectedServices:[]});
  await assertFails(getDoc(doc(student,"classes/class-a/rounds/round-a")));
  await testEnv.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),"classes/class-a"),{schoolYear:2020},{merge:true}));
  await assertFails(getDoc(doc(student,"classes/class-a/members/student-a")));
  await assertSucceeds(getDoc(doc(teacher,"classes/class-a")));
  for (const bad of [{...pilot,active:false},{...pilot,teacherUid:"teacher-b"},{...pilot,policyVersion:""},null]) {
    await access(bad);
    await assertFails(getDoc(doc(student,"classes/class-a/members/student-a")));
    await assertFails(getDoc(doc(teacher,"classes/class-a")));
  }
});

test("a pilot-only database denies untagged classes and suspended owners to returning students", async () => {
  const self = doc(studentDb("student-a"), "classes/class-a/members/student-a");
  await testEnv.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(),"system/pilotRequired"),{enabled:true, policyVersion:"v1", transfers:[]}));
  await assertFails(getDocFromServer(self));
  await testEnv.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(),"classes/class-a"),{
    pilot:{active:true,teacherUid:"teacher-a",policyVersion:"v1",services:["manitto"]},
  },{merge:true}));
  await assertSucceeds(getDocFromServer(self));
  await testEnv.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(),"teachers/teacher-a"),{
    verificationStatus:"suspended",
  }));
  await assertFails(getDocFromServer(self));
});

test("the pilot gate defaults closed, rejects old clients and cannot be set by a browser", async () => {
  const self = "classes/class-a/members/student-a";
  const modern = studentDb("student-a");
  const old = testEnv.authenticatedContext("student-a", {
    role:"student",memberId:"student-a",classId:"class-a",sessionVersion:1,
  }).firestore();
  const owner = teacherDb("teacher-a");
  const policy = {enabled:true,policyVersion:"v1",transfers:[]};
  const pilot = {active:true,teacherUid:"teacher-a",policyVersion:"v1",services:["manitto"]};
  const configure = (path,data) => testEnv.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(),path),data,{merge:true}));
  const read = (client=modern) => getDocFromServer(doc(client,self));
  for (const client of [modern,owner]) {
    await assertFails(setDoc(doc(client,"system/pilotRequired"),policy));
    await assertFails(setDoc(doc(client,"system/development"),{virtualOnly:true}));
    await assertFails(setDoc(doc(client,"teachers/teacher-a"),{pilotApproved:true},{merge:true}));
    await assertFails(setDoc(doc(client,"classes/class-a"),{pilot},{merge:true}));
  }
  await configure("system/development",{virtualOnly:false});
  await assertFails(read());
  await configure("system/pilotRequired",policy);
  await assertFails(read());
  await configure("classes/class-a",{pilot});
  await assertFails(read(old));
  await assertSucceeds(read());
  for (const services of [["manitto","bad"],["manitto","manitto"],[true]]) {
    await configure("classes/class-a",{pilot:{...pilot,services}});
    await assertFails(read());
  }
  await configure("classes/class-a",{pilot});
  await configure("teachers/teacher-a",{pilotApproved:false});
  await assertFails(read());
  await assertFails(read(owner));
  await configure("teachers/teacher-a",{pilotApproved:true});
  await assertSucceeds(read());
  for (const state of [{enabled:false},{policyVersion:"v0"},{transfers:["ai","ai"]},{transfers:["bad"]}]) {
    await configure("system/pilotRequired",{...policy,...state});
    await assertFails(read());
    await assertFails(read(owner));
  }
});
