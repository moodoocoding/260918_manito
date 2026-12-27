import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "./DesignSystem";
import { call } from "./firebase";
import type { TeacherPage } from "./teacherNavigation";
import { WorldButton, WorldPixelIcon } from "./WorldPage";
import "./teacher-services.css";

type Notice = { draftText: string; postedText: string | null; version: number };
type BalanceChoice = { id: string; label: string; count: number };
type Game = {
  gameId: string | null;
  state: "collecting" | "matching" | "failed" | "complete" | null;
  activeCount: number;
  participantCount: number;
  completedCount: number;
  rosterChanged: boolean;
  rosterVersion: string;
  canPrepare: boolean;
  question?: string;
  choices?: [BalanceChoice, BalanceChoice];
};

type Props = {
  classId: string;
  onDirtyChange?: (dirty: boolean) => void;
  previewMode?: boolean;
  onNavigate?: (page: TeacherPage) => void;
};

const PREVIEW_INITIAL_NOTICE: Notice = {
  draftText: "이번 주 금요일 3교시는 도서관 독서 활동이에요! 읽고 싶은 책 한 권을 미리 골라 오세요.",
  postedText: "이번 주 금요일 3교시는 도서관 독서 활동이에요! 읽고 싶은 책 한 권을 미리 골라 오세요.",
  version: 1,
};

const PREVIEW_BALANCE_ROUNDS: Array<{ question: string; choices: [BalanceChoice, BalanceChoice] }> = [
  {
    question: "점심시간에 더 하고 싶은 활동은?",
    choices: [
      { id: "A", label: "운동장에서 피구하기", count: 2 },
      { id: "B", label: "교실에서 보드게임하기", count: 2 },
    ],
  },
  {
    question: "학급 체험학습으로 더 가고 싶은 곳은?",
    choices: [
      { id: "A", label: "과학관 체험하기", count: 0 },
      { id: "B", label: "생태공원 산책하기", count: 0 },
    ],
  },
];

function createPreviewBalanceGame(roundIndex = 0): Game {
  const sample = PREVIEW_BALANCE_ROUNDS[roundIndex % PREVIEW_BALANCE_ROUNDS.length];
  const completedCount = sample.choices[0].count + sample.choices[1].count;
  return {
    gameId: `preview-balance-${roundIndex + 1}`,
    state: "collecting",
    activeCount: 6,
    participantCount: 6,
    completedCount,
    rosterChanged: false,
    rosterVersion: `preview-v${roundIndex + 1}`,
    canPrepare: false,
    question: sample.question,
    choices: [
      { ...sample.choices[0] },
      { ...sample.choices[1] },
    ],
  };
}

function useBoardData<T>(classId: string, method: string, previewInitial?: () => T) {
  const [data, setData] = useState<T | null>(() => (previewInitial ? previewInitial() : null));
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const isPreview = Boolean(previewInitial);

  useEffect(() => {
    if (isPreview) {
      setError("");
      setData((prev) => prev ?? (previewInitial ? previewInitial() : null));
      return;
    }
    let active = true;
    setData(null);
    setError("");
    void call<{ classId: string }, T>(method, { classId })
      .then((result) => {
        if (active) setData(result);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason?.code === "functions/permission-denied"
              ? "이 학급에서는 사용할 수 없어요. 이용 권한을 확인해 주세요."
              : "정보를 불러오지 못했어요. 연결을 확인해 주세요.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [classId, method, revision, isPreview]);

  const reload = () => {
    if (isPreview) return;
    refresh((value) => value + 1);
  };

  const fallback = error ? (
    <div className="world-toast world-toast--error" role="alert">
      <span>{error}</span>
      <WorldButton variant="secondary" onClick={reload}>다시 불러오기</WorldButton>
    </div>
  ) : (
    <p className="world-state" role="status">불러오는 중이에요…</p>
  );

  return { data, setData, reload, fallback };
}

export function TeacherClassBoard({ classId, onDirtyChange, previewMode = false, onNavigate }: Props) {
  const { data, setData, reload, fallback } = useBoardData<Notice>(
    classId,
    "getTeacherClassBoard",
    previewMode ? () => ({ ...PREVIEW_INITIAL_NOTICE }) : undefined,
  );
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    detail: string;
    confirmLabel: string;
    run: () => void;
  } | null>(null);
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const text = edit ?? data?.draftText ?? "";
  const dirty = Boolean(data && text !== data.draftText);
  const valid = Boolean(text.trim()) && !/[<>]|https?:\/\/|www\./i.test(text);

  useEffect(() => {
    onDirtyChange?.(dirty || busy);
  }, [dirty, busy, onDirtyChange]);

  async function executeNoticeChange(action: "save" | "publish" | "unpublish") {
    if (!data || busy) return;
    const trimmed = text.trim();

    if (previewMode) {
      setStatus("");
      setError("");
      setData({
        version: data.version + 1,
        draftText: action === "unpublish" ? data.draftText : trimmed,
        postedText: action === "save" ? data.postedText : action === "publish" ? trimmed : null,
      });
      if (action !== "unpublish") setEdit(null);
      setStatus(
        action === "save"
          ? "초안을 저장했어요. 게시 중인 내용은 그대로예요."
          : action === "publish"
            ? "우리 반 학생들에게 공지를 게시했어요."
            : "공지를 내렸어요.",
      );
      return;
    }

    const input = { classId, version: data.version, action, ...(action !== "unpublish" && { text: trimmed }) };
    const key = JSON.stringify(input);
    if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const result = await call<typeof input & { requestId: string }, { version: number }>("updateClassNotice", {
        ...input,
        requestId: pending.current.requestId,
      });
      pending.current = null;
      setData({
        version: result.version,
        draftText: input.text ?? data.draftText,
        postedText: action === "save" ? data.postedText : input.text ?? null,
      });
      if (action !== "unpublish") setEdit(null);
      setStatus(
        action === "save"
          ? "초안을 저장했어요. 게시 중인 내용은 그대로예요."
          : action === "publish"
            ? "우리 반 학생들에게 공지를 게시했어요."
            : "공지를 내렸어요.",
      );
    } catch (reason) {
      const code = (reason as { code?: string })?.code;
      setError(
        code === "functions/failed-precondition"
          ? "다른 곳에서 수정한 공지가 있어요. 최신 공지를 확인해 주세요."
          : code === "functions/permission-denied"
            ? "게시 권한을 확인해 주세요."
            : "저장 결과를 확인하지 못했어요. 다시 시도하거나 최신 공지를 확인해 주세요.",
      );
    } finally {
      setBusy(false);
    }
  }

  function requestNoticeChange(action: "save" | "publish" | "unpublish") {
    if (action === "unpublish") {
      setConfirmDialog({
        title: "게시한 공지를 내릴까요?",
        detail: "학생 게시판에서 현재 공지가 사라져요. 작성해 둔 초안 내용은 그대로 남아 다시 게시할 수 있어요.",
        confirmLabel: "공지 내리기",
        run: () => void executeNoticeChange("unpublish"),
      });
      return;
    }
    void executeNoticeChange(action);
  }

  function requestReloadLatest() {
    const doReload = () => {
      setEdit(null);
      pending.current = null;
      setError("");
      setStatus("");
      reload();
    };
    if (dirty) {
      setConfirmDialog({
        title: "저장하지 않은 입력을 버릴까요?",
        detail: "작성 중인 공지 내용을 지우고 서버에 저장된 최신 공지를 불러와요.",
        confirmLabel: "최신 공지 불러오기",
        run: doReload,
      });
      return;
    }
    doReload();
  }

  return (
    <div className="teacher-service-stack">
      <section className="panel stack teacher-board-panel" aria-labelledby="notice-heading">
        <header className="teacher-service-panel-head">
          <div className="teacher-service-panel-title">
            <WorldPixelIcon name="bulletin" size="small" />
            <div>
              <h2 id="notice-heading" data-teacher-page-title tabIndex={-1}>
                우리 반 게시판 · 자리바꾸기
              </h2>
              <p>우리 반 전체가 볼 수 있는 학급 공지를 올리고, 자리바꾸기 진행 현황을 관리해요.</p>
            </div>
          </div>
          <div className="teacher-service-panel-badges">
            {previewMode && <span className="world-badge">미리보기 모드</span>}
            {data && (
              <span className={`world-badge ${data.postedText ? "world-badge--active" : "world-badge--muted"}`}>
                {data.postedText ? "공지 게시 중" : "미게시"}
              </span>
            )}
          </div>
        </header>

        {data ? (
          <div className="board-notice-grid">
            <div className="board-notice-editor">
              <label htmlFor="class-notice" className="board-notice-label-head">
                <span>우리 반 공지 내용</span>
                <span className="board-notice-char-count">{text.length} / 140자</span>
              </label>
              <textarea
                id="class-notice"
                maxLength={140}
                rows={4}
                value={text}
                disabled={busy}
                aria-describedby="notice-hint"
                aria-invalid={Boolean(text.trim() && !valid)}
                onChange={(event) => {
                  setEdit(event.target.value);
                  setStatus("");
                  setError("");
                }}
              />
              <p id="notice-hint" className="field-help">
                이름·연락처·링크 없이 적어 주세요. 게시하면 마니또 시즌과 관계없이 우리 반 전체가 볼 수 있어요.
              </p>

              {text.trim() && !valid && (
                <div className="world-toast world-toast--error" role="alert">
                  <span>링크(http://, www.)와 HTML 태그(&lt;, &gt;)를 빼 주세요.</span>
                </div>
              )}

              <div className="action-row">
                <WorldButton
                  variant="primary"
                  disabled={busy || !valid || text.trim() === data.postedText}
                  onClick={() => requestNoticeChange("publish")}
                >
                  공지 게시
                </WorldButton>
                <WorldButton
                  variant="secondary"
                  disabled={busy || !valid || !dirty}
                  onClick={() => requestNoticeChange("save")}
                >
                  초안 저장
                </WorldButton>
                {data.postedText && (
                  <WorldButton
                    variant="danger-outline"
                    disabled={busy}
                    onClick={() => requestNoticeChange("unpublish")}
                  >
                    공지 내리기
                  </WorldButton>
                )}
              </div>

              {busy ? (
                <div className="world-toast world-toast--notice" role="status">
                  <span>저장하는 중이에요…</span>
                </div>
              ) : status ? (
                <div className="world-toast world-toast--notice" role="status">
                  <span>{status}</span>
                </div>
              ) : dirty ? (
                <div className="world-state world-state--warning" role="status">
                  저장하지 않은 내용이 있어요. 초안 저장 또는 공지 게시를 눌러 반영해 주세요.
                </div>
              ) : null}

              {error && (
                <div className="world-toast world-toast--error" role="alert">
                  <span>{error}</span>
                  <WorldButton variant="secondary" onClick={requestReloadLatest}>
                    최신 공지 불러오기
                  </WorldButton>
                </div>
              )}
            </div>

            <aside className="board-notice-preview" aria-label="학생 화면 공지 미리보기">
              <div className="board-notice-preview__header">
                <h3 className="board-notice-preview__title">학생 화면 미리보기</h3>
                <span className={`world-badge ${data.postedText ? "world-badge--success" : "world-badge--muted"}`}>
                  {data.postedText ? "게시 중" : "비어 있음"}
                </span>
              </div>
              <div className="board-notice-preview__board">
                {data.postedText ? (
                  <p className="board-notice-preview__body">{data.postedText}</p>
                ) : (
                  <p className="board-notice-preview__empty">
                    게시한 공지가 없어요. 왼쪽에서 내용을 작성하고 &apos;공지 게시&apos;를 누르면 학생 칠판에 바로 표시돼요.
                  </p>
                )}
              </div>
              <div className="board-notice-preview__ledge" aria-hidden="true" />
            </aside>
          </div>
        ) : (
          fallback
        )}
      </section>

      <BalancePreparation classId={classId} previewMode={previewMode} onNavigate={onNavigate} />

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          detail={confirmDialog.detail}
          confirmLabel={confirmDialog.confirmLabel}
          busy={busy}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={() => {
            const run = confirmDialog.run;
            setConfirmDialog(null);
            run();
          }}
        />
      )}
    </div>
  );
}

const balanceStateMeta: Record<NonNullable<Game["state"]>, { label: string; badgeClass: string }> = {
  collecting: { label: "응답 진행 중", badgeClass: "world-badge world-badge--active" },
  matching: { label: "짝 정하는 중", badgeClass: "world-badge world-badge--active" },
  failed: { label: "짝 정하기 실패", badgeClass: "world-badge world-badge--urgent" },
  complete: { label: "짝 정하기 완료", badgeClass: "world-badge world-badge--success" },
};

function BalancePreparation({
  classId,
  previewMode,
  onNavigate,
}: {
  classId: string;
  previewMode: boolean;
  onNavigate?: (page: TeacherPage) => void;
}) {
  const { data, setData, reload, fallback } = useBoardData<Game>(
    classId,
    "getTeacherBalanceGame",
    previewMode ? () => createPreviewBalanceGame(0) : undefined,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [previewRoundIdx, setPreviewRoundIdx] = useState(0);
  const [confirmPrepare, setConfirmPrepare] = useState(false);
  const pending = useRef<string | null>(null);

  async function executePrepare() {
    if (!data?.canPrepare || !data.rosterVersion || busy) return;
    setConfirmPrepare(false);

    if (previewMode) {
      const nextIdx = previewRoundIdx + 1;
      setPreviewRoundIdx(nextIdx);
      const nextGame = createPreviewBalanceGame(nextIdx);
      setData(nextGame);
      setErrorMessage("");
      setMessage(`${nextGame.participantCount}명으로 새 자리바꾸기 활동을 열었어요.`);
      return;
    }

    setBusy(true);
    setMessage("");
    setErrorMessage("");
    pending.current ??= crypto.randomUUID();
    try {
      const input = { classId, requestId: pending.current, previousGameId: data.gameId, rosterVersion: data.rosterVersion };
      const result = await call<typeof input, { participantCount: number }>("prepareBalanceGame", input);
      pending.current = null;
      setMessage(`${result.participantCount}명으로 새 자리바꾸기 활동을 열었어요.`);
      reload();
    } catch {
      setErrorMessage("새 활동을 확인하지 못했어요. 현재 명단과 활동 상태를 다시 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  function closePreviewRound() {
    if (!previewMode || !data) return;
    setData({
      ...data,
      state: "complete",
      completedCount: data.participantCount,
      canPrepare: true,
    });
    setErrorMessage("");
    setMessage("현재 자리바꾸기 활동을 마무리했어요. 이제 새 자리바꾸기를 열 수 있어요.");
  }

  const participantTotal = data?.participantCount ?? 0;
  const completedCount = data?.completedCount ?? 0;
  const progressPct = participantTotal > 0 ? Math.min(100, Math.round((completedCount / participantTotal) * 100)) : 0;
  const isOddOrOutOfRange = Boolean(
    data && !data.canPrepare && (data.activeCount < 2 || data.activeCount > 40 || data.activeCount % 2 !== 0),
  );
  const stateBadge = data?.state ? balanceStateMeta[data.state] : { label: "준비 전", badgeClass: "world-badge world-badge--muted" };

  return (
    <section className="panel stack teacher-balance-panel" aria-labelledby="balance-heading">
      <header className="teacher-service-panel-head">
        <div className="teacher-service-panel-title">
          <WorldPixelIcon name="desk" size="small" />
          <div>
            <h2 id="balance-heading">자리바꾸기 · 밸런스 게임</h2>
            <p>학생들이 밸런스 게임 질문에 응답하면 같은 취향이나 새로운 짝으로 자리를 정해요.</p>
          </div>
        </div>
        {data && <span className={stateBadge.badgeClass}>{stateBadge.label}</span>}
      </header>

      {data ? (
        <div className="balance-status-grid">
          <div className="balance-summary-bar">
            <div className="balance-roster-stat">
              <span>현재 참여 가능 명단</span>
              <strong>{data.activeCount}명</strong>
            </div>

            <div className="balance-progress-wrap">
              <div className="balance-progress-caption">
                <span>자리바꾸기 응답 진행률</span>
                <span>
                  {participantTotal > 0 ? `${completedCount} / ${participantTotal}명 참여 · ${progressPct}%` : "진행 중인 활동 없음"}
                </span>
              </div>
              <div
                className="world-progress"
                role="progressbar"
                aria-label="자리바꾸기 참여율"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="world-progress__fill" style={{ width: `${progressPct}%` }} />
                <span className="world-progress__label">
                  {participantTotal > 0 ? `${completedCount} / ${participantTotal}명 참여 · ${progressPct}%` : "새 활동을 열어 주세요"}
                </span>
              </div>
            </div>
          </div>

          {data.question && data.choices && (
            <div className="balance-question-card">
              <div className="balance-question-head">
                <h3>진행 질문: {data.question}</h3>
                <span className="world-badge">A / B 선택</span>
              </div>
              <div className="balance-choices-grid">
                {data.choices.map((choice) => {
                  const totalVotes = data.choices!.reduce((sum, c) => sum + c.count, 0);
                  const ratio = totalVotes > 0 ? Math.round((choice.count / totalVotes) * 100) : 0;
                  return (
                    <div key={choice.id} className="balance-choice-box">
                      <div className="balance-choice-box__head">
                        <span className="world-badge world-badge--active">선택 {choice.id}</span>
                        <span className="field-help">{choice.count}명 ({ratio}%)</span>
                      </div>
                      <span className="balance-choice-box__label">{choice.label}</span>
                      <div className="world-progress world-progress--compact" aria-hidden="true">
                        <div className="world-progress__fill" style={{ width: `${ratio}%` }} />
                        <span className="world-progress__label">{choice.count}명</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {data.rosterChanged && (
            <div className="world-state world-state--warning balance-warning-box" role="alert">
              <p>명단이 바뀌었어요. 학생·입장 카드 상태를 확인하고 새 활동을 준비해 주세요.</p>
              {onNavigate && (
                <WorldButton variant="secondary" onClick={() => onNavigate("students")}>
                  학생·입장 카드에서 명단 확인 →
                </WorldButton>
              )}
            </div>
          )}

          {!data.canPrepare && (
            <div
              className={`world-state ${isOddOrOutOfRange || data.state === "failed" ? "world-state--warning" : ""} balance-warning-box`}
            >
              <p>
                {isOddOrOutOfRange
                  ? "학생·입장 카드에서 참여 가능한 인원을 2~40명 사이 짝수로 맞춰 주세요."
                  : data.state === "failed"
                    ? "학생이 저장한 응답은 남아 있어요. 활동 화면에서 짝 정하기를 다시 시도해 주세요."
                    : "현재 활동을 마치면 새 자리바꾸기 활동을 열 수 있어요."}
              </p>
              {isOddOrOutOfRange && onNavigate && (
                <WorldButton variant="secondary" onClick={() => onNavigate("students")}>
                  학생·입장 카드에서 명단 확인 →
                </WorldButton>
              )}
            </div>
          )}

          <div className="action-row">
            <WorldButton
              variant="primary"
              disabled={busy || !data.canPrepare || !data.rosterVersion}
              onClick={() => setConfirmPrepare(true)}
            >
              새 자리바꾸기 열기
            </WorldButton>
            {previewMode && data.state === "collecting" && (
              <WorldButton variant="secondary" disabled={busy} onClick={closePreviewRound}>
                현재 활동 마감하기
              </WorldButton>
            )}
            <WorldButton
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setMessage("");
                setErrorMessage("");
                pending.current = null;
                if (previewMode) {
                  setMessage(`현재 명단 ${data.activeCount}명과 활동 상태를 확인했어요.`);
                } else {
                  reload();
                }
              }}
            >
              명단과 상태 확인
            </WorldButton>
          </div>

          {busy ? (
            <div className="world-toast world-toast--notice" role="status">
              <span>새 활동을 준비하고 있어요…</span>
            </div>
          ) : message ? (
            <div className="world-toast world-toast--notice" role="status">
              <span>{message}</span>
            </div>
          ) : null}

          {errorMessage && (
            <div className="world-toast world-toast--error" role="alert">
              <span>{errorMessage}</span>
            </div>
          )}
        </div>
      ) : (
        fallback
      )}

      {confirmPrepare && data && (
        <ConfirmDialog
          title={`현재 명단 ${data.activeCount}명으로 새 자리바꾸기를 열까요?`}
          detail="이전 응답과 결과는 보존되고 새 활동에는 복사되지 않아요. 학생들은 새 질문에 다시 참여하게 돼요."
          confirmLabel="새 자리바꾸기 열기"
          busy={busy}
          onCancel={() => setConfirmPrepare(false)}
          onConfirm={() => void executePrepare()}
        />
      )}
    </section>
  );
}
