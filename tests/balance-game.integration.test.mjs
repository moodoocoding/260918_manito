import { virtualDevelopment, virtualPilot } from "./virtual-policy.mjs";
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { db } from '../functions/lib/shared/firebase.js';
import { Timestamp } from 'firebase-admin/firestore';
import { matchingProvider, completeMatching, getStudentBalanceGame, submitBalanceGameChoices, retryStudentBalanceMatching,
 getTeacherBalanceGame, prepareBalanceGame } from '../functions/lib/rounds/balanceGame.js';

const createdClasses=[];
before(() => virtualDevelopment(db));
after(async()=>Promise.all(createdClasses.map(id=>db.recursiveDelete(db.doc(`classes/${id}`)))));
const request=(classId,uid='student-a',version=1,choices)=>({data:{...(choices?{choices}:{}),roundId:'expired-legacy-round'},auth:{uid,token:{role:'student',pilotVersion:"v1",classId,memberId:uid,sessionVersion:version}}});
async function seed(state='collecting',count=2,existing=true,attemptId='attempt-1') {
 const classId=`balance-test-${randomUUID().replaceAll('-','')}`;createdClasses.push(classId);
 const classRef=db.doc(`classes/${classId}`);
 const uids=Array.from({length:count},(_,i)=>`student-${String.fromCharCode(97+i)}`);
 const names=Object.fromEntries(uids.map((id,i)=>[id,`가상 학생 ${i+1}`]));
 const participantKeys=Object.fromEntries(uids.map((id,i)=>[id,`anon-${String.fromCharCode(97+i)}`]));
 const sessionRef=classRef.collection('balanceGameSecrets').doc('current');
 const publicRef=classRef.collection('balanceGamePublic').doc('progress');
 await classRef.set({status:'active',schoolYear:new Date().getUTCFullYear(),memberCount:count});
 await Promise.all(uids.map(uid=>classRef.collection('members').doc(uid).set({displayName:names[uid],accessStatus:'active',sessionVersion:1})));
 if(existing){
  await sessionRef.set({state,matchingAttemptId:attemptId,participantUids:uids,participantKeys,names,choicesSubmitted:state==='collecting'?0:count});
  await publicRef.set({state,participantCount:count,completedCount:state==='collecting'?0:count,completedNames:state==='collecting'?[]:Object.values(names)});
  if(state!=='collecting')await Promise.all(uids.map((uid,i)=>sessionRef.collection('submissions').doc(uid).set({choices:i===0?Array(10).fill('A'):[...Array(9).fill('A'),'B']})));
 }
 return {classId,classRef,sessionRef,publicRef,uids};
}

test('a class with no Manitto round receives all ten questions and starts its own activity',async()=>{
 const {classId,classRef,sessionRef}=await seed('collecting',2,false);
 const before=(await classRef.get()).data();
 const game=await getStudentBalanceGame.run(request(classId));
 assert.equal(game.questions.length,10);assert.equal(game.canSubmit,true);assert.equal(game.gameId,'current');
 assert.deepEqual((await classRef.get()).data(),before);
 assert.equal((await sessionRef.get()).get('roundId'),undefined);
});

for(const status of ['active','paused','reveal_pending','archived'])test(`Manitto ${status} and its expired date do not block balance questions`,async()=>{
 const {classId,classRef}=await seed('collecting',2,false);
 const round=classRef.collection('rounds').doc('expired-legacy-round');
 await round.set({status,rosterVersion:1,endsAt:Timestamp.fromMillis(Date.now()-86_400_000)});
 await classRef.update({activeRoundId:round.id,lastRoundId:round.id});
 const before=(await round.get()).data();
 const game=await getStudentBalanceGame.run(request(classId));
 assert.equal(game.questions.length,10);assert.equal(game.canSubmit,true);
 assert.deepEqual((await round.get()).data(),before);
 await submitBalanceGameChoices.run(request(classId,'student-a',1,Array(10).fill('A')));
 assert.deepEqual((await round.get()).data(),before);
});

for(const count of [1,3])test(`${count} active members can browse ten questions without submission or an automatic exclusion`,async()=>{
 const {classId,sessionRef}=await seed('collecting',count,false);
 const game=await getStudentBalanceGame.run(request(classId));
 assert.equal(game.questions.length,10);assert.equal(game.canSubmit,false);assert.equal(game.progress,null);assert.equal(game.gameId,null);
 assert.match(game.availabilityMessage,/짝수/);assert.equal((await sessionRef.get()).exists,false);
 await assert.rejects(()=>submitBalanceGameChoices.run(request(classId,'student-a',1,Array(10).fill('A'))),e=>e.code==='failed-precondition');
});

test('duplicate submissions stay single; another student cannot receive the answers or pair map',async()=>{
 const {classId,sessionRef,publicRef}=await seed();
 await Promise.all([submitBalanceGameChoices.run(request(classId,'student-a',1,Array(10).fill('A'))),submitBalanceGameChoices.run(request(classId,'student-a',1,Array(10).fill('A')))]);
 assert.equal((await sessionRef.collection('submissions').get()).size,1);assert.equal((await publicRef.get()).get('completedCount'),1);
 const own=await getStudentBalanceGame.run(request(classId));const other=await getStudentBalanceGame.run(request(classId,'student-b'));
 assert.deepEqual(own.choices,Array(10).fill('A'));assert.equal(other.choices,null);assert.equal(other.partnerName,null);assert.equal('assignments' in other,false);
});

test('reissued cards and another class membership cannot read or submit this activity',async()=>{
 const {classId,classRef}=await seed();
 await classRef.collection('members').doc('student-a').update({sessionVersion:2});
 for(const callable of [getStudentBalanceGame,submitBalanceGameChoices,retryStudentBalanceMatching]){
  await assert.rejects(()=>callable.run(request(classId,'student-a',1,Array(10).fill('A'))),e=>e.code==='permission-denied');
  await assert.rejects(()=>callable.run(request(classId,'outside-student',1,Array(10).fill('A'))),e=>e.code==='permission-denied');
 }
});

test('anonymous matching stores a validated own pair once and records a private audit event',async()=>{
 const {classId,classRef,sessionRef,publicRef}=await seed('matching');let calls=0;
 await completeMatching({classId},sessionRef,'attempt-1',async entries=>{
  calls++;assert.deepEqual(entries,[{id:'anon-a',choices:Array(10).fill('A')},{id:'anon-b',choices:[...Array(9).fill('A'),'B']}]);
  assert.equal(JSON.stringify(entries).includes('가상'),false);return [{a:'anon-a',b:'anon-b',score:9}];
 });
 assert.equal(calls,1);assert.equal((await sessionRef.get()).get('assignments.student-a'),'student-b');
 assert.equal((await publicRef.get()).get('assignments'),undefined);assert.equal((await classRef.collection('auditLogs').get()).size,1);
 const own=await getStudentBalanceGame.run(request(classId));assert.equal(own.partnerName,'가상 학생 2');assert.equal('assignments' in own,false);
});

for(const change of ['class-archived','new-member','removed-member','blocked-member'])test(`a class or roster change prevents publishing an in-flight pair: ${change}`,async()=>{
 const {classId,classRef,sessionRef,publicRef}=await seed('matching');
 await assert.rejects(()=>completeMatching({classId},sessionRef,'attempt-1',async()=>{
  if(change==='class-archived')await classRef.update({status:'archived'});
  if(change==='new-member')await classRef.collection('members').doc('student-c').set({accessStatus:'active',sessionVersion:1,displayName:'가상 학생 3'});
  if(change==='removed-member')await classRef.collection('members').doc('student-a').delete();
  if(change==='blocked-member')await classRef.collection('members').doc('student-a').update({accessStatus:'blocked'});
  return [{a:'anon-a',b:'anon-b',score:9}];
 }),/짝을 만들지 못했어요/);
 assert.equal((await sessionRef.get()).get('assignments'),undefined);assert.equal((await publicRef.get()).get('state'),'failed');
});

test('a changed locked roster still returns questions with a preparation reason and no new session',async()=>{
 const {classId,classRef,sessionRef}=await seed();
 await Promise.all(['student-c','student-d'].map(uid=>classRef.collection('members').doc(uid).set({accessStatus:'active',sessionVersion:1,displayName:'가상 새 학생'})));
 const before=(await sessionRef.get()).data();const game=await getStudentBalanceGame.run(request(classId));
 assert.equal(game.questions.length,10);assert.equal(game.canSubmit,false);assert.match(game.availabilityMessage,/명단/);
 assert.deepEqual((await sessionRef.get()).data(),before);
});

test('a stale matching worker does not compute pairs or overwrite the current lock',async()=>{
 const {classId,sessionRef}=await seed('matching',2,true,'new-attempt');let calls=0;
 await completeMatching({classId},sessionRef,'old-attempt',async()=>{calls++;return [{a:'anon-a',b:'anon-b',score:9}];});
 assert.equal(calls,0);assert.equal((await sessionRef.get()).get('matchingAttemptId'),'new-attempt');
});

test('provider failures preserve saved choices and remain retryable without publishing a pair',async()=>{
 const {classId,sessionRef,publicRef}=await seed('matching');
 await assert.rejects(()=>completeMatching({classId},sessionRef,'attempt-1',async()=>{throw new Error('mock failure');}),/짝을 만들지 못했어요/);
 assert.equal((await sessionRef.get()).get('state'),'failed');assert.equal((await sessionRef.collection('submissions').get()).size,2);
 const game=await getStudentBalanceGame.run(request(classId));assert.equal(game.canRetry,true);assert.equal((await publicRef.get()).get('assignments'),undefined);
});

test('40 students get 20 private pairs without network or AI permission',async t=>{
 const {classId,classRef,sessionRef,publicRef}=await seed('matching',40);
 const teacher=await assignTeacher(t,classRef);
 await virtualPilot(t,db);
 await classRef.update({pilot:{active:true,teacherUid:teacher().auth.uid,policyVersion:'v1',services:['balance']}});
 const outbound=t.mock.method(globalThis,'fetch',()=>{throw new Error('external call');});
 await completeMatching({classId},sessionRef,'attempt-1');
 assert.equal(outbound.mock.callCount(),0);
 const matching=(await sessionRef.get()).get('assignments');
 assert.equal(Object.keys(matching).length,40);
 for(const [id,peer] of Object.entries(matching)) {
   assert.notEqual(id,peer);
   assert.equal(matching[peer],id);
 }
 assert.equal((await publicRef.get()).get("assignments"),undefined);
});

test('four saved responses survive a failed attempt; concurrent retry confirms exactly two private pairs', async t => {
 const {classId,classRef,sessionRef,publicRef,uids} = await seed('collecting',4,false);
 let failOnce = true;
 const api = t.mock.method(matchingProvider,"generate",async entries=>{
  assert.equal(entries.length,4);
  assert.ok(entries.every(item=>Object.keys(item).sort().join(',')==='choices,id' && !uids.includes(item.id)));
  if (failOnce) { failOnce=false; throw new Error('mock provider outage'); }
  return [0,2].map(i=>({a:entries[i].id,b:entries[i+1].id,score:10}));
 });
 const choices=Array(10).fill('A');
 for(const uid of uids.slice(0,3)) await submitBalanceGameChoices.run(request(classId,uid,1,choices));
 assert.equal(api.mock.callCount(),0);
 assert.equal((await publicRef.get()).get('completedCount'),3);
 await assert.rejects(retryStudentBalanceMatching.run(request(classId)),{code:'failed-precondition'});
 await assert.rejects(submitBalanceGameChoices.run(request(classId,uids[3],1,choices)),{code:'unavailable'});
 const failed=await getStudentBalanceGame.run(request(classId));
 assert.equal(failed.canRetry,true);
 assert.equal(failed.state,'failed');
 assert.equal(failed.partnerName,null);
 assert.equal((await sessionRef.collection('submissions').get()).size,4);
 const results=await Promise.allSettled(uids.slice(0,2).map(uid=>retryStudentBalanceMatching.run(request(classId,uid))));
 assert.ok(results.some(result=>result.status==='fulfilled'));
 assert.ok(results.every(result=>result.status==='fulfilled'||result.reason.code==='failed-precondition'));
 await retryStudentBalanceMatching.run(request(classId));
 assert.equal(api.mock.callCount(),2);
 assert.equal((await classRef.collection('auditLogs').where('action','==','balance_game.matched').get()).size,1);
 for(const [index,uid] of uids.entries()) {
  const view=await getStudentBalanceGame.run(request(classId,uid));
  assert.equal(view.state,'complete');
  assert.equal(view.partnerName,'가상 학생 '+[2,1,4,3][index]);
  assert.deepEqual(view.choices,choices);
  assert.equal('assignments' in view,false);
 }
});

async function assignTeacher(t,classRef) {
 const uid='teacher-'+randomUUID();
 const ref=db.doc('teachers/'+uid);
 t.after(()=>ref.delete());
 await ref.set({verificationStatus:'verified', pilotApproved:true});
 await classRef.update({teacherUids:[uid]});
 const token={firebase:{sign_in_provider:'google.com'},role:'teacher',teacherVerified:true};
 return data=>({auth:{uid,token},data:{classId:classRef.id,...data}});
}

test('the owning teacher can prepare once after a roster change without losing old responses or pairs', async t=>{
 const {classId,classRef,sessionRef,publicRef}=await seed('complete');
 const teacher=await assignTeacher(t,classRef);
 await sessionRef.update({assignments:{'student-a':'student-b','student-b':'student-a'}});
 const {classRef:other}=await seed();
 const outsider=await assignTeacher(t,other);
 const original=await getTeacherBalanceGame.run(teacher());
 const action={previousGameId:'current',requestId:randomUUID(),rosterVersion:original.rosterVersion};
 for(const fn of [getTeacherBalanceGame,prepareBalanceGame]){
  await assert.rejects(fn.run(outsider({classId,...action})),{code:'permission-denied'});
 }
 await classRef.collection('members').doc('student-b').update({accessStatus:'blocked'});
 assert.equal((await getTeacherBalanceGame.run(teacher())).canPrepare,false);
 await assert.rejects(prepareBalanceGame.run(teacher(action)),{code:'failed-precondition'});
 await classRef.collection('members').doc('student-c').set({accessStatus:'active',sessionVersion:1,displayName:'가상 새 학생'});
 await assert.rejects(prepareBalanceGame.run(teacher(action)),{code:'failed-precondition'});
 const status=await getTeacherBalanceGame.run(teacher());
 assert.notEqual(status.rosterVersion,original.rosterVersion);
 action.rosterVersion=status.rosterVersion;
 assert.deepEqual(status,{gameId:'current',state:'complete',activeCount:2,participantCount:2,completedCount:2,canPrepare:true,rosterChanged:true,rosterVersion:action.rosterVersion});
 const [first,duplicate]=await Promise.all([prepareBalanceGame.run(teacher(action)),prepareBalanceGame.run(teacher(action))]);
 assert.deepEqual(first,duplicate);
 assert.notEqual(first.gameId,'current');
 assert.equal(first.participantCount,2);
 assert.equal((await classRef.collection('auditLogs').where('action','==','balance_game.prepared').get()).size,1);
 const old=classRef.collection('balanceGameSecrets').doc('archive_current');
 assert.equal((await old.get()).get('assignments.student-a'),'student-b');
 assert.equal((await old.collection('submissions').get()).size,2);
 assert.equal((await sessionRef.collection('submissions').get()).size,0);
 assert.equal((await sessionRef.get()).get('assignments'),undefined);
 assert.deepEqual((await publicRef.get()).get('completedNames'),[]);
 await assert.rejects(prepareBalanceGame.run(teacher({...action,requestId:randomUUID()})),{code:'failed-precondition'});
 await assert.rejects(prepareBalanceGame.run(teacher({...action,previousGameId:first.gameId})),{code:'already-exists'});
 for(const gameId of [undefined,'current']){
  const stale=request(classId,'student-a',1,Array(10).fill('A'));
  stale.data.gameId=gameId;
  await assert.rejects(submitBalanceGameChoices.run(stale),{code:'failed-precondition'});
  await assert.rejects(retryStudentBalanceMatching.run(stale),{code:'failed-precondition'});
 }
 const game=await getStudentBalanceGame.run(request(classId));
 assert.equal(game.gameId,first.gameId);
 assert.equal(game.partnerName,null);
 assert.equal(game.choices,null);
 const fresh=request(classId,'student-a',1,Array(10).fill('A'));
 fresh.data.gameId=game.gameId;
 await submitBalanceGameChoices.run(fresh);
 assert.equal((await getStudentBalanceGame.run(request(classId))).canSubmit,false);
 assert.equal((await getTeacherBalanceGame.run(teacher())).canPrepare,false);
 assert.deepEqual((await publicRef.get()).get('completedNames'),['가상 학생 1']);
});

test('pilot balance requires enabled services, retains completion names only for authorized activity members', async t=>{
 const {classId,classRef,publicRef,sessionRef}=await seed('collecting',2,false);
 const teacher=await assignTeacher(t,classRef);
 const teacherUid=teacher().auth.uid;
 const pilot={active:true,teacherUid,policyVersion:'v1',services:[]};
 const student=request(classId,'student-a',1,Array(10).fill('A'));
 const prepare={previousGameId:null,requestId:randomUUID(),rosterVersion:(await getTeacherBalanceGame.run(teacher())).rosterVersion};
 await classRef.update({pilot});
 await virtualPilot(t,db);
 await assert.rejects(getStudentBalanceGame.run(student),{code:'permission-denied'});
 await assert.rejects(getTeacherBalanceGame.run(teacher()),{code:'permission-denied'});
 await classRef.update({'pilot.services':['balance']});
 const result=await prepareBalanceGame.run(teacher(prepare));
 student.data.gameId=result.gameId;
 await submitBalanceGameChoices.run(student);
 const progress=(await publicRef.get()).data();
 assert.deepEqual(Object.keys(progress).sort(),['completedCount','completedNames','gameId','participantCount','state','updatedAt']);
 assert.deepEqual(progress.completedNames,['가상 학생 1']);
 assert.equal(progress.completedCount,1);
 assert.equal(progress.gameId,result.gameId);
 await classRef.update({'pilot.active':false});
 await assert.rejects(prepareBalanceGame.run(teacher(prepare)),{code:'permission-denied'});
 await assert.rejects(getStudentBalanceGame.run(student),{code:'permission-denied'});
});

test('a replacement can archive an unfinished roster without overwriting an in-flight result', async t=>{
 const {classId,classRef,sessionRef,publicRef}=await seed('matching');
 const teacher=await assignTeacher(t,classRef);
 await completeMatching({classId},sessionRef,'attempt-1',async()=>{
  await classRef.collection('members').doc('student-b').update({accessStatus:'blocked'});
  await classRef.collection('members').doc('student-c').set({accessStatus:'active',sessionVersion:1,displayName:'가상 학생 3'});
  const {rosterVersion}=await getTeacherBalanceGame.run(teacher());
  await prepareBalanceGame.run(teacher({previousGameId:'current',requestId:randomUUID(),rosterVersion}));
  return [{a:'anon-a',b:'anon-b',score:9}];
 });
 assert.equal((await sessionRef.get()).get('state'),'collecting');
 assert.deepEqual((await publicRef.get()).get('completedNames'),[]);
 assert.equal((await classRef.collection('balanceGameSecrets').doc('archive_current').collection('submissions').get()).size,2);
 const newStudent=await getStudentBalanceGame.run(request(classId,'student-c'));
 assert.equal(newStudent.canSubmit,true);
 assert.equal(newStudent.partnerName,null);
});

test('matching cannot be retried before three minutes; a stale attempt can be replaced without duplicate results', async t=>{
 const {classId,sessionRef}=await seed('matching');
 await sessionRef.update({matchingStartedAt:Timestamp.now()});
 const api=t.mock.method(matchingProvider,"generate",async ()=>[{a:'anon-a',b:'anon-b',score:9}]);
 assert.equal((await getStudentBalanceGame.run(request(classId))).canRetry,false);
 await assert.rejects(retryStudentBalanceMatching.run(request(classId)),{code:'failed-precondition'});
 assert.equal(api.mock.callCount(),0);
 await sessionRef.update({matchingStartedAt:Timestamp.fromMillis(Date.now()-181_000)});
 assert.equal((await getStudentBalanceGame.run(request(classId))).canRetry,true);
 await retryStudentBalanceMatching.run(request(classId));
 await retryStudentBalanceMatching.run(request(classId));
 assert.equal(api.mock.callCount(),1);
 assert.equal((await getStudentBalanceGame.run(request(classId))).partnerName,'가상 학생 2');
});

test("closing balance prevents computation and prevents publishing a late result", async t => {
 const {classId,classRef,sessionRef,publicRef}=await seed('matching');
 const teacher=await assignTeacher(t,classRef);
 await classRef.update({pilot:{active:true,teacherUid:teacher().auth.uid,policyVersion:'v1',services:[]}});
 await virtualPilot(t, db);
 let calls=0;
 const run=()=>completeMatching({classId},sessionRef,'attempt-1',async entries=>{
   calls++;
   assert.ok(entries.every(item=>Object.keys(item).sort().join(',')==='choices,id'));
   await classRef.update({'pilot.services':[]});
   return [{a:entries[0].id,b:entries[1].id,score:9}];
 });
 await assert.rejects(run(),{code:'unavailable'});
 assert.equal(calls,0);
 await classRef.update({'pilot.services':['balance']});
 await sessionRef.update({state:'matching'});
 await assert.rejects(run(),{code:'unavailable'});
 assert.equal(calls,1);
 assert.equal((await sessionRef.get()).get('assignments'),undefined);
 assert.equal((await publicRef.get()).get('state'),'failed');
 assert.equal((await sessionRef.collection('submissions').get()).size,2);
});
