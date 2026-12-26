import { useEffect, useRef, useState } from "react";
import { call } from "./firebase";
import { WorldButton, WorldPixelIcon } from "./WorldPage";

type Notice = { draftText: string; postedText: string | null; version: number };
type Game = {
  gameId: string | null; state: "collecting" | "matching" | "failed" | "complete" | null;
  activeCount: number; participantCount: number; completedCount: number; rosterChanged: boolean; rosterVersion: string; canPrepare: boolean;
};

type Props = { classId: string; onDirtyChange?: (dirty: boolean) => void };

function useBoardData<T>(classId: string, method: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    void call<{ classId: string }, T>(method, { classId })
      .then(result => { if (active) setData(result); })
      .catch(reason => {
        if (active) setError(reason?.code === "functions/permission-denied"
          ? "이 학급에서는 사용할 수 없어요. 이용 권한을 확인해 주세요."
          : "정보를 불러오지 못했어요. 연결을 확인해 주세요.");
      });
    return () => { active = false; };
  }, [classId, method, revision]);
  const reload = () => refresh(value => value + 1);
  const fallback = error ? <div role="alert"><p>{error}</p>
    <WorldButton variant="secondary" onClick={reload}>다시 불러오기</WorldButton></div>
    : <p role="status">불러오는 중이에요…</p>;
  return { data, setData, reload, fallback };
}

export function TeacherClassBoard({ classId, onDirtyChange }: Props) {
  const { data, setData, reload, fallback } = useBoardData<Notice>(classId, "getTeacherClassBoard");
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const text = edit ?? data?.draftText ?? "";
  const dirty = Boolean(data && text !== data.draftText);
  const valid = Boolean(text.trim()) && !/[<>]|https?:\/\/|www\./i.test(text);
  useEffect(() => { onDirtyChange?.(dirty || busy); }, [dirty, busy, onDirtyChange]);

  async function change(action: "save" | "publish" | "unpublish") {
    if (!data || busy) return;
    if (action === "unpublish" && !window.confirm("게시한 공지를 내릴까요? 저장한 초안은 남아요.")) return;
    const input = { classId, version: data.version, action, ...(action !== "unpublish" && { text: text.trim() }) };
    const key = JSON.stringify(input);
    if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
    setBusy(true); setStatus(""); setError("");
    try {
      const result = await call<typeof input & { requestId: string }, { version: number }>("updateClassNotice",
        { ...input, requestId: pending.current.requestId });
      pending.current = null;
      setData({ version: result.version, draftText: input.text ?? data.draftText,
        postedText: action === "save" ? data.postedText : input.text ?? null });
      if (action !== "unpublish") setEdit(null);
      setStatus(action === "save" ? "초안을 저장했어요. 게시 중인 내용은 그대로예요."
        : action === "publish" ? "우리 반 학생들에게 공지를 게시했어요." : "공지를 내렸어요.");
    } catch (reason) {
      const code = (reason as { code?: string })?.code;
      setError(code === "functions/failed-precondition" ? "다른 곳에서 수정한 공지가 있어요. 최신 공지를 확인해 주세요."
        : code === "functions/permission-denied" ? "게시 권한을 확인해 주세요."
        : "저장 결과를 확인하지 못했어요. 다시 시도하거나 최신 공지를 확인해 주세요.");
    } finally { setBusy(false); }
  }

  return <>
    <section className="panel stack" aria-labelledby="notice-heading">
      <h2 id="notice-heading" data-teacher-page-title tabIndex={-1}><WorldPixelIcon name="bulletin" /> 우리 반 공지</h2>
      {data ? <>
        <label htmlFor="class-notice">공지 내용 · {text.length}/140자
          <textarea id="class-notice" maxLength={140} rows={3} value={text} disabled={busy}
            aria-describedby="notice-hint" onChange={event => {
              setEdit(event.target.value); setStatus("");
            }} />
        </label>
        <p id="notice-hint" className="field-help">이름·연락처·링크 없이 적어 주세요. 게시하면 마니또 시즌과 관계없이 우리 반 전체가 볼 수 있어요.</p>
        {text.trim() && !valid && <p role="alert">링크와 HTML 태그를 빼 주세요.</p>}
        <div className="action-row">
          <WorldButton disabled={busy || !valid || text.trim() === data.postedText}
            onClick={() => void change("publish")}>공지 게시</WorldButton>
          <WorldButton variant="secondary" disabled={busy || !valid || !dirty}
            onClick={() => void change("save")}>초안 저장</WorldButton>
          {data.postedText && <WorldButton variant="quiet" disabled={busy}
            onClick={() => void change("unpublish")}>공지 내리기</WorldButton>}
        </div>
        <p role="status">{busy ? "저장하는 중이에요…" : status || (dirty ? "저장하지 않은 내용이 있어요." : "")}</p>
        {error && <div role="alert"><p>{error}</p>
          <WorldButton variant="secondary" onClick={() => {
            if (dirty && !window.confirm("저장하지 않은 입력을 버리고 최신 공지를 불러올까요?")) return;
            setEdit(null); pending.current = null; setError(""); reload();
          }}>최신 공지 불러오기</WorldButton></div>}
        <h3>학생에게 보이는 공지</h3>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{data.postedText ?? "게시한 공지가 없어요."}</p>
      </> : fallback}
    </section>
    <BalancePreparation classId={classId} />
  </>;
}

function BalancePreparation({ classId }: { classId: string }) {
  const { data, reload, fallback } = useBoardData<Game>(classId, "getTeacherBalanceGame");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<string | null>(null);
  async function prepare() {
    if (!data?.canPrepare || !data.rosterVersion || busy || !window.confirm(
      `현재 명단 ${data.activeCount}명으로 새 자리바꾸기를 열까요? 이전 응답과 결과는 보존되고 새 활동에는 복사되지 않아요.`)) return;
    setBusy(true); setMessage("");
    pending.current ??= crypto.randomUUID();
    try {
      const input = { classId, requestId: pending.current, previousGameId: data.gameId, rosterVersion: data.rosterVersion };
      const result = await call<typeof input, { participantCount: number }>("prepareBalanceGame", input);
      pending.current = null;
      setMessage(`${result.participantCount}명으로 새 활동을 열었어요.`);
      reload();
    } catch {
      setMessage("새 활동을 확인하지 못했어요. 현재 명단과 활동 상태를 다시 확인해 주세요.");
    } finally { setBusy(false); }
  }
  return <section className="panel" aria-labelledby="balance-heading">
    <h2 id="balance-heading"><WorldPixelIcon name="desk" /> 자리바꾸기</h2>
    {data ? <>
      <p>현재 명단 {data.activeCount}명{data.state && ` · 응답 ${data.completedCount}/${data.participantCount}명 · ${{
        collecting: "응답 대기", matching: "짝 정하는 중", failed: "짝 정하기 실패", complete: "짝 정하기 완료",
      }[data.state]}`}</p>
      {data.rosterChanged && <p>명단이 바뀌었어요. 입장 카드 상태를 확인하고 새 활동을 준비해 주세요.</p>}
      {!data.canPrepare && <p>{data.activeCount < 2 || data.activeCount > 40 || data.activeCount % 2
        ? "학생·입장 카드에서 참여 가능한 인원을 2~40명 사이 짝수로 맞춰 주세요."
        : data.state === "failed" ? "학생이 저장한 응답은 남아 있어요. 활동 화면에서 짝 정하기를 다시 시도해 주세요."
        : "현재 활동을 마치면 새 활동을 열 수 있어요."}</p>}
      <div className="action-row">
        <WorldButton variant="secondary" disabled={busy || !data.canPrepare || !data.rosterVersion}
          onClick={() => void prepare()}>새 자리바꾸기 열기</WorldButton>
        <WorldButton variant="quiet" disabled={busy}
          onClick={() => { setMessage(""); pending.current = null; reload(); }}>명단과 상태 확인</WorldButton>
      </div>
    </> : fallback}
    <p role="status">{busy ? "새 활동을 준비하고 있어요…" : message}</p>
  </section>;
}
