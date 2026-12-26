import { assertCurrentAccess, assertPilotAccess, currentPolicy } from "./pilot.js";
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import { auth, db } from "./firebase.js";

export async function ensureVerifiedTeacherAccount(
  request: CallableRequest<unknown>,
): Promise<{ uid: string; status: "pending" | "verified" | "suspended"; displayName: string }> {
  const uid = request.auth?.uid;
  if (!uid || request.auth?.token.role === "student") {
    throw new HttpsError("unauthenticated", "교사 로그인이 필요해요.");
  }
  if (request.auth?.token.firebase?.sign_in_provider !== "google.com") {
    throw new HttpsError("permission-denied", "Google 계정으로 로그인한 교사만 이용할 수 있어요.");
  }

  const teacherRef = db.doc(`teachers/${uid}`);
  const result = await db.runTransaction(async tx => {
    const [teacher, policy] = await Promise.all([tx.get(teacherRef), currentPolicy(tx)]);
    const tokenName = typeof request.auth?.token.name === "string" ? request.auth.token.name : "";
    const existingName = typeof teacher.get("displayName") === "string" ? teacher.get("displayName") : "";
    const displayName = existingName || tokenName;
    if (teacher.get("verificationStatus") === "suspended") {
      return { uid, status: "suspended" as const, displayName };
    }
    // Login never undoes a suspension, a pending decision or an explicit pilot revocation.
    if (policy.mode === "closed" || (teacher.exists && teacher.get("verificationStatus") !== "verified")
      || (policy.mode === "pilot" && teacher.get("pilotApproved") === false)) {
      return {uid, status:"pending" as const, displayName};
    }
    const join = policy.mode === "pilot" && teacher.get("pilotApproved") !== true;
    if (!teacher.exists || join || (!existingName && tokenName)) {
      tx.set(teacherRef, {
        displayName,
        ...(!teacher.exists ? {verificationStatus:"verified", createdAt:FieldValue.serverTimestamp()} : {}),
        ...(join ? {pilotApproved:true} : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge:true});
    }
    return { uid, status:"verified" as const, displayName };
  });
  if (result.status !== "verified") return result;
  if (request.auth?.token.role !== "teacher" || request.auth?.token.teacherVerified !== true) {
    await auth.setCustomUserClaims(uid, {
      role: "teacher",
      teacherVerified: true,
    }).catch(() => undefined);
  }

  return result;
}

export async function requireVerifiedTeacher(request: CallableRequest<unknown>): Promise<string> {
  const uid = request.auth?.uid;
  if (!uid || request.auth?.token.role === "student") {
    throw new HttpsError("permission-denied", "확인된 교사 계정이 필요해요.");
  }

  const result = await ensureVerifiedTeacherAccount(request);
  if (result.status !== "verified") {
    throw new HttpsError("permission-denied", "교사 확인이 완료되지 않았어요.");
  }
  return result.uid;
}

export async function assertClassTeacher(
  classData: FirebaseFirestore.DocumentData | undefined,
  teacherUid: string,
  service?: "manitto",
  tx?: Transaction,
): Promise<void> {
  if (
    !classData
    || classData.status !== "active"
    || !Array.isArray(classData.teacherUids)
    || !classData.teacherUids.includes(teacherUid)
  ) {
    throw new HttpsError("permission-denied", "이 학급을 관리할 권한이 없어요.");
  }
  assertPilotAccess(classData, service, teacherUid);
  await assertCurrentAccess(classData, tx, teacherUid);
}
