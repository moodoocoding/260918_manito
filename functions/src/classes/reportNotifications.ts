import {onDocumentCreated} from "firebase-functions/v2/firestore";
import {FieldValue, type DocumentReference, type DocumentSnapshot, type Transaction} from "firebase-admin/firestore";
import {auth,db} from "../shared/firebase.js";
import {teacherReady,currentPolicy} from "../shared/pilot.js";

function recipient(group:DocumentSnapshot) {
  const owner = group.get("pilot")?.teacherUid ?? group.get("ownerUid");
  return typeof owner === "string" && !owner.includes("/") && group.get("teacherUids")?.includes(owner) ? owner : null;
}

export function queueReport(tx:Transaction, group:DocumentSnapshot, source:DocumentReference) {
  tx.create(group.ref.collection("reportAlerts").doc(source.id), {
    teacherUid:recipient(group),source,status:"pending",createdAt:FieldValue.serverTimestamp(),
  });
}

export async function prepareReportEmail(ref:DocumentReference) {
  const alert = await ref.get();
  const group = ref.parent.parent;
  const uid = alert.get("teacherUid");
  if (!group || !uid || alert.get("status") !== "pending") return;
  const settings = db.doc("system/reportEmail");
  if ((await settings.get()).get("enabled") !== true) return;
  const account = await auth.getUser(uid).catch((error:{code?:string})=>{
    if (error.code === "auth/user-not-found") return null;
    throw new Error("Teacher account lookup failed");
  });
  if (!account) return;
  const email = account.providerData.find(p => p.providerId === "google.com")?.email;
  if (!email || account.disabled || !account.emailVerified || email !== account.email ||
      !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(email)) return;
  if (process.env.FIRESTORE_EMULATOR_HOST && !email.endsWith("@example.test")) return;
  const outbox = db.collection("mail").doc(ref.id);
  await db.runTransaction(async tx=>{
    const [latest,owner,teacher,config,existing] = await tx.getAll(ref,group,db.doc(`teachers/${uid}`),settings,outbox);
    if (latest.get("status") !== "pending" || latest.get("teacherUid") !== uid || existing.exists ||
      owner.get("status") !== "active" || recipient(owner) !== uid || config.get("enabled") !== true ||
      !teacherReady(teacher.data(),await currentPolicy(tx)) ||
      (owner.get("pilot") && teacher.get("pilotApproved") !== true)) return;
    const source = latest.get("source") as DocumentReference;
    if (!source?.path.startsWith(group.path+"/") || source.id !== ref.id) return;
    const report = await tx.get(source);
    if (!(report.get("kind") === "report" && report.get("status") === "received") &&
        !(report.get("category") === "message" && report.get("messageId") && report.get("status") === "open")) return;
    tx.create(outbox,{to:[email],message:{
      subject:"학생 신고가 접수되었습니다",
      text:"교사 계정으로 로그인해 비밀 우체통과 마니또 도움 요청을 확인해 주세요.",
    }});
    tx.update(ref,{status:"queued",queuedAt:FieldValue.serverTimestamp()});
  });
}

// A separate mail transport consumes the server-only outbox. Queued does not mean delivered.
export const notifyTeacherOnReport = onDocumentCreated({
  document:"classes/{classId}/reportAlerts/{alertId}",region:"asia-northeast3",retry:true,
},async event=>{
  if (event.data) await prepareReportEmail(event.data.ref);
});
