import {HttpsError} from "firebase-functions/v2/https";
import {inputFingerprint} from "../shared/idempotency.js";
import {requireRecord, requireText} from "../shared/validation.js";

const base = "https://jhystopaacyfvjxhnpyd.supabase.co/functions/v1/class-missions-";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type Row = Record<string,unknown>;
type Link = {
  token:string; className:string; boardId:string; roster:Map<string,string>;
  code?:string; name?:string; bearer?:string; expiresAt?:number;
};
type Post = (body:Row, bearer?:string) => Promise<unknown>;
function missing():never {throw new HttpsError("failed-precondition","학급의 과제 연결과 사용 권한을 확인해 주세요.");}
function conflict():never {throw new HttpsError("aborted","과제가 바뀌었어요. 다시 불러와 주세요.");}
function rows(raw:unknown,max=60) {
  if (!Array.isArray(raw) || raw.length>max) missing();
  const values = raw.map(value=>requireRecord(value));
  if (values.some(v=>typeof v.id!=="string" || !uuid.test(v.id)) || new Set(values.map(v=>v.id)).size!==values.length) missing();
  return values;
}

function asRecord(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}

// The server secret is keyed by class ID. Firestore holds only the approved board and roster fingerprint.
export function schooldocBinding(board:{token:string;className:string;endpoint:string}, members:string[][],
  raw:unknown, actor:{student:string}|{teacher:string}):Link {
  const config = asRecord(raw);
  if (!config) missing();
  if (board.endpoint !== base+"public" || config.token !== board.token || typeof config.boardId !== "string"
      || !uuid.test(config.boardId) || members.length===0 || members.length>40) missing();
  const mappings = asRecord(config.students);
  if (!mappings || Object.keys(mappings).length!==members.length) missing();
  const link:Link={token:board.token,className:board.className,boardId:config.boardId,roster:new Map()};
  const codes = new Set<string>();
  for (const [uid,name] of members) {
    if (!Object.hasOwn(mappings,uid)) missing();
    const mapping = asRecord(mappings[uid]);
    if (!mapping) missing();
    const {code,id,externalName} = mapping;
    if (typeof id!=="string" || !uuid.test(id) || link.roster.has(id) ||
      typeof code!=="string" || !/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(code) || codes.has(code)) missing();
    const expected = externalName === undefined ? name : requireText(externalName,"표시 이름",60);
    codes.add(code);
    link.roster.set(id,expected);
    if ("student" in actor && uid===actor.student) Object.assign(link,{code,name:expected});
  }
  if ("student" in actor) {
    if (!link.code) missing();
  } else {
    if (config.teacherUid !== actor.teacher || typeof config.accessToken!=="string" || !config.accessToken.trim() ||
      typeof config.expiresAt!=="number" || !(config.expiresAt>Date.now()+10000)) missing();
    link.bearer=config.accessToken;
    link.expiresAt=config.expiresAt;
  }
  return link;
}

async function post(body:Row,bearer?:string):Promise<unknown> {
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT==="demo-manitto" || process.env.FUNCTIONS_EMULATOR) missing();
  try {
    const response=await fetch(base+(bearer?"admin":"public"),{
      method:"POST",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(9000),
      headers:{"Content-Type":"application/json",...(bearer && {Authorization:"Bearer "+bearer})},
      body:JSON.stringify(body),
    });
    if (response.status===409) conflict();
    if (!response.ok) missing();
    return await response.json();
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError("unavailable","과제 저장 결과를 확인하지 못했어요. 목록을 다시 불러와 주세요.");
  }
}

async function recheck(link:Link, authorize:()=>Promise<Link>) {
  const current=await authorize();
  const key=(item:Link)=>inputFingerprint({...item,roster:[...item.roster]});
  if (key(current)!==key(link)) missing();
}

export async function studentSchooldoc(authorize:()=>Promise<Link>,identity:string,
  change?:{missionId:string;status:"reported"|"unmarked"}, send:Post=post) {
  const link=await authorize();
  if (!link.code || link.bearer) missing();
  const request = async (body:Row)=>{
    const raw=requireRecord(await send({...body,token:link.token,code:link.code}));
    if (raw.className!==link.className || raw.studentName!==link.name) missing();
    const missions = rows(raw.missions).map(({id,title,description,startDate,dueDate,requiresConfirmation,status,check,checkedAt})=>{
      if (typeof title!=="string" || typeof description!=="string" || typeof requiresConfirmation!=="boolean"
        || typeof startDate!=="string" || typeof dueDate!=="string" || !(checkedAt===null || typeof checkedAt==="string")
        || typeof status!=="string" || typeof check!=="string") missing();
      return {id,title,description,startDate,dueDate,requiresConfirmation,status,check,checkedAt};
    });
    return {kind:"linked" as const, view:{className:link.className,studentName:identity,missions}};
  };
  const before=await request({action:"view"});
  await recheck(link,authorize);
  if (!change) return before;
  const item=before.view.missions.find(m=>m.id===change.missionId);
  if (!item || item.status!=="open" || (change.status==="reported" ? item.check!=="unmarked" :
    !["reported","pending"].includes(item.check))) conflict();
  const saved=await request({action:"mark",missionId:change.missionId,status:change.status});
  await recheck(link,authorize);
  const check=saved.view.missions.find(m=>m.id===change.missionId)?.check;
  if (!check || !(change.status==="reported" ? ["pending","reported","confirmed"] : ["unmarked"]).includes(check)) conflict();
  return saved;
}

function boardState(raw:unknown,link:Link) {
  const board=requireRecord(raw), state=requireRecord(board.state);
  if (board.id!==link.boardId || board.publicEnabled!==true || board.publicToken!==link.token ||
    state.className!==link.className || typeof board.version!=="number" || !Number.isSafeInteger(board.version)) missing();
  const roster=rows(state.roster,40);
  if (roster.length!==link.roster.size || roster.some(r=>!link.roster.has(String(r.id)) || link.roster.get(String(r.id))!==r.name)) missing();
  const missions=rows(state.missions).filter(m=>m.status==="open");
  const tasks=missions.map(({id,title,description,dueDate})=>{
    if (typeof id!=="string" || typeof description!=="string" || typeof title!=="string" || typeof dueDate!=="string") missing();
    return {id,title,description,dueDate,version:1};
  });
  return {missions,tasks,boardVersion:board.version};
}

export async function teacherSchooldoc(authorize:()=>Promise<Link>, input:Row, send:Post=post) {
  const link=await authorize();
  if (!link.bearer || link.code) missing();
  const {boards}=requireRecord(await send({action:"list"},link.bearer));
  if (!Array.isArray(boards)) missing();
  const board=boardState(boards.find(b=>b?.id===link.boardId),link);
  await recheck(link,authorize);
  if (input.task===undefined) return {tasks:board.tasks, boardVersion:board.boardVersion};
  if (input.boardVersion!==board.boardVersion) conflict();
  const draft=requireRecord(input.task);
  const {description,dueDate,id,version}=draft;
  const title=requireText(draft.title,"제목",100);
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul"}).format(new Date());
  if (typeof id!=="string" || !uuid.test(id) || typeof description!=="string" || description.length>1000 ||
    typeof dueDate!=="string" || !/^\d{4}-\d\d-\d\d$/.test(dueDate) || dueDate<today ||
    !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10)!==dueDate) missing();
  const previous=board.missions.find(m=>m.id===id);
  if (version!==(previous?1:0)) conflict();
  const targetStudentIds=previous ? rows(previous.targets,40).map(t=>String(t.id)) : [...link.roster.keys()];
  if (!targetStudentIds.length || targetStudentIds.some(id=>!link.roster.has(id))) missing();
  const mission={title,description:description.trim(),dueDate,startDate:previous?.startDate ?? today,status:"open",
    requiresConfirmation:previous?.requiresConfirmation ?? false,targetStudentIds};
  const saved = requireRecord(await send({action:"saveMission",boardId:link.boardId,version:board.boardVersion,
    ...(previous && {missionId:id}),mission},link.bearer));
  await recheck(link,authorize);
  const result=boardState(saved.board,link);
  const changed=result.tasks.filter(task=>previous ? task.id===id : !board.tasks.some(old=>old.id===task.id));
  if (changed.length!==1 || changed[0].title!==title || changed[0].dueDate!==dueDate ||
      changed[0].description!==description.trim() || result.boardVersion<=board.boardVersion) conflict();
  return {tasks:result.tasks,boardVersion:result.boardVersion,savedId:changed[0].id};
}
