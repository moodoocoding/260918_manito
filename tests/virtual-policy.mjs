import assert from "node:assert/strict";

// Only for disposable, sequential Firebase tests. Never relax an existing pilot.
export async function virtualDevelopment(db) {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? "", /^(localhost|127\.0\.0\.1):\d+$/);
  assert.equal(process.env.GCLOUD_PROJECT, "demo-manitto");
  assert.equal((await db.doc("system/pilotRequired").get()).exists, false);
  await db.doc("system/development").set({virtualOnly:true});
}

export async function virtualPilot(t, db, transfers = []) {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? "", /^(localhost|127\.0\.0\.1):\d+$/);
  assert.equal(process.env.GCLOUD_PROJECT, "demo-manitto");
  const ref = db.doc("system/pilotRequired");
  await ref.create({ enabled:true, policyVersion:"v1", transfers });
  t.after(() => ref.delete());
  return ref;
}
