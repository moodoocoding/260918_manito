import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {schooldocBinding,studentSchooldoc,teacherSchooldoc} from "../lib/classes/schooldoc.js";
import {approvedSchooldocLink} from "../lib/classes/taskConnection.js";
import {inputFingerprint} from "../lib/shared/idempotency.js";

function fixture() {
  const members=[["a","별"],["b","별"]];
  const config={boardId:id(),token:id(),teacherUid:"owner",accessToken:"fake",expiresAt:Date.now()+600000,
    students:{a:{id:id(),code:"ABCDEFGHJKLM"},b:{id:id(),code:"23456789ABCD"}}};
  const board={className:"학급",token:config.token,endpoint:"https://jhystopaacyfvjxhnpyd.supabase.co/functions/v1/class-missions-public"};
  const roster=Object.values(config.students).map(({id})=>({id,name:"별"}));
  const remote={id:config.boardId,version:2,publicToken:config.token,publicEnabled:true,
    state:{className:board.className,roster,missions:[]}};
  const bind=(actor={student:"b"})=>schooldocBinding(board,members,config,actor);
  return {config,remote,board,bind};
}

test("duplicate names use independent IDs and codes, with no name fallback",async()=>{
  const {config,bind,board}=fixture();
  const mission={id:id(),title:"독서",description:"",status:"open",startDate:"2026-01-01",dueDate:"2099-01-01",
    check:"unmarked",checkedAt:null,requiresConfirmation:false,secret:"private"};
  const calls=[];
  const send=async body=>{
    calls.push(body);
    if (body.action==="mark") mission.check=body.status;
    return {className:board.className,studentName:"별",missions:[mission],extra:"private"};
  };
  for (const status of ["reported","unmarked"]) {
    const result=await studentSchooldoc(async()=>bind(),"별",{missionId:mission.id,status},send);
    assert.equal(result.view.missions[0].check,status);
    assert.doesNotMatch(JSON.stringify(result),/private|token|code|23456789ABCD/);
  }
  assert.deepEqual(calls.map(c=>c.action),["view","mark","view","mark"]);
  for (const payload of calls) {
    assert.equal(payload.code,config.students.b.code);
    assert.equal("studentName" in payload,false);
  }
  config.students.a.code=config.students.b.code;
  assert.throws(()=>bind());
  delete config.students.a;
  assert.throws(()=>bind());
});

test("revalidation blocks a write after authorization changes",async()=>{
  const {bind,board,config}=fixture();
  const send=async body=>{
    assert.equal(body.action,"view");
    config.students.b.code="23456789ABCE";
    return {className:board.className,studentName:"별",missions:[]};
  };
  await assert.rejects(studentSchooldoc(async()=>bind(),"별",{missionId:id(),status:"reported"},send),
    {code:"failed-precondition"});
  board.endpoint="https://invalid.example.test/";
  assert.throws(()=>bind());
});

test("teacher edits preserve published recipients, reject stale versions and do not return other boards",async()=>{
  const {bind,remote,config}=fixture();
  const authorize=async()=>bind({teacher:"owner"});
  assert.throws(()=>bind({teacher:"other"}));
  const calls=[];
  const send=async(body,bearer)=>{
    assert.equal(bearer,"fake"); calls.push(body.action);
    if (body.action==="list") return {boards:[{id:id(),private:"other-board"},remote]};
    assert.equal(body.action,"saveMission");
    assert.equal(body.version,remote.version);
    const saved={...body.mission,id:body.missionId??id(),targets:remote.state.roster.filter(r=>body.mission.targetStudentIds.includes(r.id))};
    if (body.missionId) {
      assert.equal(saved.requiresConfirmation,true);
      assert.deepEqual(saved.targets,[remote.state.roster[1]]);
    }
    remote.state.missions=[saved];
    remote.version++;
    return {board:remote};
  };
  const draft={id:id(),title:"읽기",description:"한 장",dueDate:"2099-01-01",version:0};
  const first=await teacherSchooldoc(authorize,{task:draft,boardVersion:2},send);
  assert.equal(first.tasks[0].id,first.savedId);
  assert.doesNotMatch(JSON.stringify(first),/other-board|fake|roster|targets/);
  await assert.rejects(teacherSchooldoc(authorize,{task:draft,boardVersion:2},send),{code:"aborted"});
  const current=remote.state.missions[0];
  current.targets=[remote.state.roster[1]];current.requiresConfirmation=true;
  const edited=await teacherSchooldoc(authorize,{task:{...first.tasks[0],title:"다시 읽기"},boardVersion:3},send);
  assert.equal(edited.savedId,first.savedId);
  assert.equal(edited.tasks[0].title,"다시 읽기");
  assert.equal(calls.filter(x=>x==="saveMission").length,2);
  config.expiresAt=0;
  await assert.rejects(authorize());
});

test("schooldocBinding rejects missing or non-object secret config with failed-precondition", () => {
  const {board, config} = fixture();
  const members = [["a", "별"], ["b", "별"]];
  for (const raw of [undefined, null, "not-an-object", 123, []]) {
    assert.throws(() => schooldocBinding(board, members, raw, {student: "a"}), {code: "failed-precondition"});
    assert.throws(() => schooldocBinding(board, members, raw, {teacher: "owner"}), {code: "failed-precondition"});
  }
  for (const students of [undefined, null, []]) {
    assert.throws(() => schooldocBinding(board, members, {...config, students}, {student: "a"}), {code: "failed-precondition"});
  }
  assert.throws(
    () => schooldocBinding(board, members, {...config, students: {...config.students, a: null}}, {student: "a"}),
    {code: "failed-precondition"},
  );
});

test("approvedSchooldocLink passes owner through so teachers are not blocked after Feb 28", async () => {
  const members = [["a", "별"], ["b", "달"]];
  const token = id();
  const classId = "class_1234567890";
  const endpoint = "https://jhystopaacyfvjxhnpyd.supabase.co/functions/v1/class-missions-public";
  const linkDoc = {
    enabled: true,
    classId,
    className: "3학년 1반",
    endpoint,
    token,
    rosterFingerprint: inputFingerprint(members),
  };
  const docs = new Map([
    ["system/pilotRequired", {enabled: true, policyVersion: "v1", transfers: ["schooldoc"]}],
    ["teachers/owner", {verificationStatus: "verified", pilotApproved: true}],
    [`classes/${classId}/taskConnections/schooldoc`, linkDoc],
  ]);
  const tx = {
    get: async (ref) => ({
      data: () => docs.get(ref.path),
      get: (field) => docs.get(ref.path)?.[field],
    }),
  };
  const group = {
    id: classId,
    data: () => ({
      schoolYear: 2020,
      teacherUids: ["owner", "other"],
      pilot: {active: true, teacherUid: "owner", policyVersion: "v1", services: ["tasks", "schooldoc"]},
    }),
    ref: {
      collection: (name) => ({
        doc: (docId) => ({path: `classes/${classId}/${name}/${docId}`}),
      }),
    },
  };
  await assert.rejects(() => approvedSchooldocLink(tx, group, members), {code: "failed-precondition"});
  await assert.rejects(() => approvedSchooldocLink(tx, group, members, "other"), {code: "failed-precondition"});
  const verified = await approvedSchooldocLink(tx, group, members, "owner");
  assert.deepEqual(verified, {kind: "schooldoc", className: "3학년 1반", endpoint, token});
});
