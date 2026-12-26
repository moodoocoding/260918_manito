import { virtualDevelopment, virtualPilot } from "./virtual-policy.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { db } from "../functions/lib/shared/firebase.js";
import { approvedSchooldocLink, studentTasks, teacherDemoTasks, verifiedSchooldocLink } from "../functions/lib/classes/taskConnection.js";
import { inputFingerprint } from "../functions/lib/shared/idempotency.js";

const suffix = randomUUID();
const classes = ["a","b"].map(x => db.doc(`classes/tasks-${x}-${suffix}`));
const [a,b] = classes;
const teacherUid = "owner-" + suffix;
const teacher = (ref, task) => teacherDemoTasks.run({ data: { classId: ref.id, task },
  auth: { uid: teacherUid, token: { role: "teacher", teacherVerified: true, firebase: { sign_in_provider:"google.com" } } } });
const student = (ref, input = {}, version = 1, uid = "a") => studentTasks.run({
  auth: { uid, token: { role: "student",pilotVersion:"v1", classId: ref.id, memberId: uid, sessionVersion: version } },
  data: { identity: uid === "a" ? "가상 하나" : "가상 둘", ...input },
});
const member = (name) => ({displayName:name, accessStatus:"active", sessionVersion:1});
const draft = {id: randomUUID(), title:"책 읽기", description:"한 쪽 읽기", dueDate:"2099-12-31", version:0};
const fails = code => error => error.code === code;
let ready = false;
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== "demo-manitto") throw Error("demo-manitto emulator required");
  ready = true;
  await virtualDevelopment(db);
  await db.doc(`teachers/${teacherUid}`).set({verificationStatus:"verified", pilotApproved:true});
  for (const ref of classes) {
    await ref.set({name:"가상 학급", schoolYear:new Date().getUTCFullYear(), status:"active", memberCount:2, teacherUids:[ref === a ? teacherUid : "other"]});
    await ref.collection("members").doc("a").set(member("가상 하나"));
    await ref.collection("members").doc("b").set(member("가상 둘"));
  }
});
after(async () => {
  if (!ready) return;
  await Promise.all(classes.map(ref => db.recursiveDelete(ref)));
  await db.doc(`teachers/${teacherUid}`).delete();
});

test("unlinked, mismatched and stale students cannot connect to a class task", async () => {
  await assert.rejects(student(b), fails("failed-precondition"));
  await assert.rejects(student(a, {}, 0), fails("permission-denied"));
  await assert.rejects(student(a, {classId:b.id}), fails("invalid-argument"));
  await assert.rejects(student(a, {identity:"가상 둘"}), fails("failed-precondition"));
  const pilot = {active:true,teacherUid,services:["manitto"],policyVersion:"v1"};
  await a.update({pilot});
  await assert.rejects(student(a), fails("permission-denied"));
  await assert.rejects(teacher(a,draft), fails("permission-denied"));
  await a.update({pilot:{...pilot, services:["tasks"]}});
});

test("server requires an approved local class, matching roster and public Schooldoc board", () => {
  const members = [["a","가상 하나"],["b","가상 둘"]];
  const board = { className:"연결 학급", token:randomUUID(),endpoint:"https://virtual-fixture.supabase.co/functions/v1/class-missions-public" };
  const mapping = {enabled:true,classId:a.id,rosterFingerprint:inputFingerprint(members),...board};
  assert.deepEqual(verifiedSchooldocLink(mapping,a.id,members),{kind:"schooldoc",...board});
  for (const wrong of [undefined,{...mapping,classId:b.id},{...mapping,enabled:false},
    {...mapping,rosterFingerprint:inputFingerprint(members.slice(1))},
    {...mapping,endpoint:board.endpoint.replace("-public","-admin")},{...mapping,token:"not-a-public-uuid"}]) {
    assert.throws(() => verifiedSchooldocLink(wrong,a.id,members),fails("failed-precondition"));
  }
});

test("only the class teacher authors local tasks, including retries and version conflicts", async () => {
  await assert.rejects(teacher(b,draft), fails("permission-denied"));
  const first = await teacher(a, draft);
  assert.equal(first.tasks.length,1);
  assert.equal(first.tasks[0].version,1);
  assert.deepEqual(await teacher(a,draft), first);
  const change = {...draft,version:1,title:"독서 시간"};
  const edited = await teacher(a,change);
  assert.deepEqual(await teacher(a),edited);
  assert.equal(edited.tasks[0].version,2);
  await assert.rejects(teacher(a,{...change,title:"수정 충돌"}), fails("aborted"));
  assert.equal((await student(a)).view.missions[0].title,change.title);
  await assert.rejects(student(b), fails("failed-precondition"));
});

test("student reports, reloads and cancels only their own task with unique current identity",async () => {
  const initial = (await student(a)).view;
  assert.equal(initial.missions[0].check, "unmarked");
  const command = { missionId:draft.id, status:"reported" };
  await a.collection("members").doc("b").update({displayName:"가상 하나"});
  assert.equal((await student(a,command)).view.missions[0].check,"reported");
  assert.equal((await student(a,{identity:"가상 하나"},1,"b")).view.missions[0].check,"unmarked");
  await student(a,{...command,status:"unmarked"});
  await a.collection("members").doc("b").update({displayName:"가상 둘"});
  assert.deepEqual((await student(a)).view,initial);
  const submitted = (await student(a,command)).view;
  assert.equal(submitted.missions[0].check,"reported");
  assert.deepEqual((await student(a,command)).view,submitted);
  assert.deepEqual((await student(a)).view,submitted);
  assert.equal((await student(a,{},1,"b")).view.missions[0].check,"unmarked");
  await assert.rejects(student(a,{missionId:randomUUID(),status:"reported"}), fails("failed-precondition"));
  await assert.rejects(student(a,{missionId:draft.id,status:"confirmed"}), fails("invalid-argument"));
  await student(a,{...command,status:"unmarked"});
  assert.deepEqual((await student(a)).view,initial);
});

test("the task limit permits a sixtieth task and edits but rejects a new sixty-first task", async () => {
  const board = a.collection("demoTasks").doc("board");
  const initial = Array.from({length:59}, () => ({...draft, id:randomUUID(), startDate:"2025-01-01", version:1}));
  await board.set({tasks:initial});
  const last = {...draft, id:randomUUID(), title:"가".repeat(100), description:"나".repeat(1000)};
  const saved = await teacher(a,last);
  assert.equal(saved.tasks.length,60);
  await assert.rejects(teacher(a,{...last,id:randomUUID()}), fails("resource-exhausted"));
  const modified = await teacher(a,{...last,version:1,title:"목록 끝"});
  assert.equal(modified.tasks.length,60);
  assert.equal((await student(a)).view.missions.at(-1).title,"목록 끝");
  assert.equal((await b.collection("demoTasks").doc("board").get()).exists,false);
});

test("Schooldoc requires both class services and separate current provider approval", async t => {
  const policy = await virtualPilot(t, db, ["ai"]);
  const members = [["a","가상 하나"],["b","가상 둘"]];
  const board = {className:"연결 학급",token:randomUUID(),endpoint:"https://virtual-fixture.supabase.co/functions/v1/class-missions-public"};
  await a.update({pilot:{active:true,teacherUid,policyVersion:"v1",services:["tasks","schooldoc"]}});
  await a.collection("taskConnections").doc("schooldoc").set({
    enabled:true,classId:a.id,rosterFingerprint:inputFingerprint(members),...board
  });
  const link = () => db.runTransaction(async tx => approvedSchooldocLink(tx,await tx.get(a),members));
  await assert.rejects(link(), fails("failed-precondition"));
  await policy.update({transfers:["schooldoc"]});
  assert.deepEqual(await link(),{kind:"schooldoc",...board});
  await a.update({"pilot.services":["tasks"]});
  await assert.rejects(link(), fails("failed-precondition"));
  await a.update({"pilot.services":["schooldoc"]});
  await assert.rejects(link(), fails("failed-precondition"));
  await a.update({"pilot.services":["tasks","schooldoc"]});
  await policy.update({transfers:[]});
  await assert.rejects(link(), fails("failed-precondition"));
});
