import { FieldValue } from "firebase-admin/firestore";
import { canHandlePausedReports, currentPolicy, hasPilotAccess } from "../shared/pilot.js";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertClassTeacher, requireVerifiedTeacher } from "../shared/authorization.js";
import { db } from "../shared/firebase.js";
import { requireDocumentId, requireRecord } from "../shared/validation.js";

export const getClassAccessInfo = onCall( async (request) => {
  const teacherUid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const classId = requireDocumentId(input.classId, "학급");
  const classSnapshot = await db.doc(`classes/${classId}`).get();
  await assertClassTeacher(classSnapshot.data(), teacherUid);
  const codes = await db.collection("classCodes").where("classId", "==", classId).get();
  const activeCode = codes.docs.find((item) => item.get("status") === "active");
  if (!activeCode) throw new HttpsError("not-found", "학급 코드를 찾지 못했어요.");
  return {
    classId,
    classCode: activeCode.id,
    ...serviceOptions(classSnapshot.get("pilot")),
    name: classSnapshot.get("name") as string,
    schoolYear: classSnapshot.get("schoolYear") as number,
    gradeBand: classSnapshot.get("gradeBand") as string,
    memberCount: classSnapshot.get("memberCount") as number,
  };
});

export const listClasses = onCall( async (request) => {
  const teacherUid = await requireVerifiedTeacher(request);
  const classes = await db.collection("classes").where("teacherUids", "array-contains", teacherUid).get();
  const policy = await currentPolicy();
  const approved = (await db.doc(`teachers/${teacherUid}`).get()).get("pilotApproved") === true;
  const activeDocs = classes.docs.filter(item => item.get("status") === "active"
    && (item.get("pilot") ? approved && policy.mode !== "closed" : policy.mode === "development")
    && hasPilotAccess(item.data(), undefined, teacherUid));
  const pendingClasses = classes.docs.filter(item => item.get("status") === "active"
    && item.get("pilot")?.teacherUid === teacherUid && item.get("pilot")?.active === false
    && item.get("pilot")?.pendingApproval === true)
    .map(item => ({classId:item.id, name:item.get("name"), schoolYear:item.get("schoolYear")}));
  const reportClasses = classes.docs.filter(item => approved && policy.mode !== "closed" && canHandlePausedReports(item.data(), teacherUid))
    .map(item => ({classId:item.id, name:item.get("name") as string, schoolYear:item.get("schoolYear") as number}));
  const codeSnapshots = await Promise.all(
    activeDocs.map((item) => db.collection("classCodes").where("classId", "==", item.id).get()),
  );
  return {
    ...(pendingClasses.length ? {pendingClasses} : {}),
    ...(reportClasses.length ? {reportClasses} : {}),
    classes: activeDocs.map((item, index) => {
      const activeCode = codeSnapshots[index]?.docs.find((code) => code.get("status") === "active");
      return {
        classId: item.id,
        classCode: activeCode?.id ?? "",
        name: item.get("name") as string,
        schoolYear: item.get("schoolYear") as number,
        gradeBand: item.get("gradeBand") as string,
        memberCount: item.get("memberCount") as number,
      };
    }),
  };
});

const visible = ["manitto","mail","board","balance","tasks"];
function serviceOptions(pilot?: FirebaseFirestore.DocumentData) {
  if (!pilot) return {};
  const allowedServices = visible.filter(key => pilot.services.includes(key));
  return {
    allowedServices,
    selectedServices: allowedServices.filter(key => pilot.selectedServices === undefined || (Array.isArray(pilot.selectedServices) && pilot.selectedServices.includes(key))),
    serviceVersion: pilot.serviceVersion ?? 0,
  };
}

export const setClassServices = onCall(async request => {
  const uid = await requireVerifiedTeacher(request);
  const input = requireRecord(request.data);
  const ref = db.collection("classes").doc(requireDocumentId(input.classId,"학급"));
  const services = input.selectedServices;
  return db.runTransaction(async tx => {
    const group = await tx.get(ref);
    await assertClassTeacher(group.data(),uid,undefined,tx);
    const pilot = group.get("pilot");
    const {allowedServices, serviceVersion,selectedServices} = serviceOptions(pilot);
    if (!allowedServices || !Array.isArray(services) || new Set(services).size !== services.length ||
      !services.every(key => allowedServices.includes(key))) {
      throw new HttpsError("permission-denied","승인된 서비스만 선택할 수 있어요.");
    }
    if (input.serviceVersion !== serviceVersion) {
      throw new HttpsError("aborted","설정이 바뀌었어요. 다시 불러와 주세요.");
    }
    if (group.get("activeRoundId") && selectedServices?.includes("manitto") && !services.includes("manitto")) {
      throw new HttpsError("failed-precondition","시즌을 마친 뒤 마니또를 끌 수 있어요.");
    }
    const next = allowedServices.filter(key => services.includes(key));
    if (next.includes("tasks") && pilot.services.includes("schooldoc")) next.push("schooldoc");
    tx.update(ref, {"pilot.selectedServices":next, "pilot.serviceVersion":serviceVersion+1});
    tx.create(ref.collection("auditLogs").doc(), {action:"class.services",actorUid:uid,
      selectedServices:next,createdAt:FieldValue.serverTimestamp()});
    return serviceOptions({...pilot,selectedServices:next,serviceVersion:serviceVersion+1});
  });
});
