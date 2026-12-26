import { assertPilotAccess, hasPilotAccess, pilotVersion } from "../shared/pilot.js";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { db } from "../shared/firebase.js";
import { requireActiveStudent } from "../shared/student.js";

export const getStudentHome = onCall( async (request) => {
  const {uid, classId, classDoc: classSnapshot, member: memberSnapshot} = await requireActiveStudent(request);
  if (classSnapshot.get("pilot") && request.data?.pilotVersion !== pilotVersion) {
    throw new HttpsError("permission-denied", "새로고침한 뒤 다시 입장해 주세요.");
  }
  const roundId = classSnapshot.get("activeRoundId") ?? classSnapshot.get("lastRoundId");
  const profile = {
    displayName: memberSnapshot.get("displayName") as string,
    className: classSnapshot.get("name") as string,
    gradeBand: classSnapshot.get("gradeBand") as string,
    ...(classSnapshot.get("pilot") && {
      services: (["manitto", "board", "balance", "mail", "tasks"] as const)
        .filter(service => hasPilotAccess(classSnapshot.data(), service)),
    }),
  };
  if (!hasPilotAccess(classSnapshot.data(), "manitto") || typeof roundId !== "string") {
    return {...profile, round: null};
  }
  const [round, participation] = await Promise.all([
    db.doc(`classes/${classId}/rounds/${roundId}`).get(),
    db.doc(`classes/${classId}/rounds/${roundId}/participants/${uid}`).get(),
  ]);
  if (!round.exists || !participation.exists || participation.get("participationStatus") !== "active"
    || (classSnapshot.get("activeRoundId") !== roundId
      && !["revealed", "archived"].includes(round.get("status")))) {
    return {...profile, round: null};
  }
  return {
    ...profile,
    round: {
      title: round.get("title") as string,
      status: round.get("status") as string,
      roundId,
    },
  };
});

export const listStudentRounds = onCall(async (request) => {
  const student = await requireActiveStudent(request);
  assertPilotAccess(student.classDoc.data(), "manitto");
  const rounds = await student.classRef.collection("rounds").get();
  const completed = rounds.docs.filter((doc) => ["revealed", "archived"].includes(doc.get("status")));
  const own = await Promise.all(completed.map(async (round) => ({
    round, participant: await round.ref.collection("participants").doc(student.uid).get(),
  })));
  return { rounds: own.filter(({participant}) => participant.exists
    && participant.get("participationStatus") === "active")
    .map(({round}) => ({roundId: round.id, title: round.get("title") as string,
      status: round.get("status") as string,
      startsAt: round.get("startsAt")?.toDate()?.toISOString() as string}))
    .sort((a,b) => b.startsAt.localeCompare(a.startsAt)) };
});
