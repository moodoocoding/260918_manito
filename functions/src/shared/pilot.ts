import { HttpsError } from "firebase-functions/v2/https";
import { db } from "./firebase.js";
import type { DocumentData, Transaction } from "firebase-admin/firestore";

const services = ["manitto", "board", "balance", "ai", "mail", "tasks", "schooldoc"] as const;
type Service = typeof services[number];
type Transfer = "schooldoc";
type Policy = { mode: "development" | "pilot" | "closed"; transfers: Transfer[] };
const closed: Policy = { mode: "closed", transfers: [] };
export const pilotVersion = "v1";

function validList(value: unknown, allowed: readonly string[]): value is string[] {
  return Array.isArray(value) && new Set(value).size === value.length && value.every(x => allowed.includes(x));
}

// A malformed or stopped pilot must never fall back to legacy development access.
export function readPolicy(data?: DocumentData, project = process.env.GCLOUD_PROJECT): Policy {
  if (data === undefined) {
    return project === "demo-manitto" || project === "manito-938cc" ? {mode:"development", transfers:[]} : closed;
  }
  if (!data || data.enabled !== true || data.policyVersion !== pilotVersion ||
      !validList(data.transfers, ["ai", "schooldoc"])) return closed;
  return {mode:"pilot", transfers:data.transfers.filter((item):item is Transfer=>item==="schooldoc")};
}

export async function currentPolicy(tx?: Transaction) {
  const ref = db.doc("system/pilotRequired");
  const policy = readPolicy((await (tx ? tx.get(ref) : ref.get())).data());
  if (policy.mode !== "development") return policy;
  const optIn = db.doc("system/development");
  return (await (tx ? tx.get(optIn) : optIn.get())).get("virtualOnly") === true ? policy : closed;
}

export function hasPilotAccess(data: DocumentData | undefined, service?: Service, teacherUid?: string,
  project = process.env.GCLOUD_PROJECT): boolean {
  if (!data) return false;
  if (!("pilot" in data)) return readPolicy(undefined, project).mode === "development";
  const pilot = data.pilot;
  return (
    pilot?.active === true &&
    typeof pilot.teacherUid === "string" && /^[^/]{1,128}$/.test(pilot.teacherUid) &&
    Array.isArray(data.teacherUids) && data.teacherUids.includes(pilot.teacherUid) &&
    (teacherUid === undefined || teacherUid === pilot.teacherUid) &&
    pilot.policyVersion === pilotVersion && validList(pilot.services, services) &&
    (pilot.selectedServices === undefined || validList(pilot.selectedServices, services.filter(s=>s!=="ai"))) &&
    (!service || (pilot.services.includes(service) &&
      (pilot.selectedServices === undefined || (Array.isArray(pilot.selectedServices) && pilot.selectedServices.includes(service)))))
  );
}

export function canHandlePausedReports(data: DocumentData | undefined, teacherUid: string): boolean {
  if (data?.status !== "active" || data.pilot?.active !== false || data.pilot.pendingApproval === true) return false;
  return hasPilotAccess({ ...data, pilot: { ...data.pilot, active: true } }, undefined, teacherUid);
}

export function assertPilotAccess(data: DocumentData | undefined, service?: Service, teacherUid?: string) {
  if (!hasPilotAccess(data, service, teacherUid)) {
    throw new HttpsError("permission-denied", "학급 또는 활동의 이용 준비를 확인해 주세요.");
  }
}

export function teacherReady(data: DocumentData | undefined, policy: Policy) {
  return data?.verificationStatus === "verified" && (policy.mode === "development" ||
    (policy.mode === "pilot" && data.pilotApproved === true));
}

// Feb 28 is the last usable day (KST), even in leap years. This never deletes records.
export function studentYearOpen(year: unknown, now = Date.now()): boolean {
  return typeof year === "number" && Number.isInteger(year) && now < Date.UTC(year+1,1,28,15);
}

export async function pilotTeacherVerified(data: DocumentData | undefined, tx?: Transaction,
  transfer?: Transfer, owner?: string): Promise<boolean> {
  if (!hasPilotAccess(data, transfer, owner)) return false;
  const policy = await currentPolicy(tx);
  if (policy.mode === "closed") return false;
  if (!owner && data?.pilot && !studentYearOpen(data.schoolYear) &&
      (policy.mode !== "development" || data.schoolYear !== undefined)) return false;
  if (!data?.pilot) {
    if (policy.mode !== "development") return false;
    if (transfer && !(process.env.GCLOUD_PROJECT === "demo-manitto" && process.env.FIRESTORE_EMULATOR_HOST)) return false;
  }
  if (transfer && (!data?.pilot || !policy.transfers.includes(transfer))) return false;
  const uid = data?.pilot?.teacherUid ?? owner;
  if (!uid) return true;
  const ref = db.collection("teachers").doc(uid);
  const teacher = (await (tx ? tx.get(ref) : ref.get())).data();
  return teacherReady(teacher, policy) && (!data?.pilot || teacher?.pilotApproved === true);
}

export async function assertCurrentAccess(data: DocumentData | undefined, tx?: Transaction, owner?: string) {
  if (!await pilotTeacherVerified(data, tx, undefined, owner)) {
    throw new HttpsError("permission-denied", "학급 또는 교사 승인을 확인해 주세요.");
  }
}
