import {defineJsonSecret} from "firebase-functions/params";
import {schooldocBinding, studentSchooldoc, teacherSchooldoc} from "./schooldoc.js";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertClassTeacher, requireVerifiedTeacher } from "../shared/authorization.js";
import { db } from "../shared/firebase.js";
import { inputFingerprint } from "../shared/idempotency.js";
import { assertCurrentAccess, assertPilotAccess, hasPilotAccess, pilotTeacherVerified } from "../shared/pilot.js";
import { requireActiveStudent } from "../shared/student.js";
import { requireDocumentId, requireRecord, requireText } from "../shared/validation.js";

type Task = {id:string; title:string; description:string; startDate:string; dueDate:string; version:number};
const isDemo = () => process.env.GCLOUD_PROJECT === "demo-manitto" && Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const koreaDate = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul"}).format(new Date());
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function unlinked(): never {
  throw new HttpsError("failed-precondition","학급과 과제 연결을 확인해 주세요.");
}

export function verifiedSchooldocLink(link: Record<string,unknown> | undefined, classId:string, members:string[][]) {
  if (link?.enabled !== true || link.classId !== classId || typeof link.className !== "string" || !link.className.trim()
    || typeof link.endpoint !== "string" || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/class-missions-public$/.test(link.endpoint)
    || typeof link.token !== "string" || !uuid.test(link.token)
    || link.rosterFingerprint !== inputFingerprint(members)) unlinked();
  return {kind:"schooldoc", className:link.className, endpoint:link.endpoint, token:link.token};
}

// D5 is unresolved. Only the local Firebase suite may host an editable practice board.
export const teacherDemoTasks = onCall(async (request) => {
  if (!isDemo()) unlinked();
  const uid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const classRef = db.doc(`classes/${requireDocumentId(input.classId,"학급")}`);
  const boardRef = classRef.collection("demoTasks").doc("board");
  return db.runTransaction(async (tx) => {
    const [group, teacher, board] = await tx.getAll(classRef,db.doc(`teachers/${uid}`),boardRef);
    await assertClassTeacher(group.data(),uid, undefined, tx);
    assertPilotAccess(group.data(),"tasks",uid);
    if (teacher.get("verificationStatus") !== "verified") throw new HttpsError("permission-denied","교사 확인이 필요해요.");
    const tasks = (board.get("tasks") ?? []) as Task[];
    if (input.task === undefined) return {tasks};
    const draft = requireRecord(input.task);
    const id = requireDocumentId(draft.id,"과제");
    const title = requireText(draft.title,"제목",100);
    const {description,dueDate,version} = draft;
    if (!uuid.test(id) || typeof description !== "string" || description.length > 1000
      || typeof version !== "number" || !Number.isSafeInteger(version) || version < 0
      || typeof dueDate !== "string" || !/^\d{4}-\d\d-\d\d$/.test(dueDate)
      || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10) !== dueDate
      || dueDate < koreaDate()) {
      throw new HttpsError("invalid-argument","설명과 마감일을 확인해 주세요.");
    }
    const previous = tasks.find(t => t.id === id);
    if (previous?.version === version+1 && previous.title === title
        && previous.description === description && previous.dueDate === dueDate) return {tasks};
    if ((previous?.version ?? 0) !== version) throw new HttpsError("aborted","과제가 바뀌었어요. 다시 불러와 주세요.");
    if (!previous && tasks.length >= 60) throw new HttpsError("resource-exhausted","과제는 60개까지 등록할 수 있어요.");
    const task = {id,title,description,dueDate,startDate:previous?.startDate ?? koreaDate(), version:version+1};
    const updated = previous ? tasks.map(t => t.id === id ? task : t) : [...tasks,task];
    tx.set(boardRef,{tasks:updated});
    return {tasks:updated};
  });
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function approvedSchooldocLink(tx: FirebaseFirestore.Transaction,
  group: FirebaseFirestore.DocumentSnapshot, members: string[][], owner?: string) {
  if (!hasPilotAccess(group.data(),"tasks", owner) || !await pilotTeacherVerified(group.data(), tx, "schooldoc", owner)) unlinked();
  const link = (await tx.get(group.ref.collection("taskConnections").doc("schooldoc"))).data();
  return verifiedSchooldocLink(link, group.id, members);
}

const students = defineJsonSecret<Record<string,unknown>>("SCHOOLDOC_STUDENTS");
const teachers = defineJsonSecret<Record<string,unknown>>("SCHOOLDOC_TEACHERS");
const local = process.env.FUNCTIONS_EMULATOR === "true" || process.env.GCLOUD_PROJECT === "demo-manitto";

export const teacherLinkedTasks = onCall({secrets:local ? [] : [students,teachers]},async request=>{
  if (isDemo()) unlinked();
  const uid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const classId = requireDocumentId(input.classId,"학급");
  const ref = db.collection("classes").doc(classId);
  const authorize = () => db.runTransaction(async tx=>{
    const group = await tx.get(ref);
    await assertClassTeacher(group.data(),uid,undefined,tx);
    const roster = await tx.get(ref.collection("members").limit(41));
    if (group.get("memberCount")!==roster.size) unlinked();
    const members = roster.docs.map(d=>[d.id,d.get("displayName")]);
    const board = await approvedSchooldocLink(tx,group,members,uid);
    const teacherMap = teachers.value();
    const studentMap = students.value();
    const rawCredentials = isPlainRecord(teacherMap) && Object.hasOwn(teacherMap, classId) ? teacherMap[classId] : undefined;
    const rawConfig = isPlainRecord(studentMap) && Object.hasOwn(studentMap, classId) ? studentMap[classId] : undefined;
    if (!isPlainRecord(rawCredentials) || !isPlainRecord(rawConfig)) unlinked();
    if (rawCredentials.boardId !== rawConfig.boardId) unlinked();
    return schooldocBinding(board,members,{...rawConfig,teacherUid:rawCredentials.teacherUid,
      accessToken:rawCredentials.accessToken,expiresAt:rawCredentials.expiresAt},{teacher:uid});
  });
  return teacherSchooldoc(authorize,input);
});

export const studentTasks = onCall({secrets:local ? [] : [students]},async (request) => {
  const {classRef,uid} = await requireActiveStudent(request);
  const input = requireRecord(request.data);
  const {missionId,status} = input;
  if (Object.keys(input).some(k => !["identity","missionId","status"].includes(k))
    || ((missionId !== undefined || status !== undefined)
      && (typeof missionId !== "string" || !uuid.test(missionId) || (status !== "reported" && status !== "unmarked")))) {
    throw new HttpsError("invalid-argument","과제 요청을 확인해 주세요.");
  }
  const resolve = () => db.runTransaction(async (tx) => {
    const [group, roster] = await Promise.all([tx.get(classRef),tx.get(classRef.collection("members").limit(41))]);
    await assertCurrentAccess(group.data(), tx);
    assertPilotAccess(group.data(),"tasks");
    const me = roster.docs.find(d => d.id === uid);
    if (group.get("status") !== "active" || me?.get("accessStatus") !== "active"
      || me.get("sessionVersion") !== request.auth?.token.sessionVersion) {
      throw new HttpsError("permission-denied","입장 상태가 변경되었어요.");
    }
    const identity = requireText(me.get("displayName"),"학생 이름",20);
    if ((input.identity !== undefined && input.identity !== identity) || roster.size > 40 || group.get("memberCount") !== roster.size) unlinked();
    if (!isDemo()) {
      const members = roster.docs.map(d => [d.id,d.get("displayName")]);
      const board = await approvedSchooldocLink(tx,group,members);
      const studentMap = students.value();
      const rawConfig = isPlainRecord(studentMap) && Object.hasOwn(studentMap, group.id) ? studentMap[group.id] : undefined;
      if (!isPlainRecord(rawConfig)) unlinked();
      return {kind:"remote" as const,identity,link:schooldocBinding(board,members,rawConfig,{student:uid})};
    }
    const checksRef = classRef.collection("demoTaskChecks").doc(uid);
    const [board, previous] = await tx.getAll(classRef.collection("demoTasks").doc("board"),checksRef);
    if (!board.exists) unlinked();
    const tasks = board.get("tasks") as Task[];
    const checks = (previous.get("checks") ?? {}) as Record<string,string>;
    if (typeof missionId === "string") {
      const task = tasks.find(item => item.id === missionId);
      if (!task || task.startDate > koreaDate() || task.dueDate < koreaDate()) unlinked();
      if (status === "reported") checks[missionId] ??= new Date().toISOString();
      else delete checks[missionId];
      tx.set(checksRef,{checks});
    }
    const missions = tasks.map(({id,title,description,startDate,dueDate}) => ({
      id,title,description,startDate,dueDate,requiresConfirmation:false,status:"open",
      check:checks[id] ? "reported" : "unmarked", checkedAt:checks[id] ?? null,
    }));
    return {kind:"demo" as const, view:{className:group.get("name"),studentName:identity,missions}};
  });
  const first=await resolve();
  if (first.kind==="demo") return first;
  let initial=true;
  return studentSchooldoc(async ()=>{
    const current=initial ? first : await resolve();
    initial=false;
    if (current.kind!=="remote" || current.identity!==first.identity) unlinked();
    return current.link;
  },first.identity,typeof missionId==="string" && (status==="reported" || status==="unmarked") ? {missionId,status} : undefined);
});
