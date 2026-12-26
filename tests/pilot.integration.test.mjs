import { virtualDevelopment, virtualPilot } from "./virtual-policy.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID as id } from "node:crypto";
import test from "node:test";
import { FieldValue } from "firebase-admin/firestore";
import { auth, db } from "../functions/lib/shared/firebase.js";
import * as api from "../functions/lib/index.js";

// No deployed endpoint and no live credentials. Only freshly generated fixture IDs are used.
async function fixture(t) {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-manitto");
  for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
    assert.match(host ?? "", /^(?:localhost|127\.0\.0\.1):\d+$/);
  }
  process.env.CARD_PRINT_KEY ??= randomBytes(32).toString("base64");
  const teacherUid = "test-" + id();
  await virtualDevelopment(db);
  const teacherDoc = db.collection("teachers").doc(teacherUid);
  const teacher = (data) => ({
    data,
    auth: {
      uid: teacherUid,
      token: { firebase: { sign_in_provider: "google.com" }, role: "teacher", teacherVerified: true },
    },
  });
  await teacherDoc.set({ verificationStatus: "verified", pilotApproved:true });
  const { classId, classCode } = await api.createClass.run(
    teacher({
      schoolYear: new Date().getUTCFullYear(),
      gradeBand: "middle",
      name: "가상 학급",
      requestId: id(),
    })
  );
  const group = db.collection("classes").doc(classId);
  const pilot = { active: true, policyVersion: "v1", teacherUid, services: ["manitto", "mail"] };
  const register = () =>
    api.registerStudents.run(teacher({ classId, displayNames: ["가상 하나", "가상 둘"], requestId: id() }));
  await group.update({ pilot: null });
  await assert.rejects(register(), { code: "permission-denied" });
  await group.update({ pilot });
  const { students } = await register();
  const [{ studentUid, cardCode }, other] = students;
  const student = (data) => ({
    data,
    auth: {
      uid: studentUid,
      token: {
        role: "student",pilotVersion:"v1",
        classId,
        memberId: studentUid,
        sessionVersion: 1,
      },
    },
  });
  const login = (pilotVersion = "v1") => api.loginStudent.run({ data: { classCode, cardCode, pilotVersion } });
  t.after(async () => {
    for (const s of students) {
      const ref = db.collection("studentCredentials").doc(s.studentUid);
      const digest = (await ref.get()).get("lookupDigest");
      if (digest) await db.collection("studentCredentialLookups").doc(digest).delete();
      await ref.delete();
    }
    await db.recursiveDelete(group);
    await teacherDoc.delete();
    await db.collection("classCodes").doc(classCode).delete();
  });
  return { teacher, student, teacherDoc, studentUid, other, group, classId, pilot, register, login };
}

test("suspension blocks new and returning students, an approved owner can still resolve a report", async (t) => {
  const { teacher, student, teacherDoc, group, classId, pilot, register, login } = await fixture(t);
  const home = () => api.getStudentHome.run(student({pilotVersion:"v1"}));
  const report = () =>
    api.createTeacherMail.run(student({ kind: "report", report: { incident: "모의 상황" }, requestId: id() }));
  const { mailId } = await report();
  const letter = await api.createTeacherMail.run(
    student({ kind: "letter", letter: { body: "연습" }, requestId: id() })
  );
  assert.equal((await group.collection('reportAlerts').get()).size,1);
  assert.equal((await group.collection("reportAlerts").doc(letter.mailId).get()).exists,false);
  const original = await home();
  await group.update({ "pilot.services": [] });
  assert.deepEqual((await home()).services, []);
  await assert.rejects(report(), { code: "permission-denied" });
  await assert.rejects(api.listStudentRounds.run(student(null)), { code: "permission-denied" });
  await assert.rejects(api.getTeacherMail.run(teacher({ classId, mailId: letter.mailId })), {
    code: "permission-denied",
  });
  await group.update({ "pilot.active": false });
  const {classes,reportClasses} = await api.listClasses.run(teacher(null));
  assert.deepEqual(classes,[]);
  assert.equal(reportClasses[0].classId,classId);
  assert.deepEqual(Object.keys(reportClasses[0]).sort(),["classId","name","schoolYear"]);
  await assert.rejects(api.getClassAccessInfo.run(teacher({classId})),{code:"permission-denied"});
  await assert.rejects(login(), { code: "unauthenticated" });
  await assert.rejects(home(), { code: "permission-denied" });
  await assert.rejects(register(), { code: "permission-denied" });
  const read = () => api.getTeacherMail.run(teacher({ classId, mailId }));
  await teacherDoc.update({ verificationStatus: "suspended" });
  await assert.rejects(read(), { code: "permission-denied" });
  await group.update({ pilot });
  await assert.rejects(home(), { code: "permission-denied" });
  await assert.rejects(login(), { code: "unauthenticated" });
  await group.update({ "pilot.active": false });
  await teacherDoc.update({ verificationStatus: "verified", pilotApproved:true });
  const list = await api.listTeacherMail.run(teacher({ classId, kind: "report", status: "received" }));
  assert.equal(list.items.length, 1);
  assert.equal((await read()).kind, "report");
  const result = await api.resolveTeacherMail.run(
    teacher({ classId, mailId, resolution: "가상 처리", requestId: id() })
  );
  assert.equal(result.status, "resolved");
  await group.update({ pilot });
  assert.deepEqual(await home(), original);
  assert.equal((await login()).classId, classId);
});

test("virtual correction and deletion resume after roster removal, then purge expired fixture copies", async (t) => {
  const { teacher, student, studentUid, other, group, classId, login } = await fixture(t);
  const rights = (kind) => api.createRightsRequest.run(student({ kind, requestId: id() }));
  const { rightsRequestId: correction } = await rights("correction");
  const requests = group.collection("rightsRequests");
  const list = () => api.getRightsRequestsForTeacher.run(teacher({ classId }));
  assert.equal((await list()).requests[0].status, "received");
  const displayName = "가상 정정";
  const corrected = teacher({ classId, studentUid, displayName, requestId: correction });
  await api.updateStudentName.run(corrected);
  assert.equal((await api.getStudentHome.run(student({pilotVersion:"v1"}))).displayName, displayName);
  await requests.doc(correction).update({ status: "completed" });
  assert.equal((await api.listMyRightsRequests.run(student(null))).requests[0].status, "completed");

  const { rightsRequestId: deletion } = await rights("deletion");
  const target = requests.doc(deletion);
  const approved = await target.get();
  assert.equal(approved.get("kind"), "deletion");
  assert.equal(approved.get("studentUid"), studentUid);
  const credential = db.collection("studentCredentials").doc(studentUid);
  const lookup = db.collection("studentCredentialLookups").doc((await credential.get()).get("lookupDigest"));
  const member = group.collection("members").doc(studentUid);
  const backup = group.collection("demoBackups").doc(studentUid);
  const snapshot = group.collection("demoTaskChecks").doc(studentUid);
  const hold = group.collection("demoHolds").doc(deletion);
  await auth.createUser({ uid: studentUid });
  await backup.create({ displayName });
  await snapshot.create({ check: "reported" });
  await hold.create({ studentUid, reason: "synthetic-safety-hold", released: false });
  await target.update({ status: "processing" });
  const remove = teacher({ classId, studentUid, requestId: deletion });
  await api.removeStudentMember.run(remove);
  await assert.rejects(login(), { code: "unauthenticated" });
  await assert.rejects(api.getStudentHome.run(student({pilotVersion:"v1"})), { code: "permission-denied" });
  // Stop here to model an interrupted job. Roster removal alone leaves Auth, copies and command results.
  assert.equal((await auth.getUser(studentUid)).uid, studentUid);
  assert.equal((await target.get()).get("status"), "processing");
  assert.ok((await backup.get()).exists && (await snapshot.get()).exists);
  await api.removeStudentMember.run(remove);
  assert.equal((await group.get()).get("memberCount"), 1);
  await auth.deleteUser(studentUid);
  await assert.rejects(auth.getUser(studentUid), { code: "auth/user-not-found" });
  const batch = db.batch();
  batch.delete(snapshot);
  for (const command of (await group.collection("commands").get()).docs) {
    const students = command.get("result.students");
    if (students)
      batch.update(command.ref, { "result.students": students.filter((s) => s.studentUid !== studentUid) });
    if (command.get("result.studentUid") === studentUid) batch.update(command.ref, { result: {} });
  }
  for (const doc of (await group.collection("rightsCommands").where("requestedBy", "==", studentUid).get()).docs) {
    batch.delete(doc.ref);
  }
  for (const request of (await requests.where("studentUid", "==", studentUid).get()).docs) {
    batch.update(request.ref, { studentUid: FieldValue.delete(), note: FieldValue.delete(), status: "held" });
  }
  await batch.commit();
  for (const ref of [credential, lookup, member, snapshot]) assert.equal((await ref.get()).exists, false);
  assert.ok((await group.collection("members").doc(other.studentUid).get()).exists);
  assert.ok((await backup.get()).exists && (await hold.get()).exists);
  assert.equal((await group.collection("auditLogs").where("action", "==", "student.removed").get()).size, 1);
  // Explicit simulated release, without choosing a real retention period.
  await hold.update({ released: true });
  const expiry = db.batch();
  for (const ref of [hold, backup]) expiry.delete(ref);
  for (const audit of (await group.collection("auditLogs").where("studentUid", "==", studentUid).get()).docs) {
    expiry.update(audit.ref, { studentUid: FieldValue.delete() });
  }
  for (const ref of [target, requests.doc(correction)]) expiry.update(ref, { status: "completed" });
  await expiry.commit();
  for (const ref of [hold, backup]) assert.equal((await ref.get()).exists, false);
  for (const collection of ["commands", "auditLogs", "rightsCommands", "rightsRequests"]) {
    const docs = (await group.collection(collection).get()).docs;
    assert.ok(docs.every((doc) => !JSON.stringify(doc.data()).includes(studentUid)));
  }
  assert.equal((await list()).requests.filter((r) => r.status === "completed").length, 2);
});

test("strict pilot rejects old web, stale approvals, repeated commands and invalid policy without changing the roster", async t => {
  const { teacher, student, teacherDoc, studentUid, group, classId, pilot, login, register } = await fixture(t);
  const policy = await virtualPilot(t, db);
  const ready = (await policy.get()).data();
  const home = () => api.getStudentHome.run(student({pilotVersion:"v1"}));
  const access = () => api.getClassAccessInfo.run(teacher({classId}));
  const requestId = id();
  const switchOn = () => api.setStudentAccess.run(teacher({classId, studentUid, status:"active", requestId}));
  const denied = (promise) => assert.rejects(promise,{code:"permission-denied"});
  const unauth = (promise) => assert.rejects(promise,{code:"unauthenticated"});
  assert.equal((await login()).classId,classId);
  await unauth(login(null));
  await unauth(login("v0"));
  await denied(api.getStudentHome.run(student(null)));
  const stale = student({pilotVersion:"v1"});
  delete stale.auth.token.pilotVersion;
  await denied(api.getStudentHome.run(stale));
  await denied(api.listMyTeacherMail.run({...stale,data:null}));
  await home();
  await access();
  const originalCount = (await group.get()).get("memberCount");
  const submit = () => api.createTeacherMail.run(student({
    kind:"letter", letter:{body:"가상 요청"}, requestId,
  }));
  const {mailId} = await submit();
  const rejectAll = async () => {
    await unauth(login());
    for (const call of [home, register, switchOn, access, submit]) await denied(call());
  };
  await group.update({pilot:FieldValue.delete()});
  await rejectAll();
  assert.deepEqual((await api.listClasses.run(teacher(null))).classes,[]);
  await group.update({pilot});
  for (const invalid of [{...ready,enabled:false},{...ready,policyVersion:""}, {...ready,transfers:["unknown"]}]) {
    await policy.set(invalid);
    await rejectAll();
  }
  await policy.set(ready);
  for (const state of [{pilotApproved:false}, {verificationStatus:"pending",pilotApproved:true}]) {
    await teacherDoc.update(state);
    assert.equal((await api.getTeacherStatus.run(teacher(null))).status,"pending");
    await rejectAll();
  }
  await teacherDoc.update({verificationStatus:"verified",pilotApproved:true});
  await group.update({"pilot.services":["board"]});
  await denied(submit());
  await denied(api.listMyTeacherMail.run(student(null)));
  await denied(api.listStudentRounds.run(student(null)));
  await denied(api.studentTasks.run(student({identity:"가상 하나"})));
  assert.equal((await api.getStudentClassNotice.run(student(null))).postedText,null);
  await group.update({pilot});
  assert.equal((await submit()).mailId,mailId);
  assert.equal((await group.get()).get("memberCount"),originalCount);
  assert.equal((await group.collection("teacherMailSecrets").get()).size,1);
  await policy.delete();
  const dev = db.doc("system/development");
  await dev.delete();
  try { await rejectAll(); } finally { await dev.set({virtualOnly:true}); }
});

test("Google admission does not grant class or administrator access", async t => {
  await virtualPilot(t,db);
  const uid = id();
  const teacher = db.doc(`teachers/${uid}`);
  const request = {auth:{uid,token:{firebase:{sign_in_provider:"google.com"}}},data:null};
  await assert.rejects(api.getTeacherStatus.run({auth:{uid,token:{firebase:{sign_in_provider:"password"}}}}), {code:"permission-denied"});
  assert.equal((await api.getTeacherStatus.run(request)).status,"verified");
  const requestId = id();
  const {classId,classCode,pendingApproval} = await api.createClass.run({...request,
    data:{name:"새 학급",gradeBand:"middle",schoolYear:new Date().getUTCFullYear(),requestId}});
  t.after(async()=>{
    await db.recursiveDelete(db.doc("classes/"+classId));
    await db.doc("classCodes/"+classCode).delete();
    await db.doc("teacherCommands/"+uid+"_"+requestId).delete();
    await teacher.delete();
  });
  assert.equal(pendingApproval,true);
  const list = await api.listClasses.run(request);
  assert.equal(list.classes.length,0);
  assert.equal(list.pendingClasses[0].classId,classId);
  assert.equal(list.reportClasses,undefined);
  assert.equal((await teacher.get()).get("admin"),undefined);
  await assert.rejects(api.getClassAccessInfo.run({...request,data:{classId}}),{code:"permission-denied"});
  await teacher.update({pilotApproved:false});
  assert.equal((await api.getTeacherStatus.run(request)).status,"pending");
  await assert.rejects(api.listClasses.run(request), {code:"permission-denied"});
});

test("teacher can narrow services but cannot expand or overwrite a newer choice", async t=>{
  const {teacher, student, classId,group} = await fixture(t);
  const save = (selectedServices,serviceVersion=0) => api.setClassServices.run(teacher({classId,selectedServices,serviceVersion}));
  await assert.rejects(save(["tasks"]),{code:"permission-denied"});
  assert.deepEqual((await save(["manitto"])).selectedServices,["manitto"]);
  await assert.rejects(save(["mail"]),{code:"aborted"});
  await assert.rejects(api.listMyTeacherMail.run(student(null)),{code:"permission-denied"});
  await group.update({activeRoundId:id()});
  await assert.rejects(save(["mail"],1),{code:"failed-precondition"});
  assert.equal((await save(["mail","manitto"],1)).serviceVersion,2);
});

test("year end rejects the old card and active session while keeping teacher records",async t=>{
  const {teacher,student,login,group,classId} = await fixture(t);
  await group.update({schoolYear:2020});
  await assert.rejects(login());
  await assert.rejects(api.getStudentHome.run(student({pilotVersion:"v1"})));
  assert.equal((await api.getClassAccessInfo.run(teacher({classId}))).memberCount,2);
});

test("replayed report queues one content-free notification for the registered Google address",async t=>{
  const {prepareReportEmail}=await import("../functions/lib/classes/reportNotifications.js");
  const {student,group,teacherDoc} = await fixture(t);
  const config = db.doc("system/reportEmail");
  const uid = teacherDoc.id, email = uid+"@example.test";
  await auth.createUser({uid,email,emailVerified:true});
  await auth.updateUser(uid,{providerToLink:{uid,providerId:"google.com",email}});
  t.after(async()=>{ await config.delete();await auth.deleteUser(uid); });
  const data = {kind:"report",report:{incident:"모의상황기록"},requestId:id()};
  const {mailId} = await api.createTeacherMail.run(student(data));
  await api.createTeacherMail.run(student(data));
  const alerts = group.collection("reportAlerts");
  const notice = alerts.doc(mailId), outbox=db.doc("mail/"+mailId);
  t.after(()=>outbox.delete());
  assert.equal((await alerts.get()).size,1);
  await prepareReportEmail(notice);
  assert.equal((await outbox.get()).exists,false);
  await config.set({enabled:true});
  await Promise.all([prepareReportEmail(notice),prepareReportEmail(notice)]);
  const payload=(await outbox.get()).data();
  assert.deepEqual(payload?.to,[email]);
  assert.doesNotMatch(JSON.stringify(payload.message),/모의상황기록|가상|https?:/);
  assert.equal((await notice.get()).get("status"),"queued");
});

test("explicit deletion automatically removes the synthetic unused account without creating a backup",async t=>{
  const {teacher,student,studentUid,group,other,classId,login}=await fixture(t);
  // The fixture has no season, incident or connected provider. Never run this against an existing class.
  assert.equal((await group.collection("rounds").get()).empty,true);
  assert.equal((await group.collection("teacherMailSecrets").get()).empty,true);
  await auth.createUser({uid:studentUid});
  t.after(()=>auth.deleteUser(studentUid).catch(()=>{}));
  const card=db.doc("studentCredentials/"+studentUid);
  const lookup=db.doc("studentCredentialLookups/"+(await card.get()).get("lookupDigest"));
  const check=group.collection("demoTaskChecks").doc(studentUid);
  await check.set({checks:{}});
  const process=async request=>{
    const {rightsRequestId}=await api.createRightsRequest.run(student(request));
    const ref=group.collection("rightsRequests").doc(rightsRequestId);
    const submitted=await ref.get();
    if (submitted.get("kind")!=="deletion" || submitted.get("studentUid")!==studentUid) return;
    await api.removeStudentMember.run(teacher({classId,studentUid,requestId:rightsRequestId}));
    await auth.deleteUser(studentUid);
    const batch=db.batch();
    batch.delete(check);
    for (const cmd of (await group.collection("commands").get()).docs) {
      const members=cmd.get("result.students");
      if (members) batch.update(cmd.ref,{"result.students":members.filter(s=>s.studentUid!==studentUid)});
      if (cmd.get("result.studentUid")===studentUid) batch.update(cmd.ref,{result:{}});
    }
    for (const doc of (await group.collection("rightsCommands").where("requestedBy","==",studentUid).get()).docs) batch.delete(doc.ref);
    for (const doc of (await group.collection("auditLogs").where("studentUid","==",studentUid).get()).docs) {
      batch.update(doc.ref,{studentUid:FieldValue.delete()});
    }
    batch.set(ref,{kind:"deletion",status:"completed"});
    await batch.commit();
  };
  await process({kind:"deletion",note:"가상 삭제 요청",requestId:id()});
  for (const ref of [card,lookup,check,group.collection("members").doc(studentUid)]) assert.equal((await ref.get()).exists,false);
  await assert.rejects(auth.getUser(studentUid),{code:"auth/user-not-found"});
  await assert.rejects(login(),{code:"unauthenticated"});
  assert.equal((await group.collection("demoBackups").get()).empty,true);
  assert.ok((await group.collection("members").doc(other.studentUid).get()).exists);
});
