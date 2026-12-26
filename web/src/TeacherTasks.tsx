import { useEffect, useRef, useState, type FormEvent } from "react";
import {teacherTasksLinked} from "./teacherNavigation";
import { call } from "./firebase";
import { schooldocToday } from "./schooldocMissionsApi";
import { WorldButton } from "./WorldPage";

type Task = {id:string; title:string; description:string; dueDate:string; version:number};
const newTask = (): Task => ({id:crypto.randomUUID(), title:"", description:"", dueDate:schooldocToday(), version:0});
const loadTasks = (classId:string, task?:Task,boardVersion?:number) =>
  call<object, {tasks:Task[];boardVersion?:number;savedId?:string}>(teacherTasksLinked ? "teacherLinkedTasks" : "teacherDemoTasks",
    task ? {classId,task,...(teacherTasksLinked ? {boardVersion} : {})} : {classId});

export function TeacherTasks({classId,onDirtyChange}:{classId:string; onDirtyChange:(dirty:boolean)=>void}) {
  const [tasks,setTasks] = useState<Task[]>();
  const [draft,setDraft] = useState(newTask);
  const [busy,setBusy] = useState(true);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [refresh,setRefresh] = useState(0);
  const revision = useRef<number | undefined>(undefined);
  const saving = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setBusy(true); setTasks(undefined); setError(""); setNotice("");
    void loadTasks(classId).then(({tasks,boardVersion}) => {
      if (generation.current !== current) return;
      revision.current = boardVersion;
      setTasks(tasks);
      setDraft(newTask());
    }).catch(() => {
      if (generation.current === current) setError(teacherTasksLinked ? "Schooldoc 연결과 교사 로그인 상태를 확인해 주세요." : "가상 학급의 과제와 교사 권한을 확인해 주세요.");
    }).finally(() => {
      if (generation.current === current) setBusy(false);
    });
    return () => { generation.current++; };
  },[classId,refresh]);

  const original = tasks?.find(task => task.id === draft.id);
  const dirty = draft.title !== (original?.title ?? "") || draft.description !== (original?.description ?? "")
    || draft.dueDate !== (original?.dueDate ?? schooldocToday());
  useEffect(() => { onDirtyChange(dirty || saving.current); }, [onDirtyChange, dirty, busy]);

  function select(id:string) {
    if (dirty && !window.confirm("저장하지 않은 내용을 지우고 과제를 바꿀까요?")) return;
    setDraft(tasks?.find(task => task.id === id) ?? newTask());
    setNotice(""); setError("");
  }

  async function save(event:FormEvent) {
    event.preventDefault();
    if (busy || saving.current || !draft.title.trim()) return;
    const current = generation.current;
    saving.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await loadTasks(classId,draft,revision.current);
      if (generation.current !== current) return;
      const saved = result.tasks.find(task => task.id === (result.savedId ?? draft.id));
      if (!saved) throw new Error();
      revision.current = result.boardVersion;
      setTasks(result.tasks); setDraft(saved);
      setNotice(teacherTasksLinked ? "Schooldoc에 저장했어요." : draft.version ? "가상 학급 과제를 수정했어요." : "가상 학급 과제를 등록했어요.");
    } catch {
      if (generation.current === current) setError("저장 결과를 확인하지 못했어요. 목록을 다시 불러와 확인해 주세요.");
    } finally {
      saving.current = false;
      if (generation.current === current) setBusy(false);
    }
  }

  return <section className="panel" aria-labelledby="teacher-demo-tasks">
    <header className="teacher-service-heading"><div>
      <span className="context-badge">{teacherTasksLinked ? "Schooldoc 연결" : "가상 학급 전용"}</span>
      <h2 id="teacher-demo-tasks" data-teacher-page-title tabIndex={-1}>오늘 할 일</h2>
      <p>{teacherTasksLinked ? "새 과제는 학급 전체에 게시돼요. 진행 중인 과제는 기존 대상과 확인 방식을 유지해요." : "이 학급의 학생 화면에만 게시돼요. Schooldoc에는 저장되지 않아요."}</p>
    </div></header>
    {!tasks && busy && <p role="status">과제를 불러오고 있어요.</p>}
    {tasks && <form className="stack world-form-content" onSubmit={save} aria-busy={busy}>
      {tasks.length > 0 && <label>과제 선택
        <select value={draft.version ? draft.id : ""} disabled={busy} onChange={event => select(event.target.value)}>
          <option value="">새 과제</option>
          {tasks.map(task => <option key={task.id} value={task.id}>{task.title} · {task.dueDate}</option>)}
        </select>
      </label>}
      <label>과제 제목<input required maxLength={100} disabled={busy} value={draft.title}
        onChange={event => setDraft({...draft,title:event.target.value})}/></label>
      <label>설명 (선택)<textarea rows={3} maxLength={1000} disabled={busy} value={draft.description}
        onChange={event => setDraft({...draft,description:event.target.value})}/></label>
      <label>마감일<input type="date" required min={schooldocToday()} disabled={busy} value={draft.dueDate}
        onChange={event => setDraft({...draft,dueDate:event.target.value})}/></label>
      <WorldButton type="submit" disabled={busy || !draft.title.trim()}>
        {busy ? "저장하는 중…" : draft.version ? "수정 저장" : "과제 등록"}
      </WorldButton>
    </form>}
    {notice && <p className="world-state" role="status">{notice}</p>}
    {error && <div className="world-state world-state--error" role="alert">
      <p>{error}</p>
      <WorldButton variant="secondary" disabled={busy} onClick={() => {
        if (!tasks || window.confirm("작성 중인 내용을 지우고 목록을 다시 불러올까요?")) setRefresh(refresh+1);
      }}>다시 불러오기</WorldButton>
    </div>}
  </section>;
}
