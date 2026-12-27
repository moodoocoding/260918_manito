import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./DesignSystem";
import { call } from "./firebase";
import { schooldocToday } from "./schooldocMissionsApi";
import { teacherTasksLinked } from "./teacherNavigation";
import { WorldButton, WorldPixelIcon } from "./WorldPage";
import "./teacher-services.css";

type Task = {
  id: string;
  title: string;
  description: string;
  dueDate: string;
  version: number;
  status?: "open" | "closed";
  completedCount?: number;
  totalCount?: number;
};

type Props = {
  classId: string;
  onDirtyChange?: (dirty: boolean) => void;
  previewMode?: boolean;
};

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return date.toISOString().slice(0, 10);
}

function buildPreviewTasks(today: string): Task[] {
  return [
    {
      id: "preview-task-1",
      title: "국어 교과서 42쪽 읽기 숙제",
      description: "교과서 42~43쪽을 소리 내어 두 번 읽고, 모르는 낱말에 연필로 밑줄을 그어 오세요.",
      dueDate: today,
      version: 1,
      status: "open",
      completedCount: 4,
      totalCount: 6,
    },
    {
      id: "preview-task-2",
      title: "과학 관찰 일지 그림 그리기",
      description: "강낭콩 싹이 자란 모습을 관찰 일지에 색연필로 정성껏 그려 오세요.",
      dueDate: shiftIsoDate(today, 2),
      version: 1,
      status: "open",
      completedCount: 2,
      totalCount: 6,
    },
    {
      id: "preview-task-3",
      title: "지난주 수학 익힘책 채점하기",
      description: "수학 익힘책 28~29쪽을 스스로 채점하고 헷갈리는 문제는 별표를 표시해 두세요.",
      dueDate: shiftIsoDate(today, -1),
      version: 1,
      status: "open",
      completedCount: 5,
      totalCount: 6,
    },
  ];
}

const newTask = (today = schooldocToday()): Task => ({
  id: crypto.randomUUID(),
  title: "",
  description: "",
  dueDate: today,
  version: 0,
});

const loadTasks = (classId: string, task?: Task, boardVersion?: number) =>
  call<object, { tasks: Task[]; boardVersion?: number; savedId?: string }>(
    teacherTasksLinked ? "teacherLinkedTasks" : "teacherDemoTasks",
    task
      ? {
        classId,
        task: {
          id: task.id,
          title: task.title,
          description: task.description,
          dueDate: task.dueDate,
          version: task.version,
        },
        ...(teacherTasksLinked ? { boardVersion } : {}),
      }
      : { classId },
  );

export function TeacherTasks({ classId, onDirtyChange, previewMode = false }: Props) {
  const today = schooldocToday();
  const [tasks, setTasks] = useState<Task[] | undefined>(() => (previewMode ? buildPreviewTasks(today) : undefined));
  const [draft, setDraft] = useState<Task>(() => {
    if (previewMode) {
      const initial = buildPreviewTasks(today);
      return initial[0] ?? newTask(today);
    }
    return newTask(today);
  });
  const [busy, setBusy] = useState(!previewMode);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    detail: string;
    confirmLabel: string;
    run: () => void;
  } | null>(null);

  const revision = useRef<number | undefined>(undefined);
  const saving = useRef(false);
  const generation = useRef(0);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (previewMode) {
      const seeded = buildPreviewTasks(schooldocToday());
      setTasks(seeded);
      setDraft(seeded[0] ?? newTask());
      setBusy(false);
      setError("");
      setNotice("");
      return;
    }
    const current = ++generation.current;
    setBusy(true);
    setTasks(undefined);
    setError("");
    setNotice("");
    void loadTasks(classId)
      .then(({ tasks: loadedTasks, boardVersion }) => {
        if (generation.current !== current) return;
        revision.current = boardVersion;
        setTasks(loadedTasks);
        setDraft(loadedTasks[0] ?? newTask());
      })
      .catch(() => {
        if (generation.current === current) {
          setError(
            teacherTasksLinked
              ? "Schooldoc 연결과 교사 로그인 상태를 확인해 주세요."
              : "가상 학급의 과제와 교사 권한을 확인해 주세요.",
          );
        }
      })
      .finally(() => {
        if (generation.current === current) setBusy(false);
      });
    return () => {
      generation.current++;
    };
  }, [classId, refresh, previewMode]);

  const original = tasks?.find((task) => task.id === draft.id);
  const dirty =
    draft.title !== (original?.title ?? "") ||
    draft.description !== (original?.description ?? "") ||
    draft.dueDate !== (original?.dueDate ?? today);

  useEffect(() => {
    onDirtyChange?.(dirty || saving.current);
  }, [onDirtyChange, dirty, busy]);

  function applySelection(id: string) {
    const target = id ? tasks?.find((task) => task.id === id) : undefined;
    setDraft(target ? { ...target } : newTask());
    setNotice("");
    setError("");
    if (!target) {
      window.requestAnimationFrame(() => titleInputRef.current?.focus());
    }
  }

  function requestSelect(id: string) {
    if (busy) return;
    if (id && draft.version > 0 && draft.id === id) return;
    if (!id && draft.version === 0 && !dirty) {
      titleInputRef.current?.focus();
      return;
    }
    if (dirty) {
      setConfirmDialog({
        title: "저장하지 않은 내용을 지울까요?",
        detail: "작성 중인 할 일 내용이 아직 저장되지 않았어요. 다른 할 일로 이동하면 입력한 내용이 지워져요.",
        confirmLabel: "지우고 이동",
        run: () => applySelection(id),
      });
      return;
    }
    applySelection(id);
  }

  function resetDraft() {
    if (original) {
      setDraft({ ...original });
    } else {
      setDraft(newTask());
    }
    setError("");
    setNotice("");
  }

  function requestDelete(task: Task) {
    if (!previewMode || busy) return;
    setConfirmDialog({
      title: `"${task.title}" 할 일을 삭제할까요?`,
      detail: "삭제하면 학생 화면의 오늘 할 일 목록에서도 바로 사라져요.",
      confirmLabel: "할 일 삭제",
      run: () => {
        setTasks((prev) => {
          const next = (prev ?? []).filter((item) => item.id !== task.id);
          setDraft(next[0] ?? newTask());
          return next;
        });
        setError("");
        setNotice(`"${task.title}" 할 일을 삭제했어요.`);
      },
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || saving.current || !draft.title.trim()) return;

    if (previewMode) {
      const cleanedTitle = draft.title.trim();
      const cleanedDescription = draft.description.trim();
      const isEdit = draft.version > 0;
      const savedTask: Task = {
        ...draft,
        title: cleanedTitle,
        description: cleanedDescription,
        version: draft.version + 1,
        status: draft.status ?? "open",
        completedCount: draft.completedCount ?? 0,
        totalCount: draft.totalCount ?? 6,
      };
      setTasks((prev) => {
        const list = prev ?? [];
        if (isEdit) return list.map((item) => (item.id === savedTask.id ? savedTask : item));
        return [savedTask, ...list];
      });
      setDraft(savedTask);
      setError("");
      setNotice(isEdit ? "할 일 내용을 수정해 저장했어요." : "새 할 일을 우리 반에 등록했어요.");
      return;
    }

    const current = generation.current;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await loadTasks(classId, draft, revision.current);
      if (generation.current !== current) return;
      const saved = result.tasks.find((task) => task.id === (result.savedId ?? draft.id));
      if (!saved) throw new Error();
      revision.current = result.boardVersion;
      setTasks(result.tasks);
      setDraft(saved);
      setNotice(
        teacherTasksLinked
          ? "Schooldoc에 저장했어요."
          : draft.version
            ? "가상 학급 과제를 수정했어요."
            : "가상 학급 과제를 등록했어요.",
      );
    } catch {
      if (generation.current === current) {
        setError("저장 결과를 확인하지 못했어요. 목록을 다시 불러와 확인해 주세요.");
      }
    } finally {
      saving.current = false;
      if (generation.current === current) setBusy(false);
    }
  }

  function requestReload() {
    if (busy) return;
    if (tasks && dirty) {
      setConfirmDialog({
        title: "작성 중인 내용을 지우고 다시 불러올까요?",
        detail: "저장하지 않은 입력 내용은 사라지고 저장된 할 일 목록을 새로 불러와요.",
        confirmLabel: "다시 불러오기",
        run: () => setRefresh((v) => v + 1),
      });
      return;
    }
    setRefresh((v) => v + 1);
  }

  function getDueBadge(task: Task) {
    if (task.status === "closed") return { label: `종료 · ${task.dueDate}`, className: "world-badge world-badge--muted" };
    if (task.dueDate < today) return { label: `마감 지남 · ${task.dueDate}`, className: "world-badge world-badge--urgent" };
    if (task.dueDate === today) return { label: `오늘 마감 · ${task.dueDate}`, className: "world-badge world-badge--active" };
    return { label: `마감 ${task.dueDate}`, className: "world-badge world-badge--active" };
  }

  const isEditingExisting = draft.version > 0;
  const isEditingPastDue = isEditingExisting && draft.dueDate < today;

  return (
    <section className="panel teacher-tasks-panel" aria-labelledby="teacher-demo-tasks">
      <header className="teacher-service-panel-head">
        <div className="teacher-service-panel-title">
          <WorldPixelIcon name="clipboard" size="small" />
          <div>
            <div className="teacher-tasks-badge-row">
              <span className={`world-badge ${previewMode || teacherTasksLinked ? "world-badge--active" : ""}`}>
                {previewMode ? "미리보기 모드" : teacherTasksLinked ? "Schooldoc 연결" : "가상 학급 전용"}
              </span>
            </div>
            <h2 id="teacher-demo-tasks" data-teacher-page-title tabIndex={-1}>
              오늘 할 일
            </h2>
            <p>
              {previewMode
                ? "가상 학급 할 일을 클릭해 수정하거나 새 할 일을 등록·삭제해 볼 수 있어요."
                : teacherTasksLinked
                  ? "새 과제는 학급 전체에 게시돼요. 진행 중인 과제는 기존 대상과 확인 방식을 유지해요."
                  : "이 학급의 학생 화면에만 게시돼요. Schooldoc에는 저장되지 않아요."}
            </p>
          </div>
        </div>

        <WorldButton
          variant="primary"
          className="teacher-tasks-create-cta"
          disabled={busy}
          onClick={() => requestSelect("")}
        >
          + 새 할 일 만들기
        </WorldButton>
      </header>

      {!tasks && busy && <p className="world-state" role="status">과제를 불러오고 있어요…</p>}

      {notice && (
        <div className="world-toast world-toast--notice" role="status">
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="world-toast world-toast--error" role="alert">
          <span>{error}</span>
          <WorldButton variant="secondary" disabled={busy} onClick={requestReload}>
            다시 불러오기
          </WorldButton>
        </div>
      )}

      {tasks && (
        <div className="teacher-tasks-workspace">
          {/* Left: Clickable Quest Task Cards */}
          <div className="teacher-tasks-list-pane" aria-label="등록된 할 일 목록">
            <div className="teacher-tasks-list-head">
              <h3>등록된 할 일</h3>
              <span className="world-badge">{tasks.length}개</span>
            </div>

            {tasks.length === 0 ? (
              <div className="teacher-tasks-empty">
                <strong>등록된 할 일이 없어요.</strong>
                <p>오른쪽 작성 칸에서 첫 번째 오늘 할 일을 등록해 보세요.</p>
              </div>
            ) : (
              <ul className="teacher-tasks-list">
                {tasks.map((task) => {
                  const isSelected = isEditingExisting && draft.id === task.id;
                  const dueBadge = getDueBadge(task);
                  const hasCounts = typeof task.completedCount === "number" && typeof task.totalCount === "number" && task.totalCount > 0;
                  const pct = hasCounts ? Math.min(100, Math.round((task.completedCount! / task.totalCount!) * 100)) : 0;

                  return (
                    <li key={task.id}>
                      <button
                        type="button"
                        className="task-quest-card"
                        aria-pressed={isSelected}
                        disabled={busy}
                        onClick={() => requestSelect(task.id)}
                      >
                        <div className="task-quest-card__top">
                          <WorldPixelIcon name="clipboard" size="xs" />
                          <strong className="task-quest-card__title">{task.title}</strong>
                        </div>
                        <div className="task-quest-card__meta">
                          <span className={dueBadge.className}>{dueBadge.label}</span>
                          {isSelected && <span className="task-quest-card__selected-hint">편집 중</span>}
                        </div>
                        {hasCounts && (
                          <div
                            className="world-progress world-progress--compact"
                            role="progressbar"
                            aria-label={`${task.title} 완료율`}
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div className="world-progress__fill" style={{ width: `${pct}%` }} />
                            <span className="world-progress__label">
                              {task.completedCount} / {task.totalCount}명 완료 · {pct}%
                            </span>
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Right: Create / Edit Task Editor */}
          <div className="teacher-tasks-editor-pane">
            <div className="teacher-tasks-editor-head">
              <h3>{isEditingExisting ? "할 일 수정" : "새 할 일 등록"}</h3>
              <span className={`world-badge ${isEditingExisting ? "world-badge--active" : ""}`}>
                {isEditingExisting ? "기존 과제 편집" : "신규 작성"}
              </span>
            </div>

            <form className="teacher-tasks-form" onSubmit={(event) => void save(event)} aria-busy={busy}>
              <label htmlFor="teacher-task-title">
                할 일 제목
                <input
                  ref={titleInputRef}
                  id="teacher-task-title"
                  required
                  maxLength={100}
                  disabled={busy}
                  placeholder="예: 국어 교과서 42쪽 소리 내어 읽기"
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </label>

              <label htmlFor="teacher-task-description">
                설명 (선택)
                <textarea
                  id="teacher-task-description"
                  rows={4}
                  maxLength={1000}
                  disabled={busy}
                  placeholder="학생들이 스스로 확인하기 쉽게 준비물이나 방법을 적어 주세요."
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                />
              </label>

              <label htmlFor="teacher-task-due">
                마감일
                <input
                  id="teacher-task-due"
                  type="date"
                  required
                  min={isEditingExisting ? undefined : today}
                  disabled={busy}
                  value={draft.dueDate}
                  onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })}
                />
              </label>

              {isEditingPastDue && (
                <div className="world-state world-state--warning" role="status">
                  마감일이 지난 할 일이에요. 제목·설명을 수정하거나 마감일을 연장해 그대로 저장할 수 있어요.
                </div>
              )}

              <div className="teacher-tasks-form-actions">
                <div className="teacher-tasks-form-actions-left">
                  <WorldButton type="submit" variant="primary" disabled={busy || !draft.title.trim()}>
                    {busy ? "저장하는 중…" : isEditingExisting ? "수정 저장" : "할 일 등록"}
                  </WorldButton>
                  {dirty && (
                    <WorldButton variant="secondary" disabled={busy} onClick={resetDraft}>
                      입력 되돌리기
                    </WorldButton>
                  )}
                </div>

                {previewMode && isEditingExisting && (
                  <WorldButton
                    variant="danger-outline"
                    disabled={busy}
                    onClick={() => requestDelete(draft)}
                  >
                    할 일 삭제
                  </WorldButton>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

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
    </section>
  );
}
