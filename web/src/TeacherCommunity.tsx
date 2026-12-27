import { useEffect, useRef, useState } from "react";
import { call } from "./firebase";
import "./teacher-manitto.css";

type Community = { roundId: string; draftText: string; postedText: string | null; postedAt: string | null };
type Action = "save" | "publish" | "unpublish";

function hasWindowPreview(): boolean {
  return typeof window !== "undefined"
    && Boolean((window as unknown as { __MANITTO_PREVIEW__?: { teacherRoomPreview?: boolean } }).__MANITTO_PREVIEW__?.teacherRoomPreview);
}

export function TeacherCommunity({ classId, roundId, roundStatus, previewMode }: {
  classId: string;
  roundId: string;
  roundStatus: string;
  previewMode?: boolean;
}) {
  const isPreview = Boolean(previewMode || hasWindowPreview());
  const [saved, setSaved] = useState<Community | null>(null);
  const [draft, setDraft] = useState("");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef<{ key: string; requestId: string } | null>(null);

  async function load(resetDraft = true) {
    if (isPreview) {
      const sampleText = roundStatus === "archived"
        ? "1학기 마니또를 따뜻하게 마무리해 주어서 고마워요!"
        : "이번 주에는 고마운 마음을 짧은 인사말로 먼저 전해 봐요!";
      const sample: Community = {
        roundId,
        draftText: sampleText,
        postedText: sampleText,
        postedAt: new Date().toISOString(),
      };
      setSaved(sample);
      if (resetDraft) setDraft(sample.draftText);
      return;
    }
    const result = await call<{ classId: string; roundId: string }, Community>("getTeacherCommunity", { classId, roundId });
    setSaved(result);
    if (resetDraft) setDraft(result.draftText);
  }

  useEffect(() => {
    let active = true;
    setSaved(null);
    setDraft("");
    setPreview(false);
    setError("");
    setNotice("");
    pending.current = null;
    if (isPreview) {
      const sampleText = roundStatus === "archived"
        ? "1학기 마니또를 따뜻하게 마무리해 주어서 고마워요!"
        : "이번 주에는 고마운 마음을 짧은 인사말로 먼저 전해 봐요!";
      setSaved({
        roundId,
        draftText: sampleText,
        postedText: sampleText,
        postedAt: new Date().toISOString(),
      });
      setDraft(sampleText);
      return () => { active = false; };
    }
    void call<{ classId: string; roundId: string }, Community>("getTeacherCommunity", { classId, roundId })
      .then((result) => {
        if (active) {
          setSaved(result);
          setDraft(result.draftText);
        }
      })
      .catch(() => {
        if (active) setError("안내를 불러오지 못했어요.");
      });
    return () => { active = false; };
  }, [classId, roundId, roundStatus, isPreview]);

  async function change(action: Action) {
    const text = draft.trim();
    if (isPreview) {
      setError("");
      setPreview(false);
      if (action === "save") {
        setSaved((old) => ({
          roundId,
          draftText: text,
          postedText: old?.postedText ?? null,
          postedAt: old?.postedAt ?? null,
        }));
        setNotice("초안을 저장했어요. 아직 학생에게 보이지 않아요.");
      } else if (action === "publish") {
        setSaved((old) => ({
          roundId,
          draftText: old?.draftText ?? text,
          postedText: old?.draftText ?? text,
          postedAt: new Date().toISOString(),
        }));
        setNotice("학생 화면에 안내를 게시했어요.");
      } else {
        setSaved((old) => ({
          roundId,
          draftText: old?.draftText ?? draft,
          postedText: null,
          postedAt: null,
        }));
        setNotice("학생 화면에서 안내를 내렸어요.");
      }
      return;
    }

    const key = `${roundId}:${action}:${action === "save" ? text : saved?.draftText ?? ""}`;
    if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await call<object, object>("updateRoundCommunity", {
        classId,
        roundId,
        action,
        ...(action === "save" ? { text } : {}),
        requestId: pending.current.requestId,
      });
      pending.current = null;
      try {
        await load(action !== "save");
      } catch {
        setError("변경은 완료됐어요. 최신 안내를 다시 불러와 확인해 주세요.");
      }
      setPreview(false);
      setNotice(
        action === "save"
          ? "초안을 저장했어요. 아직 학생에게 보이지 않아요."
          : action === "publish"
            ? "학생 화면에 안내를 게시했어요."
            : "학생 화면에서 안내를 내렸어요.",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "안내를 변경하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const editable = !["cancelled", "archived"].includes(roundStatus);

  return (
    <section className="teacher-community" aria-label="우리 반 소식 설정">
      <div className="teacher-community-head">
        <h3>학생 화면 · 우리 반 소식</h3>
        <span className={`world-badge ${saved?.postedText ? "world-badge--active" : "world-badge--muted"}`}>
          {saved?.postedText ? "게시 중" : "미게시"}
        </span>
      </div>
      <p className="field-help">
        학급 활동 숫자는 비공개예요. 학생에게는 검토된 배려 아이디어와 게시된 선생님 안내만 보여요.
      </p>
      {error && (
        <div className="world-toast world-toast--error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="small outline"
            onClick={() => void load().catch(() => setError("다시 불러오지 못했어요."))}
          >
            다시 불러오기
          </button>
        </div>
      )}
      {notice && <p className="world-toast world-toast--notice" role="status">{notice}</p>}
      {!saved && !error && <p role="status">안내를 불러오는 중이에요…</p>}
      {saved && (
        <>
          <div className="teacher-community-current">
            <strong>현재 학생에게 보이는 안내</strong>
            <p>{saved.postedText ?? "게시된 안내가 없어요."}</p>
          </div>
          {editable && (
            <>
              <label>
                선생님 안내 초안
                <textarea
                  maxLength={140}
                  rows={3}
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setPreview(false);
                  }}
                />
              </label>
              <p className="field-help">
                {[...draft].length}/140자 · 학생 이름, 연락처, 특정 학생을 알아볼 사안, 배정 관계나 쪽지 원문은 적지 마세요.
              </p>
              <div className="action-row">
                <button
                  type="button"
                  className="outline"
                  disabled={busy || !draft.trim() || draft.trim() === saved.draftText}
                  onClick={() => void change("save")}
                >
                  초안 저장
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy || !saved.draftText || draft.trim() !== saved.draftText}
                  onClick={() => setPreview((value) => !value)}
                >
                  {preview ? "미리보기 닫기" : "학생 화면 미리보기"}
                </button>
                {saved.postedText && (
                  <button
                    type="button"
                    className="danger outline"
                    disabled={busy}
                    onClick={() => void change("unpublish")}
                  >
                    게시 내리기
                  </button>
                )}
              </div>
              {preview && (
                <div className="teacher-community-preview">
                  <strong>학생에게 보일 내용</strong>
                  <p>{saved.draftText}</p>
                  <button type="button" className="primary-cta" disabled={busy} onClick={() => void change("publish")}>
                    이 안내 게시
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
