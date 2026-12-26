import { FieldValue, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertClassTeacher, requireVerifiedTeacher } from "../shared/authorization.js";
import { db } from "../shared/firebase.js";
import { assertSameCommand, inputFingerprint } from "../shared/idempotency.js";
import { assertCurrentAccess, assertPilotAccess } from "../shared/pilot.js";
import { requireActiveStudent } from "../shared/student.js";
import { requireDocumentId, requireRecord, requireRequestId } from "../shared/validation.js";

async function teacherNotice(tx: Transaction, classRef: DocumentReference, teacherUid: string) {
  const [classDoc, teacher, notice] = await tx.getAll(classRef, db.doc(`teachers/${teacherUid}`),
    classRef.collection("classBoard").doc("notice"));
  await assertClassTeacher(classDoc.data(), teacherUid, undefined, tx);
  assertPilotAccess(classDoc.data(), "board", teacherUid);
  if (teacher.get("verificationStatus") !== "verified") {
    throw new HttpsError("permission-denied", "교사 확인이 필요해요.");
  }
  return notice;
}

export const getTeacherClassBoard = onCall(async (request) => {
  const teacherUid = await requireVerifiedTeacher(request);
  const classId = requireDocumentId(requireRecord(request.data).classId, "학급");
  return db.runTransaction(async (tx) => {
    const notice = await teacherNotice(tx, db.doc(`classes/${classId}`), teacherUid);
    return { version: notice.get("version") ?? 0, draftText: notice.get("draftText") ?? "",
      postedText: notice.get("postedText") ?? null };
  });
});

export const getStudentClassNotice = onCall(async (request) => {
  const { classRef, uid } = await requireActiveStudent(request);
  if (request.data != null && Object.keys(requireRecord(request.data)).length) {
    throw new HttpsError("invalid-argument", "학급은 입장 카드로 확인해요.");
  }
  return db.runTransaction(async (tx) => {
    const [classDoc, member, notice] = await tx.getAll(classRef, classRef.collection("members").doc(uid),
      classRef.collection("classBoard").doc("notice"));
    if (classDoc.get("status") !== "active" || member.get("accessStatus") !== "active"
      || member.get("sessionVersion") !== request.auth?.token.sessionVersion) {
      throw new HttpsError("permission-denied", "다시 입장해 주세요.");
    }
    await assertCurrentAccess(classDoc.data(), tx);
    assertPilotAccess(classDoc.data(), "board");
    return { postedText: notice.get("postedText") ?? null };
  });
});

export const updateClassNotice = onCall(async (request) => {
  const teacherUid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const classId = requireDocumentId(input.classId, "학급");
  const requestId = requireRequestId(input.requestId);
  const { action, version } = input;
  if ((action !== "save" && action !== "publish" && action !== "unpublish")
    || typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    throw new HttpsError("invalid-argument", "공지 내용과 저장 상태를 확인해 주세요.");
  }
  const text = action === "unpublish" ? null : typeof input.text === "string" ? input.text.trim() : "";
  if (text !== null && (!text || text.length > 140 || /[<>]|https?:\/\/|www\./i.test(text))) {
    throw new HttpsError("invalid-argument", "공지는 링크나 HTML 없이 140자 이내로 적어 주세요.");
  }
  const classRef = db.doc(`classes/${classId}`);
  const commandRef = classRef.collection("commands").doc(requestId);
  const fingerprint = inputFingerprint({ classId, action, version, text });
  return db.runTransaction(async (tx) => {
    const notice = await teacherNotice(tx, classRef, teacherUid);
    const command = await tx.get(commandRef);
    if (command.exists) {
      assertSameCommand(command.data(), "updateClassNotice", teacherUid, fingerprint);
      return command.get("result") as { version: number; action: string };
    }
    if ((notice.get("version") ?? 0) !== version) {
      throw new HttpsError("failed-precondition", "다른 곳에서 공지가 바뀌었어요. 최신 공지를 다시 확인해 주세요.");
    }
    const result = { version: version + 1, action };
    const now = FieldValue.serverTimestamp();
    tx.set(notice.ref, { version: result.version, updatedBy: teacherUid, updatedAt: now,
      ...(action !== "unpublish" && { draftText: text }),
      ...(action !== "save" && { postedText: text, postedAt: action === "publish" ? now : null }),
    }, { merge: true });
    tx.create(commandRef, { type: "updateClassNotice", requestedBy: teacherUid, inputFingerprint: fingerprint,
      result, createdAt: now });
    tx.create(classRef.collection("auditLogs").doc(), { action: `class_notice.${action}`, actorUid: teacherUid,
      requestId, version: result.version, createdAt: now });
    return result;
  });
});
