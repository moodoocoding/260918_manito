import { virtualDevelopment } from "./virtual-policy.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { getApps as getAdminApps, initializeApp as initializeAdminApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { deleteApp, initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  signInWithCustomToken,
  signOut,
} from "firebase/auth";
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import { hashSecret } from "../functions/lib/auth/codes.js";
import { signInEmulatorGoogle } from "../scripts/emulator-google-auth.mjs";

const projectId = "demo-manitto";
const region = "asia-northeast3";
const authPort = Number(process.env.MANITTO_TEST_AUTH_PORT ?? 9099);
const functionsPort = Number(process.env.MANITTO_TEST_FUNCTIONS_PORT ?? 5001);
const firestorePort = Number(process.env.MANITTO_TEST_FIRESTORE_PORT ?? 8080);
const teacherUid = `teacher-integration-${crypto.randomUUID().slice(0, 8)}`;
const otherTeacherUid = `teacher-other-${crypto.randomUUID().slice(0, 8)}`;
let teacherApp;
let studentApp;
let otherTeacherApp;
let teacherAuth;
let studentAuth;
let otherTeacherAuth;
let teacherFunctions;
let studentFunctions;
let otherTeacherFunctions;
let adminAuth;
let adminDb;

before(async () => {
  if (getAdminApps().length === 0) {
    initializeAdminApp({ projectId });
  }
  adminAuth = getAdminAuth();
  adminDb = getAdminFirestore();
  await virtualDevelopment(adminDb);

  await adminAuth.createUser({ uid: teacherUid, email: `${teacherUid}@example.test` }).catch((error) => {
    if (error.code !== "auth/uid-already-exists") throw error;
  });
  await adminAuth.setCustomUserClaims(teacherUid, {
    role: "teacher",
    teacherVerified: true,
  });
  await adminDb.doc(`teachers/${teacherUid}`).set({
    displayName: "테스트 선생님",
    verificationStatus: "verified",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await adminAuth.createUser({ uid: otherTeacherUid, email: `${otherTeacherUid}@example.test` }).catch((error) => {
    if (error.code !== "auth/uid-already-exists") throw error;
  });
  await adminAuth.setCustomUserClaims(otherTeacherUid, { role: "teacher", teacherVerified: true });
  await adminDb.doc(`teachers/${otherTeacherUid}`).set({ verificationStatus: "verified" });

  teacherApp = initializeApp({ projectId, apiKey: "demo-key" }, "teacher-test");
  studentApp = initializeApp({ projectId, apiKey: "demo-key" }, "student-test");
  otherTeacherApp = initializeApp({ projectId, apiKey: "demo-key" }, "other-teacher-test");
  teacherAuth = getAuth(teacherApp);
  studentAuth = getAuth(studentApp);
  otherTeacherAuth = getAuth(otherTeacherApp);
  connectAuthEmulator(teacherAuth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
  connectAuthEmulator(studentAuth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
  connectAuthEmulator(otherTeacherAuth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
  teacherFunctions = getFunctions(teacherApp, region);
  studentFunctions = getFunctions(studentApp, region);
  otherTeacherFunctions = getFunctions(otherTeacherApp, region);
  connectFunctionsEmulator(teacherFunctions, "127.0.0.1", functionsPort);
  connectFunctionsEmulator(studentFunctions, "127.0.0.1", functionsPort);
  connectFunctionsEmulator(otherTeacherFunctions, "127.0.0.1", functionsPort);
  connectFirestoreEmulator(getFirestore(teacherApp), "127.0.0.1", firestorePort);
  connectFirestoreEmulator(getFirestore(studentApp), "127.0.0.1", firestorePort);

  await signInEmulatorGoogle(teacherAuth, adminAuth, teacherUid);
  await signInEmulatorGoogle(otherTeacherAuth, adminAuth, otherTeacherUid);
  assert.equal((await teacherAuth.currentUser.getIdTokenResult()).signInProvider, "google.com");
});

after(async () => {
  await Promise.allSettled([
    signOut(teacherAuth),
    signOut(studentAuth),
    signOut(otherTeacherAuth),
  ]);
  await Promise.all([deleteApp(teacherApp), deleteApp(studentApp), deleteApp(otherTeacherApp)]);
});

test("teacher creates a class, registers students, and rotates a student card", async () => {
  const createClass = httpsCallable(teacherFunctions, "createClass");
  const createInput = {
    name: "별빛반",
    schoolYear: new Date().getUTCFullYear(),
    gradeBand: "middle",
    requestId: "class_req_001",
  };
  const [classResponse, concurrentClassResponse] = await Promise.all([createClass(createInput), createClass(createInput)]);
  assert.deepEqual(concurrentClassResponse.data, classResponse.data);
  const { classId, classCode } = classResponse.data;
  const classInfo = await httpsCallable(teacherFunctions, "getClassAccessInfo")({ classId });
  assert.equal(classInfo.data.classCode, classCode);
  assert.equal((await httpsCallable(teacherFunctions, "listClasses")()).data.classes.length, 1);
  assert.match(classId, /^[A-Za-z0-9_-]{10,}$/);
  assert.match(classCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  const repeatedClassResponse = await createClass({
    name: "별빛반",
    schoolYear: new Date().getUTCFullYear(),
    gradeBand: "middle",
    requestId: "class_req_001",
  });
  assert.deepEqual(repeatedClassResponse.data, classResponse.data);
  await assert.rejects(createClass({
    name: "다른 이름", schoolYear: new Date().getUTCFullYear(),
    gradeBand: "middle", requestId: "class_req_001",
  }), { code: "functions/already-exists" });

  const registerStudents = httpsCallable(teacherFunctions, "registerStudents");
  const registration = await registerStudents({
    classId,
    displayNames: ["가람", "나래", "다온", "라온"],
    requestId: "students_req_001",
  });
  assert.equal(registration.data.students.length, 4);
  const other = await httpsCallable(otherTeacherFunctions, "createClass")({...createInput, name: "달빛반"});
  assert.notEqual(other.data.classId, classId);
  await signOut(teacherAuth);
  await signInEmulatorGoogle(teacherAuth, adminAuth, teacherUid);
  const classes = (await httpsCallable(teacherFunctions, "listClasses")()).data.classes;
  assert.equal(classes.length, 1);
  assert.equal(classes[0].classId, classId);
  assert.equal(classes[0].memberCount, 4);
  await assert.rejects(httpsCallable(otherTeacherFunctions, "getPrintableCards")({
    classId, studentUids: [registration.data.students[0].studentUid],
  }), {code: "functions/permission-denied"});
  await assert.rejects(httpsCallable(otherTeacherFunctions, "registerStudents")({
    classId, displayNames: ["가람", "나래", "다온", "라온"], requestId: "students_req_001",
  }), { code: "functions/permission-denied" });
  assert.equal(registration.data.requiresCredentialRotation, false);
  const firstStudent = registration.data.students[0];
  assert.match(firstStudent.cardCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
  const secondStudent = registration.data.students[1];
  const printCards = httpsCallable(teacherFunctions, "getPrintableCards");
  const printable = await printCards({classId, studentUids: [firstStudent.studentUid, secondStudent.studentUid]});
  assert.deepEqual(printable.data.cards.map((card) => card.cardCode),
    registration.data.students.slice(0,2).map((student) => student.cardCode));
  assert.deepEqual(printable.data.missingStudentUids, []);
  const cardAudits = await adminDb.collection(`classes/${classId}/auditLogs`).get();
  assert.ok(cardAudits.docs.some((entry) => entry.get("action") === "student.cards_print_read"
    && entry.get("studentUids")?.includes(firstStudent.studentUid)));
  await assert.rejects(httpsCallable(otherTeacherFunctions, "getPrintableCards")({
    classId, studentUids: [firstStudent.studentUid],
  }), {code: "functions/permission-denied"});
  await assert.rejects(getDoc(doc(getFirestore(studentApp), `studentCredentials/${firstStudent.studentUid}`)));
  const storedCode = (await adminDb.doc(`studentCredentials/${firstStudent.studentUid}`).get())
    .get("encryptedCardCode");
  assert.match(storedCode, /^v1:/);
  assert.ok(!storedCode.includes(firstStudent.cardCode));

  await adminDb.doc(`studentCredentials/${secondStudent.studentUid}`).update({
    encryptedCardCode: FieldValue.delete(),
  });
  await adminDb.doc(`classes/${classId}/members/${secondStudent.studentUid}`).update({
    printableCardAvailable: false,
  });
  const unavailable = await printCards({classId, studentUids: [firstStudent.studentUid, secondStudent.studentUid]});
  assert.deepEqual(unavailable.data.cards.map((card) => card.studentUid), [firstStudent.studentUid],
    "teacher list keeps valid codes visible beside a legacy card");
  assert.deepEqual(unavailable.data.missingStudentUids, [secondStudent.studentUid]);
  const reissueMissing = httpsCallable(teacherFunctions, "reissueMissingCards");
  await assert.rejects(httpsCallable(otherTeacherFunctions, "reissueMissingCards")({
    classId, studentUids: [secondStudent.studentUid], requestId: "legacy_reissue_denied",
  }), {code: "functions/permission-denied"});
  await reissueMissing({classId, studentUids: [secondStudent.studentUid], requestId: "legacy_reissue_001"});
  const reprinted = await printCards({classId, studentUids: [secondStudent.studentUid]});
  assert.equal(reprinted.data.cards.length, 1);
  assert.notEqual(reprinted.data.cards[0].cardCode, secondStudent.cardCode);
  await assert.rejects(httpsCallable(studentFunctions, "loginStudent")({
    classCode, cardCode: secondStudent.cardCode,
  }));
  assert.equal((await reissueMissing({classId, studentUids: [secondStudent.studentUid],
    requestId: "legacy_reissue_001"})).data.studentUids[0], secondStudent.studentUid);
  assert.equal((await printCards({classId, studentUids: [secondStudent.studentUid]}))
    .data.cards[0].cardCode, reprinted.data.cards[0].cardCode, "retry must keep the same card");
  const repeatedRegistration = await registerStudents({
    classId,
    displayNames: ["가람", "나래", "다온", "라온"],
    requestId: "students_req_001",
  });
  assert.equal(repeatedRegistration.data.requiresCredentialRotation, true);
  assert.equal(repeatedRegistration.data.students[0].cardCode, "");
  await assert.rejects(registerStudents({
    classId, displayNames: ["다른 이름"], requestId: "students_req_001",
  }), { code: "functions/already-exists" });

  const loginStudent = httpsCallable(studentFunctions, "loginStudent");
  const login = await loginStudent({ classCode, cardCode: firstStudent.cardCode });
  await signInWithCustomToken(studentAuth, login.data.customToken);
  const getStudentHome = httpsCallable(studentFunctions, "getStudentHome");
  const untouched = registration.data.students[2];
  const untouchedCard = { classCode, cardCode: untouched.cardCode };
  await loginStudent(untouchedCard);
  assert.equal((await httpsCallable(teacherFunctions, "getClassAccessInfo")({classId})).data.memberCount, 4);
  assert.deepEqual((await getStudentHome()).data, {
    displayName: "가람", className: "별빛반", gradeBand: "middle", round: null,
  });

  const studentDb = getFirestore(studentApp);
  const ownMember = doc(studentDb, `classes/${classId}/members/${firstStudent.studentUid}`);
  assert.equal((await getDoc(ownMember)).data().displayName, "가람");
  await assert.rejects(
    setDoc(doc(studentDb, `classes/${classId}/members/forbidden-write`), { displayName: "안됨" }),
  );

  const rotate = httpsCallable(teacherFunctions, "rotateStudentCredential");
  const [racingLogin, racingRotation] = await Promise.allSettled([
    loginStudent({ classCode, cardCode: firstStudent.cardCode }),
    rotate({ classId, studentUid: firstStudent.studentUid, requestId: "rotate_req_001" }),
  ]);
  assert.equal(racingRotation.status, "fulfilled");
  const rotated = racingRotation.value;
  if (racingLogin.status === "fulfilled") {
    const payload = JSON.parse(Buffer.from(racingLogin.value.data.customToken.split(".")[1], "base64url").toString("utf8"));
    assert.equal(payload.claims.sessionVersion, 1, "old card must never receive the rotated version");
  }
  assert.notEqual(rotated.data.cardCode, firstStudent.cardCode);
  await assert.rejects(rotate({classId, studentUid:firstStudent.studentUid, requestId:"rotate_req_001"}),
    {code:"functions/failed-precondition"});
  await loginStudent(untouchedCard);
  await assert.rejects(httpsCallable(studentFunctions,"createRightsRequest")({
    kind:"access", requestId:"stale_write_001",
  }),{code:"functions/permission-denied"});

  await assert.rejects(getDoc(ownMember));
  await assert.rejects(getStudentHome(), { code: "functions/permission-denied" });
  await assert.rejects(loginStudent({ classCode, cardCode: firstStudent.cardCode }));
  const newLogin = await loginStudent({ classCode, cardCode: rotated.data.cardCode });
  await signInWithCustomToken(studentAuth, newLogin.data.customToken);
  assert.equal((await getDoc(ownMember)).data().displayName, "가람");
  assert.equal((await getStudentHome()).data.displayName, "가람");

  const setStudentAccess = httpsCallable(teacherFunctions, "setStudentAccess");
  await assert.rejects(setStudentAccess({ classId, studentUid: firstStudent.studentUid,
    status: "blocked", requestId: "students_req_001" }), { code: "functions/already-exists" });
  const blocked = await setStudentAccess({ classId, studentUid: firstStudent.studentUid,
    status: "blocked", requestId: "block_req_001" });
  assert.equal(blocked.data.status, "blocked");
  await assert.rejects(getStudentHome(), { code: "functions/permission-denied" });
  await assert.rejects(loginStudent({ classCode, cardCode: rotated.data.cardCode }));
  const unblocked = await setStudentAccess({ classId, studentUid: firstStudent.studentUid,
    status: "active", requestId: "unblock_req_001" });
  assert.equal(unblocked.data.status, "active");
  await assert.rejects(getStudentHome(), { code: "functions/permission-denied" });
  const resumed = await loginStudent({ classCode, cardCode: rotated.data.cardCode });
  await signInWithCustomToken(studentAuth, resumed.data.customToken);
  assert.equal((await getStudentHome()).data.displayName, "가람");

  // Older cards keep the four-character lookup prefix but use an independent secret.
  const legacy = registration.data.students[3];
  const secret = crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
  await adminDb.doc(`studentCredentials/${legacy.studentUid}`).update({
    ...await hashSecret(secret), encryptedCardCode: FieldValue.delete(),
  });
  await assert.rejects(loginStudent({classCode, cardCode: legacy.cardCode}), {code:"functions/unauthenticated"});
  const oldFormat = await loginStudent({classCode, cardCode: legacy.cardCode + secret});
  await signInWithCustomToken(studentAuth, oldFormat.data.customToken);
  assert.equal((await getStudentHome()).data.displayName, legacy.displayName);

  await adminDb.doc(`teachers/${teacherUid}`).update({ verificationStatus: "suspended" });
  assert.equal((await httpsCallable(teacherFunctions, "getTeacherStatus")()).data.status, "suspended");
  await assert.rejects(httpsCallable(teacherFunctions, "listClasses")(), {
    code: "functions/permission-denied",
  });

  const freshTeacherUid = `teacher-fresh-${crypto.randomUUID().slice(0, 8)}`;
  await adminAuth.createUser({ uid: freshTeacherUid, email: `${freshTeacherUid}@example.test`, displayName: "새 선생님" });
  await signInWithCustomToken(otherTeacherAuth, await adminAuth.createCustomToken(freshTeacherUid));
  await assert.rejects(httpsCallable(otherTeacherFunctions, "getTeacherStatus")(), {
    code: "functions/permission-denied",
  });
  assert.equal((await adminDb.doc(`teachers/${freshTeacherUid}`).get()).exists, false);
  await signInEmulatorGoogle(otherTeacherAuth, adminAuth, freshTeacherUid);
  const freshStatus = await httpsCallable(otherTeacherFunctions, "getTeacherStatus")();
  assert.equal(freshStatus.data.status, "verified");
  const freshDoc = await adminDb.doc(`teachers/${freshTeacherUid}`).get();
  assert.equal(freshDoc.get("verificationStatus"), "verified");
  const freshUser = await adminAuth.getUser(freshTeacherUid);
  assert.equal(freshUser.customClaims?.role, "teacher");
  assert.equal(freshUser.customClaims?.teacherVerified, true);
  assert.deepEqual((await httpsCallable(otherTeacherFunctions, "listClasses")()).data.classes, []);
});
