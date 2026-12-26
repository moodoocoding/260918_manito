import test from "node:test";
import assert from "node:assert/strict";
import { assertPilotAccess, hasPilotAccess, readPolicy, teacherReady } from "../lib/shared/pilot.js";

test("pilot grants only the approved class owner and selected services", () => {
  const pilot = {active:true, teacherUid:"a", policyVersion:"v1", services:["manitto"]};
  const cls = {teacherUids:["a","b"], pilot};
  assert.equal(hasPilotAccess(cls, "manitto","a"), true);
  for (const data of [null, {}, {...pilot,active:false}, {...pilot,teacherUid:"c"},
    {...pilot,policyVersion:""}, {...pilot,services:"manitto"}]) {
    assert.throws(() => assertPilotAccess({...cls,pilot:data},"manitto"), {code:"permission-denied"});
  }
  assert.throws(() => assertPilotAccess(cls,"board","a"),{code:"permission-denied"});
  assert.throws(() => assertPilotAccess(cls,"manitto","b"),{code:"permission-denied"});
  assert.equal(hasPilotAccess({teacherUids:["a"]},"manitto","a","other-project"),false);
  assert.equal(hasPilotAccess({teacherUids:["a"]},"manitto","a","demo-manitto"),true);
});

test("closed, malformed and suspended policies never grant pilot access", () => {
  const live = { enabled: true, policyVersion: "v1", transfers: [] };
  for (const value of [undefined, null, {}, {...live, enabled:false}, {...live, transfers:["unknown"]},
    {...live, transfers:["ai","ai"]}, {...live, policyVersion:"old"}, {...live, transfers:null}]) {
    assert.equal(readPolicy(value, "unconfigured").mode, "closed");
  }
  const policy = readPolicy(live, "unconfigured");
  assert.equal(policy.mode, "pilot");
  assert.equal(teacherReady({verificationStatus:"verified"}, policy), false);
  assert.equal(teacherReady({verificationStatus:"pending",pilotApproved:true}, policy), false);
  assert.equal(teacherReady({verificationStatus:"verified",pilotApproved:true}, policy), true);
  const pilot = {active:true,teacherUid:"a",policyVersion:"v1"};
  for (const services of [["board","board"],["manitto","unknown"],["tasks",null],{}]) {
    assert.equal(hasPilotAccess({teacherUids:["a"],pilot:{...pilot,services}}), false);
  }
});

test("school year ends at midnight after February 28 in Korea",async()=>{
  const {studentYearOpen, pilotTeacherVerified} = await import("../lib/shared/pilot.js");
  for (const year of [2026,2027]) {
    const end=Date.UTC(year+1,1,28,15);
    assert.equal(studentYearOpen(year,end-1),true);
    assert.equal(studentYearOpen(year,end),false);
  }
  const docs = new Map([
    ["system/pilotRequired", {enabled:true, policyVersion:"v1", transfers:["schooldoc"]}],
    ["teachers/owner", {verificationStatus:"verified", pilotApproved:true}],
  ]);
  const tx = {
    get: async (ref) => ({
      data: () => docs.get(ref.path),
      get: (field) => docs.get(ref.path)?.[field],
    }),
  };
  const expiredClass = {
    schoolYear: 2020,
    teacherUids: ["owner"],
    pilot: {active:true, teacherUid:"owner", policyVersion:"v1", services:["tasks", "schooldoc"]},
  };
  assert.equal(await pilotTeacherVerified(expiredClass, tx, "schooldoc"), false);
  assert.equal(await pilotTeacherVerified(expiredClass, tx, "schooldoc", "owner"), true);
});
