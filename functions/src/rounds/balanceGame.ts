import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import blossom from "edmonds-blossom-fixed";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { warn } from "firebase-functions/logger";
import { assertClassTeacher, requireVerifiedTeacher } from "../shared/authorization.js";
import { db } from "../shared/firebase.js";
import { assertSameCommand, inputFingerprint } from "../shared/idempotency.js";
import { assertPilotAccess, assertCurrentAccess } from "../shared/pilot.js";
import { assertStudentTransaction, requireActiveStudent } from "../shared/student.js";
import { requireDocumentId, requireRecord, requireRequestId } from "../shared/validation.js";

const gameDocId = "current";
const questionSet = [
  { id: "q1", a: "고양이", b: "강아지" },
  { id: "q2", a: "후라이드 치킨", b: "양념 치킨" },
  { id: "q3", a: "짬뽕", b: "짜장면" },
  { id: "q4", a: "민트초코 좋아", b: "민트초코 싫어" },
  { id: "q5", a: "탕수육 찍먹", b: "탕수육 부먹" },
  { id: "q6", a: "6교시 내내 음악", b: "6교시 내내 미술" },
  { id: "q7", a: "쉬는 시간에 책 읽기", b: "쉬는 시간에 그림 그리기" },
  { id: "q8", a: "비 오는 날 실내 놀이", b: "맑은 날 운동장 놀이" },
  { id: "q9", a: "수학 퀴즈 풀기", b: "새로운 낱말 배우기" },
  { id: "q10", a: "소풍에서 보물찾기", b: "소풍에서 자연 관찰" },
] as const;
type Choice = "A" | "B";
type Pair = { a: string; b: string; score: number };

export function balanceMatchingFailureDetails(error: unknown) {
  return error instanceof HttpsError ? {category:"state-check",reason:error.code} : {category:"matching-failed"};
}

type ActiveStudent = Awaited<ReturnType<typeof requireActiveStudent>>;

function refs(classId: string) {
  const classRef = db.doc(`classes/${classId}`);
  return { classRef, sessionRef: classRef.collection("balanceGameSecrets").doc(gameDocId),
    publicRef: classRef.collection("balanceGamePublic").doc("progress") };
}

function rosterIds(roster: FirebaseFirestore.QuerySnapshot) {
  return roster.docs.map((member) => member.id).sort();
}

function validRosterSize(count: number) {
  return count >= 2 && count <= 40 && count % 2 === 0;
}

function assertRosterSize(ids: string[]) {
  if (!validRosterSize(ids.length)) {
    throw new HttpsError("failed-precondition", "짝을 정하려면 학급의 참가 학생이 2명 이상이고 짝수여야 해요. 질문을 살펴보며 선생님의 명단 준비를 기다려 주세요." );
  }
}

async function activeRoster(tx: FirebaseFirestore.Transaction, student: ActiveStudent) {
  const classDoc = await assertStudentTransaction(tx, student.classId, student.uid,
    student.member.get("sessionVersion"), "", false);
  assertPilotAccess(classDoc.data(), "balance");
  const roster = await tx.get(student.classRef.collection("members").where("accessStatus", "==", "active"));
  const ids = rosterIds(roster);
  if (!ids.includes(student.uid)) throw new HttpsError("permission-denied", "이번 자리바꾸기 참가자가 아니에요.");
  assertRosterSize(ids);
  return roster;
}

function assertSameRoster(session: FirebaseFirestore.DocumentSnapshot, ids: string[], uid?: string) {
  if (!session.exists) {
    throw new HttpsError("permission-denied", "이번 자리바꾸기 참가자가 아니에요.");
  }
  if (JSON.stringify(session.get("participantUids")) !== JSON.stringify(ids)) {
    throw new HttpsError("failed-precondition", "학급 명단이 바뀌었어요. 선생님께 새 자리바꾸기 준비를 부탁해 주세요.");
  }
  if (uid && !session.get("participantUids")?.includes(uid)) {
    throw new HttpsError("permission-denied", "이번 자리바꾸기 참가자가 아니에요.");
  }
}

function gameIdOf(session: FirebaseFirestore.DocumentSnapshot): string | null {
  return session.exists ? session.get("gameId") ?? gameDocId : null;
}

function assertGameId(session: FirebaseFirestore.DocumentSnapshot, gameId: unknown) {
  // Old clients can only address the original, never a teacher-created replacement.
  if ((gameId === undefined ? gameDocId : gameId) !== gameIdOf(session)) {
    throw new HttpsError("failed-precondition", "새 자리바꾸기가 시작됐어요. 다시 열어 주세요.");
  }
}

function initializeSession(tx: FirebaseFirestore.Transaction, classId: string,
  roster: FirebaseFirestore.QuerySnapshot, gameId: string) {
  const {sessionRef, publicRef} = refs(classId);
  const ids = rosterIds(roster);
  const names = Object.fromEntries(roster.docs.map(member => [member.id, String(member.get("displayName") ?? "학생")]));
  const participantKeys = Object.fromEntries(ids.map(uid => [uid, randomUUID()]));
  tx.set(sessionRef, {gameId, state:"collecting", participantUids:ids, participantKeys, names, choicesSubmitted:0,
    createdAt:FieldValue.serverTimestamp(), updatedAt:FieldValue.serverTimestamp()});
  tx.set(publicRef, {gameId, state:"collecting", participantCount:ids.length, completedCount:0, completedNames:[],
    updatedAt:FieldValue.serverTimestamp()});
}

async function teacherSession(tx: FirebaseFirestore.Transaction, classId: string, teacherUid: string) {
  const {classRef, sessionRef} = refs(classId);
  const [classDoc, session] = await tx.getAll(classRef, sessionRef);
  await assertClassTeacher(classDoc.data(), teacherUid, undefined, tx);
  assertPilotAccess(classDoc.data(), "balance", teacherUid);
  const roster = await tx.get(classRef.collection("members").where("accessStatus", "==", "active"));
  const participants: string[] = session.get("participantUids") ?? [];
  const activeIds = rosterIds(roster);
  const rosterChanged = session.exists && JSON.stringify(participants) !== JSON.stringify(activeIds);
  const state = session.get("state") ?? null;
  const status = {gameId:gameIdOf(session), state, participantCount:participants.length,
    completedCount:session.get("choicesSubmitted") ?? 0, activeCount:roster.size, rosterChanged,
    rosterVersion:inputFingerprint({classId, activeIds}),
    canPrepare:validRosterSize(roster.size) && (!session.exists || state === "complete" || rosterChanged)};
  return {status, session, roster};
}

export const getTeacherBalanceGame = onCall(async request => {
  const teacherUid = await requireVerifiedTeacher(request);
  const classId = requireDocumentId(requireRecord(request.data).classId, "학급");
  return db.runTransaction(async tx => (await teacherSession(tx, classId, teacherUid)).status);
});

export const prepareBalanceGame = onCall(async request => {
  const teacherUid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const classId = requireDocumentId(input.classId, "학급");
  const requestId = requireRequestId(input.requestId);
  const previousGameId = input.previousGameId === null || input.previousGameId === gameDocId
    ? input.previousGameId : requireDocumentId(input.previousGameId, "이전 활동");
  const rosterVersion = requireDocumentId(input.rosterVersion, "학급 명단 버전");
  const fingerprint = inputFingerprint({classId, previousGameId, rosterVersion});
  const {classRef, sessionRef, publicRef} = refs(classId);
  const commandRef = classRef.collection("commands").doc(requestId);
  return db.runTransaction(async tx => {
    const {status, session, roster} = await teacherSession(tx, classId, teacherUid);
    const [command, progress] = await tx.getAll(commandRef, publicRef);
    if (command.exists) {
      assertSameCommand(command.data(), "prepareBalanceGame", teacherUid, fingerprint);
      return command.get("result") as {gameId:string; participantCount:number};
    }
    if (!status.canPrepare || status.gameId !== previousGameId || status.rosterVersion !== rosterVersion) {
      throw new HttpsError("failed-precondition", "현재 활동과 학급 명단을 다시 확인해 주세요.");
    }
    const submissions = await tx.get(sessionRef.collection("submissions"));
    if (session.exists !== progress.exists || submissions.size !== status.completedCount) {
      throw new HttpsError("failed-precondition", "기존 활동을 확인할 수 없어 새 활동을 준비하지 않았어요.");
    }
    if (session.exists) {
      const archiveRef = sessionRef.parent.doc(`archive_${status.gameId}`);
      tx.create(archiveRef, {...session.data(), progress:progress.data(),
        archivedAt:FieldValue.serverTimestamp(), archivedBy:teacherUid});
      for (const submission of submissions.docs) {
        tx.create(archiveRef.collection("submissions").doc(submission.id), submission.data());
        tx.delete(submission.ref);
      }
    }
    const result = {gameId:randomUUID(), participantCount:roster.size};
    initializeSession(tx, classId, roster, result.gameId);
    tx.create(commandRef, {type:"prepareBalanceGame", requestedBy:teacherUid, inputFingerprint:fingerprint,
      result, createdAt:FieldValue.serverTimestamp()});
    tx.create(classRef.collection("auditLogs").doc(), {action:"balance_game.prepared", actorUid:teacherUid,
      requestId, previousGameId, ...result, createdAt:FieldValue.serverTimestamp()});
    return result;
  });
});

async function ensureSession(student: ActiveStudent) {
  const {sessionRef, publicRef} = refs(student.classId);
  return db.runTransaction(async (tx) => {
    const roster = await activeRoster(tx, student);
    const ids = rosterIds(roster);
    const [session, progress, ownSubmission] = await tx.getAll(sessionRef, publicRef, sessionRef.collection("submissions").doc(student.uid));
    if (session.exists) {
      assertSameRoster(session, ids, student.uid);
    } else {
      if (progress.exists || ownSubmission.exists) throw new HttpsError("internal", "자리바꾸기 진행 정보를 확인할 수 없어요.");
      initializeSession(tx, student.classId, roster, gameDocId);
    }
    return {session, ownSubmission, participantCount:ids.length, completedCount:Number(progress.get("completedCount") ?? 0)};
  });
}

function validateChoices(value: unknown): Choice[] {
  if (!Array.isArray(value) || value.length !== questionSet.length
    || value.some((choice) => choice !== "A" && choice !== "B")) {
    throw new HttpsError("invalid-argument", "질문 10개를 모두 골라 주세요.");
  }
  return value as Choice[];
}

export function validatePairs(value: unknown, ids: string[], choices: Record<string, Choice[]>): Pair[] {
  if (!Array.isArray(value) || value.length * 2 !== ids.length) throw new Error("invalid pairs");
  const seen = new Set<string>();
  const pairs = value.map((item): Pair => {
    if (!item || typeof item !== "object") throw new Error("invalid pair");
    const { a, b, score: declaredScore } = item as { a?: unknown; b?: unknown; score?: unknown };
    if (typeof a !== "string" || typeof b !== "string" || a === b || !ids.includes(a) || !ids.includes(b)
      || seen.has(a) || seen.has(b)) throw new Error("invalid pair member");
    seen.add(a); seen.add(b);
    const score = choices[a].reduce((sum, choice, index) => sum + Number(choice === choices[b][index]), 0);
    if (declaredScore !== score) throw new Error("mismatch score");
    return { a, b, score };
  });
  if (seen.size !== ids.length) throw new Error("missing participant");
  return pairs;
}

// Complete graph with positive edge weights. Optimize the sum of agreements,
// including students with zero agreements. Stable activity keys break ties.
export function matchChoices(entries: Array<{id:string; choices:Choice[]}>): Pair[] {
  assertRosterSize(entries.map(item => item.id));
  const ordered = [...entries].sort((a,b) => a.id.localeCompare(b.id));
  if (ordered.some(item => !item.id) || new Set(ordered.map(item => item.id)).size !== ordered.length) {
    throw new Error("invalid participant");
  }
  const edges: [number,number,number][] = [];
  ordered.forEach(({choices}, i) => {
    validateChoices(choices);
    for (let j = 0; j < i; ++j) {
      const score = choices.reduce((n,c,k) => n + Number(c === ordered[j].choices[k]),0);
      edges.push([j,i,1+score]);
    }
  });
  const mate = blossom(edges, true);
  return edges.filter(([i,j]) => mate[i] === j && mate[j] === i)
    .map(([i,j,weight]) => ({a:ordered[i].id,b:ordered[j].id,score:weight-1}));
}

export const matchingProvider = {
  async generate(entries: Array<{id:string;choices:Choice[]}>) {
    return matchChoices(entries);
  },
};

export async function completeMatching(student: Pick<ActiveStudent, "classId">,
  sessionRef: FirebaseFirestore.DocumentReference, attemptId: string,
  provider: (entries: Array<{id:string;choices:Choice[]}>) => Promise<Pair[]> = matchingProvider.generate) {
  const {classRef, publicRef} = refs(student.classId);
  try {
    // Read one consistent generation even when a teacher replaces the activity.
    const attempt = await db.runTransaction(async tx => {
      const [session, classDoc] = await tx.getAll(sessionRef, classRef);
      if (session.get("state") !== "matching" || session.get("matchingAttemptId") !== attemptId) return null;
      await assertCurrentAccess(classDoc.data(), tx);
      assertPilotAccess(classDoc.data(), "balance");
      if (classDoc.get("status") !== "active") throw new HttpsError("failed-precondition", "학급 활동이 멈췄어요.");
      const roster = await tx.get(classRef.collection("members").where("accessStatus", "==", "active"));
      const uids = rosterIds(roster);
      assertSameRoster(session, uids);
      const participantKeys = session.get("participantKeys") as Record<string, string>;
      const submissions = await tx.getAll(...uids.map(uid => sessionRef.collection("submissions").doc(uid)));
      const entries = submissions.map(submission => ({
        id:participantKeys[submission.id], choices:validateChoices(submission.get("choices")),
      }));
      return {uids, participantKeys, entries};
    });
    if (!attempt) return;
    const {uids, participantKeys, entries} = attempt;
    const pairs = validatePairs(await provider(entries), entries.map(item=>item.id),
      Object.fromEntries(entries.map(item=>[item.id,item.choices])));
    const assignments: Record<string, string> = {};
    for (const pair of pairs) {
      const a = uids.find((uid) => participantKeys[uid] === pair.a)!;
      const b = uids.find((uid) => participantKeys[uid] === pair.b)!;
      assignments[a] = b; assignments[b] = a;
    }
    await db.runTransaction(async (tx) => {
      const [current, classDoc] = await tx.getAll(sessionRef, classRef);
      const roster = await tx.get(classRef.collection("members").where("accessStatus", "==", "active"));
      if (!current.exists || current.get("state") !== "matching" || current.get("matchingAttemptId") !== attemptId) return;
      await assertCurrentAccess(classDoc.data(), tx);
      assertPilotAccess(classDoc.data(), "balance");
      if (classDoc.get("status") !== "active") throw new HttpsError("failed-precondition", "학급 활동이 멈춰 짝을 공개할 수 없어요.");
      assertSameRoster(current, rosterIds(roster));
      tx.update(sessionRef, {state:"complete", assignments, matchedAt:FieldValue.serverTimestamp(), updatedAt:FieldValue.serverTimestamp()});
      tx.update(publicRef, {state:"complete", updatedAt:FieldValue.serverTimestamp()});
      tx.create(classRef.collection("auditLogs").doc(), {action:"balance_game.matched", actorUid:"system",
        gameId:gameIdOf(current), participantCount:uids.length, createdAt:FieldValue.serverTimestamp()});
    });
  } catch (error) {
    warn("balance_game.match_failed", balanceMatchingFailureDetails(error));
    await db.runTransaction(async (tx) => {
      const [current, progress] = await tx.getAll(sessionRef, publicRef);
      if (current.exists && current.get("state") === "matching" && current.get("matchingAttemptId") === attemptId) {
        tx.update(sessionRef, {state:"failed", updatedAt:FieldValue.serverTimestamp()});
        if (progress.exists) tx.update(publicRef, {state:"failed", updatedAt:FieldValue.serverTimestamp()});
      }
    });
    throw new HttpsError("unavailable", "짝을 만들지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

export const getStudentBalanceGame = onCall(async (request) => {
  if (request.data !== null && request.data !== undefined) requireRecord(request.data);
  const student = await requireActiveStudent(request);
  let ready: Awaited<ReturnType<typeof ensureSession>>;
  try { ready = await ensureSession(student); }
  catch (error) {
    if (!(error instanceof HttpsError) || error.code !== "failed-precondition") throw error;
    return {gameId:null, questions:questionSet, state:"collecting", choices:null, progress:null,
      partnerName:null, canRetry:false, canSubmit:false, availabilityMessage:error.message};
  }
  const {session, ownSubmission, participantCount, completedCount} = ready;
  const state = session.get("state") ?? "collecting";
  const matchStartedAt = session.get("matchingStartedAt")?.toMillis() ?? 0;
  const canRetry = state === "failed" || (state === "matching" && Date.now() - matchStartedAt > 180_000);
  const partnerUid = state === "complete" ? session.get("assignments")?.[student.uid] : undefined;
  const partnerName = partnerUid ? session.get("names")?.[partnerUid] ?? null : null;
  return {gameId:gameIdOf(session) ?? gameDocId, questions:questionSet, state,
    choices:ownSubmission.exists ? ownSubmission.get("choices") as Choice[] : null,
    progress:{completedCount, participantCount},
    partnerName, canSubmit:state === "collecting" && !ownSubmission.exists, availabilityMessage:null,
    canRetry:canRetry && completedCount === participantCount};
});

export const submitBalanceGameChoices = onCall({timeoutSeconds:120,memory:"512MiB"}, async (request) => {
  const input = requireRecord(request.data);
  const choices = validateChoices(input.choices);
  const student = await requireActiveStudent(request);
  if (input.gameId === undefined) await ensureSession(student);
  const {sessionRef, publicRef} = refs(student.classId);
  const ownRef = sessionRef.collection("submissions").doc(student.uid);
  const attemptId = await db.runTransaction(async (tx) => {
    const roster = await activeRoster(tx, student);
    const [current, submitted, progress] = await tx.getAll(sessionRef, ownRef, publicRef);
    assertSameRoster(current, rosterIds(roster), student.uid);
    assertGameId(current, input.gameId);
    if (submitted.exists) return null;
    if (current.get("state") !== "collecting") throw new HttpsError("failed-precondition", "제출을 받지 않는 상태예요.");
    const submissions = await tx.get(sessionRef.collection("submissions"));
    const displayName = String(roster.docs.find((member) => member.id === student.uid)?.get("displayName") ?? "학생");
    const completedNames = [...(progress.get("completedNames") as string[] ?? []), displayName];
    const completedCount = submissions.size + 1;
    const matchAttempt = completedCount === current.get("participantUids").length ? randomUUID() : null;
    tx.create(ownRef, {choices, submittedAt:FieldValue.serverTimestamp()});
    tx.update(sessionRef, {choicesSubmitted:completedCount, updatedAt:FieldValue.serverTimestamp(),
      ...(matchAttempt ? {state:"matching", matchingStartedAt:FieldValue.serverTimestamp(), matchingAttemptId:matchAttempt} : {})});
    tx.update(publicRef, {completedCount, completedNames, state:matchAttempt ? "matching" : "collecting", updatedAt:FieldValue.serverTimestamp()});
    return matchAttempt;
  });
  if (attemptId) await completeMatching(student, sessionRef, attemptId);
  return {submitted:true};
});

export const retryStudentBalanceMatching = onCall({timeoutSeconds:120,memory:"512MiB"}, async (request) => {
  const input = requireRecord(request.data ?? {});
  const student = await requireActiveStudent(request);
  const {sessionRef, publicRef} = refs(student.classId);
  const attemptId = await db.runTransaction(async (tx) => {
    const roster = await activeRoster(tx, student);
    const [session, progress] = await tx.getAll(sessionRef, publicRef);
    assertSameRoster(session, rosterIds(roster), student.uid);
    assertGameId(session, input.gameId);
    if (progress.get("completedCount") !== session.get("participantUids").length) throw new HttpsError("failed-precondition", "모든 학생이 선택을 마친 뒤에 다시 시도할 수 있어요.");
    if (session.get("state") === "complete") return null;
    if (session.get("state") === "matching") {
      const startedAt = session.get("matchingStartedAt")?.toMillis() ?? 0;
      if (Date.now() - startedAt <= 180_000) throw new HttpsError("failed-precondition", "짝을 만들고 있어요. 잠시 기다려 주세요.");
    } else if (session.get("state") !== "failed") throw new HttpsError("failed-precondition", "다시 시도할 수 있는 상태가 아니에요.");
    const matchAttempt = randomUUID();
    tx.update(sessionRef, {state:"matching", matchingStartedAt:FieldValue.serverTimestamp(), matchingAttemptId:matchAttempt, updatedAt:FieldValue.serverTimestamp()});
    tx.update(publicRef, {state:"matching", updatedAt:FieldValue.serverTimestamp()});
    return matchAttempt;
  });
  if (attemptId) await completeMatching(student, sessionRef, attemptId);
  return {submitted:true};
});
