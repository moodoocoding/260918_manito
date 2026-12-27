import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./DesignSystem";
import { call } from "./firebase";
import type { TeacherMailDetail, TeacherMailKind, TeacherMailPage, TeacherMailStatus, TeacherMailSummary } from "./teacherMailTypes";
import { WorldButton, WorldPixelIcon } from "./WorldPage";
import "./teacher-mailbox.css";

type MailListInput = { classId: string; kind: TeacherMailKind; status: TeacherMailStatus; cursor?: string };
type MailDetailInput = { classId: string; mailId: string };
type MailResolveInput = MailDetailInput & { resolution: string; requestId: string };
export type TeacherMailboxApi = {
  list: (input: MailListInput) => Promise<TeacherMailPage<TeacherMailSummary>>;
  detail: (input: MailDetailInput) => Promise<TeacherMailDetail>;
  resolve: (input: MailResolveInput) => Promise<{ mailId: string; status: "resolved" }>;
};

type StatusFilter = "all" | "new" | "checked" | "resolved";
type BucketData = { items: TeacherMailSummary[]; nextCursor: string | null };
type LocalResolution = { resolution: string; resolvedAt: string };

const PRIVACY_TTL_SECONDS = 5 * 60;
const EXTEND_SECONDS = 5 * 60;
const MAX_TTL_SECONDS = 15 * 60;
const WARNING_THRESHOLD_SECONDS = 60;

const defaultApi: TeacherMailboxApi = {
  list: (input) => call("listTeacherMail", input),
  detail: (input) => call("getTeacherMail", input),
  resolve: (input) => call("resolveTeacherMail", input),
};

const kindLabels: Record<TeacherMailKind, string> = { report: "신고", letter: "고민·편지" };
const rowKindLabels: Record<TeacherMailKind, string> = { report: "신고", letter: "편지" };

const dateLabel = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "접수 시각 확인 중" : new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date);
};

const formatCountdown = (seconds: number) => {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
};

const formatCountBadge = (count: number, hasMore: boolean) => (hasMore ? `${count}+` : `${count}`);

export function TeacherMailbox({ classId, api = defaultApi, reportsOnly = false }: {
  classId: string;
  api?: TeacherMailboxApi;
  reportsOnly?: boolean;
}) {
  const [kind, setKind] = useState<TeacherMailKind>("report");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [buckets, setBuckets] = useState<Record<string, BucketData>>({});
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [locallyResolved, setLocallyResolved] = useState<Record<string, LocalResolution>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<TeacherMailDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [bodyHidden, setBodyHidden] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(PRIVACY_TTL_SECONDS);
  const [resolution, setResolution] = useState("");
  const [processError, setProcessError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [pendingAction, setPendingAction] = useState<{ title: string; detail: string; confirmLabel: string; run: () => void } | null>(null);

  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const savingLock = useRef(false);
  const pendingResolution = useRef<{ key: string; requestId: string } | null>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const detailPaneRef = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const resolutionField = useRef<HTMLTextAreaElement>(null);
  const resolutionRef = useRef(resolution);
  resolutionRef.current = resolution;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const activeKind: TeacherMailKind = reportsOnly ? "report" : kind;
  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds]);

  const clearDetail = useCallback(() => {
    detailRequest.current++;
    setSelected(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError("");
    setBodyHidden(false);
    setRemainingSeconds(PRIVACY_TTL_SECONDS);
    setResolution("");
    setProcessError("");
    setSaving(false);
    pendingResolution.current = null;
    savingLock.current = false;
  }, []);

  const hideBodyOrClear = useCallback((expiredMessage?: string) => {
    if (!selectedRef.current) return;
    if (resolutionRef.current.trim().length > 0) {
      // Preserve the teacher's unsaved resolution draft while hiding the sensitive student body.
      detailRequest.current++;
      setBodyHidden(true);
      setRemainingSeconds(0);
      setDetailLoading(false);
      setDetailError("");
      setDetail((prev) => prev ? { ...prev, letter: undefined, report: undefined } : prev);
      return;
    }
    clearDetail();
    if (expiredMessage) setNotice(expiredMessage);
  }, [clearDetail]);

  const loadAll = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    setListError("");
    const queries: Array<[TeacherMailKind, TeacherMailStatus]> = reportsOnly
      ? [["report", "received"], ["report", "resolved"]]
      : [
        ["report", "received"],
        ["report", "resolved"],
        ["letter", "received"],
        ["letter", "resolved"],
      ];
    try {
      const results = await Promise.all(
        queries.map(async ([qKind, qStatus]) => {
          const res = await api.list({ classId, kind: qKind, status: qStatus });
          return [`${qKind}:${qStatus}`, { items: res.items, nextCursor: res.nextCursor }] as const;
        }),
      );
      if (request !== listRequest.current) return;
      const nextBuckets: Record<string, BucketData> = {};
      for (const [key, value] of results) nextBuckets[key] = value;
      setBuckets(nextBuckets);
    } catch {
      if (request === listRequest.current) {
        setListError("목록을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      }
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [api, classId, reportsOnly]);

  useEffect(() => {
    clearDetail();
    setNotice("");
    setListError("");
    setBuckets({});
    setCheckedIds([]);
    setLocallyResolved({});
    void loadAll();
    return () => {
      listRequest.current++;
      detailRequest.current++;
    };
  }, [loadAll, clearDetail]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hideBodyOrClear();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [hideBodyOrClear]);

  useEffect(() => {
    if (!selected || bodyHidden) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          hideBodyOrClear("5분이 지나 개인정보 보호를 위해 학생 원문을 가렸어요.");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [selected, bodyHidden, hideBodyOrClear]);

  const getMergedKindItems = useCallback((targetKind: TeacherMailKind) => {
    const rawReceived = buckets[`${targetKind}:received`]?.items ?? [];
    const rawResolved = buckets[`${targetKind}:resolved`]?.items ?? [];
    const receivedItems: TeacherMailSummary[] = [];
    const resolvedMap = new Map<string, TeacherMailSummary>();

    for (const item of rawResolved) {
      resolvedMap.set(item.mailId, item);
    }
    for (const item of rawReceived) {
      const localRes = locallyResolved[item.mailId];
      if (localRes) {
        if (!resolvedMap.has(item.mailId)) {
          resolvedMap.set(item.mailId, { ...item, status: "resolved", resolvedAt: localRes.resolvedAt });
        }
      } else {
        receivedItems.push(item);
      }
    }

    const resolvedItems = [...resolvedMap.values()];
    const hasMoreReceived = Boolean(buckets[`${targetKind}:received`]?.nextCursor);
    const hasMoreResolved = Boolean(buckets[`${targetKind}:resolved`]?.nextCursor);
    return { receivedItems, resolvedItems, hasMoreReceived, hasMoreResolved };
  }, [buckets, locallyResolved]);

  const reportData = useMemo(() => getMergedKindItems("report"), [getMergedKindItems]);
  const letterData = useMemo(() => getMergedKindItems("letter"), [getMergedKindItems]);
  const currentKindData = activeKind === "report" ? reportData : letterData;

  const statusCounts = useMemo(() => {
    const received = currentKindData.receivedItems;
    const resolved = currentKindData.resolvedItems;
    const newCount = received.filter((item) => !checkedSet.has(item.mailId)).length;
    const checkedCount = received.filter((item) => checkedSet.has(item.mailId)).length;
    return {
      all: received.length + resolved.length,
      new: newCount,
      checked: checkedCount,
      resolved: resolved.length,
      hasMoreAll: currentKindData.hasMoreReceived || currentKindData.hasMoreResolved,
      hasMoreReceived: currentKindData.hasMoreReceived,
      hasMoreResolved: currentKindData.hasMoreResolved,
    };
  }, [currentKindData, checkedSet]);

  const visibleItems = useMemo(() => {
    const sortByDateDesc = (a: TeacherMailSummary, b: TeacherMailSummary) =>
      b.createdAt.localeCompare(a.createdAt);

    if (statusFilter === "resolved") {
      return [...currentKindData.resolvedItems].sort(sortByDateDesc);
    }
    if (statusFilter === "new") {
      return currentKindData.receivedItems
        .filter((item) => !checkedSet.has(item.mailId) || item.mailId === selected)
        .sort(sortByDateDesc);
    }
    if (statusFilter === "checked") {
      return currentKindData.receivedItems
        .filter((item) => checkedSet.has(item.mailId))
        .sort(sortByDateDesc);
    }
    // "all": show open (received) first, then resolved, newest first within each group
    return [
      ...[...currentKindData.receivedItems].sort(sortByDateDesc),
      ...[...currentKindData.resolvedItems].sort(sortByDateDesc),
    ];
  }, [currentKindData, statusFilter, checkedSet, selected]);

  const selectedSummary = useMemo(() => {
    if (!selected) return null;
    return [...currentKindData.receivedItems, ...currentKindData.resolvedItems].find((item) => item.mailId === selected) ?? null;
  }, [selected, currentKindData]);

  const activeMoreCursor = statusFilter === "resolved"
    ? buckets[`${activeKind}:resolved`]?.nextCursor ?? null
    : buckets[`${activeKind}:received`]?.nextCursor ?? null;

  async function loadMore() {
    if (!activeMoreCursor || loadingMore || saving) return;
    const targetStatus: TeacherMailStatus = statusFilter === "resolved" ? "resolved" : "received";
    const key = `${activeKind}:${targetStatus}`;
    setLoadingMore(true);
    setListError("");
    try {
      const res = await api.list({ classId, kind: activeKind, status: targetStatus, cursor: activeMoreCursor });
      setBuckets((prev) => {
        const existing = prev[key]?.items ?? [];
        const merged = new Map(existing.map((item) => [item.mailId, item]));
        res.items.forEach((item) => merged.set(item.mailId, item));
        return { ...prev, [key]: { items: [...merged.values()], nextCursor: res.nextCursor } };
      });
    } catch {
      setListError("이전 목록을 더 불러오지 못했어요. 다시 시도해 주세요.");
    } finally {
      setLoadingMore(false);
    }
  }

  function guardDraft(action: () => void, title: string, detailText: string, confirmLabel: string) {
    if (resolution.trim().length > 0 && selected && detail?.status !== "resolved") {
      setPendingAction({ title, detail: detailText, confirmLabel, run: action });
      return;
    }
    action();
  }

  function closeDetail(returnFocusToRow = true) {
    const returnTo = selected;
    guardDraft(
      () => {
        clearDetail();
        if (returnFocusToRow && returnTo) {
          window.requestAnimationFrame(() => rowButtons.current.get(returnTo)?.focus());
        }
      },
      "작성 중인 처리 메모를 지울까요?",
      "아직 저장하지 않은 처리 기록이 있어요. 원문을 닫으면 작성 중인 메모가 지워져요.",
      "메모 지우고 닫기",
    );
  }

  const fetchMailDetail = useCallback(async (mailId: string, preserveDraft: boolean) => {
    const request = ++detailRequest.current;
    setDetailLoading(true);
    setDetailError("");
    setBodyHidden(false);
    setRemainingSeconds(PRIVACY_TTL_SECONDS);
    if (!preserveDraft) {
      setResolution("");
      setProcessError("");
      pendingResolution.current = null;
    }
    try {
      const result = await api.detail({ classId, mailId });
      if (request !== detailRequest.current) return;
      const localRes = locallyResolved[mailId];
      const mergedDetail: TeacherMailDetail = localRes
        ? { ...result, status: "resolved", resolution: localRes.resolution, resolvedAt: localRes.resolvedAt }
        : result;
      setDetail(mergedDetail);
      if (mergedDetail.status === "received") {
        setCheckedIds((prev) => (prev.includes(mailId) ? prev : [...prev, mailId]));
      }
    } catch {
      if (request === detailRequest.current) {
        setDetailError("내용을 불러오지 못했어요. 원문을 닫고 다시 열어 주세요.");
      }
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }, [api, classId, locallyResolved]);

  function openMail(mailId: string) {
    if (savingLock.current) return;
    if (selected === mailId && !bodyHidden) {
      if (window.innerWidth < 960) {
        detailPaneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      detailHeading.current?.focus();
      return;
    }
    const doOpen = () => {
      setNotice("");
      setSelected(mailId);
      setDetail(null);
      void fetchMailDetail(mailId, false);
      window.requestAnimationFrame(() => {
        if (window.innerWidth < 960) {
          detailPaneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        detailHeading.current?.focus();
      });
    };
    if (selected && selected !== mailId) {
      guardDraft(
        doOpen,
        "다른 편지·신고를 열까요?",
        "작성 중인 처리 메모가 저장되지 않았어요. 다른 항목을 열면 작성 중인 메모가 지워져요.",
        "메모 지우고 이동",
      );
      return;
    }
    doOpen();
  }

  function reopenBody() {
    if (!selected || savingLock.current) return;
    void fetchMailDetail(selected, true);
  }

  function extendTimer() {
    if (!selected || saving) return;
    if (bodyHidden) {
      reopenBody();
      return;
    }
    setRemainingSeconds((prev) => Math.min(MAX_TTL_SECONDS, prev + EXTEND_SECONDS));
  }

  function switchKind(nextKind: TeacherMailKind) {
    if (nextKind === activeKind || saving) return;
    guardDraft(
      () => {
        clearDetail();
        setKind(nextKind);
        setStatusFilter("all");
      },
      "탭을 이동할까요?",
      "작성 중인 처리 메모가 저장되지 않았어요. 다른 탭으로 이동하면 메모가 지워져요.",
      "메모 지우고 이동",
    );
  }

  function switchStatusFilter(nextFilter: StatusFilter) {
    if (nextFilter === statusFilter || saving) return;
    setStatusFilter(nextFilter);
  }

  function handleRefresh() {
    if (loading || saving) return;
    guardDraft(
      () => {
        clearDetail();
        setNotice("");
        void loadAll();
      },
      "목록을 새로고침할까요?",
      "작성 중인 처리 메모가 저장되지 않았어요. 새로고침하면 메모가 지워져요.",
      "새로고침",
    );
  }

  async function resolveMail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetMailId = detail?.mailId ?? selected;
    if (!targetMailId || savingLock.current) return;
    const text = resolution.trim();
    if (!text) {
      setProcessError("확인한 내용과 조치한 내용을 적어 주세요.");
      resolutionField.current?.focus();
      return;
    }
    const key = `${targetMailId}:${text}`;
    if (pendingResolution.current?.key !== key) {
      pendingResolution.current = { key, requestId: crypto.randomUUID() };
    }
    savingLock.current = true;
    setSaving(true);
    setProcessError("");
    setNotice("");
    const request = detailRequest.current;
    try {
      await api.resolve({
        classId,
        mailId: targetMailId,
        resolution: text,
        requestId: pendingResolution.current.requestId,
      });
      if (request !== detailRequest.current) return;
      const resolvedAt = new Date().toISOString();
      setLocallyResolved((prev) => ({ ...prev, [targetMailId]: { resolution: text, resolvedAt } }));
      clearDetail();
      setNotice("처리 기록을 저장하고 처리 완료로 표시했어요.");
      void loadAll();
    } catch {
      if (request === detailRequest.current) {
        setProcessError("처리 기록을 저장하지 못했어요. 입력한 내용은 그대로 있으니 다시 시도해 주세요.");
      }
    } finally {
      if (request === detailRequest.current) {
        savingLock.current = false;
        setSaving(false);
      }
    }
  }

  const getRowBadge = (item: TeacherMailSummary) => {
    if (item.status === "resolved") return { label: "처리 완료", className: "world-badge world-badge--success" };
    if (checkedSet.has(item.mailId)) return { label: "확인 중", className: "world-badge" };
    return {
      label: "새 글",
      className: item.kind === "report" ? "world-badge world-badge--urgent" : "world-badge world-badge--active",
    };
  };

  const isExpiringSoon = Boolean(selected && !bodyHidden && remainingSeconds > 0 && remainingSeconds <= WARNING_THRESHOLD_SECONDS);
  const effectiveStatus: TeacherMailStatus = detail?.status ?? selectedSummary?.status ?? "received";
  const openReportCount = reportData.receivedItems.length;
  const openLetterCount = letterData.receivedItems.length;

  return (
    <section className="panel teacher-mailbox" aria-labelledby="teacher-mailbox-title">
      <header className="teacher-mailbox-heading">
        <div className="teacher-mailbox-title-group">
          <WorldPixelIcon name="envelope" size="small" />
          <div>
            <h2 id="teacher-mailbox-title" data-teacher-page-title tabIndex={-1}>
              {reportsOnly ? "접수된 신고" : "비밀 우체통"}
            </h2>
            <p>학생이 선생님께 비공개로 전한 신고와 고민·편지예요. 긴급 신고부터 확인해 주세요.</p>
          </div>
        </div>
        <button type="button" className="small outline" disabled={loading || saving} onClick={handleRefresh}>
          {loading ? "불러오는 중…" : "목록 새로고침"}
        </button>
      </header>

      <p className="teacher-mailbox-privacy">
        담당 선생님만 확인할 수 있어요. 원문을 열 때마다 열람 기록이 남고, 다른 탭으로 이동하거나 5분이 지나면 개인정보 보호를 위해 학생 원문을 가려요. 작성 중인 처리 메모는 안전하게 유지돼요.
      </p>

      <div className="teacher-mailbox-filter-panel">
        {!reportsOnly && (
          <div className="segmented-track teacher-mailbox-kinds" role="group" aria-label="받은 내용 종류">
            <button
              type="button"
              className={activeKind === "report" ? "tab-active" : "tab-btn"}
              aria-pressed={activeKind === "report"}
              disabled={saving}
              onClick={() => switchKind("report")}
            >
              <span>신고</span>
              <span className={`world-badge ${openReportCount > 0 ? "world-badge--urgent" : "world-badge--muted"}`}>
                {formatCountBadge(openReportCount, reportData.hasMoreReceived)}
              </span>
            </button>
            <button
              type="button"
              className={activeKind === "letter" ? "tab-active" : "tab-btn"}
              aria-pressed={activeKind === "letter"}
              disabled={saving}
              onClick={() => switchKind("letter")}
            >
              <span>고민·편지</span>
              <span className={`world-badge ${openLetterCount > 0 ? "world-badge--active" : "world-badge--muted"}`}>
                {formatCountBadge(openLetterCount, letterData.hasMoreReceived)}
              </span>
            </button>
          </div>
        )}

        <div className="segmented-track teacher-mailbox-status-filters" role="group" aria-label="처리 상태 필터">
          {(
            [
              { id: "all", label: "전체", count: statusCounts.all, more: statusCounts.hasMoreAll },
              { id: "new", label: "새 글", count: statusCounts.new, more: statusCounts.hasMoreReceived },
              { id: "checked", label: "확인", count: statusCounts.checked, more: false },
              { id: "resolved", label: "처리 완료", count: statusCounts.resolved, more: statusCounts.hasMoreResolved },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={statusFilter === tab.id ? "tab-active" : "tab-btn"}
              aria-pressed={statusFilter === tab.id}
              disabled={saving}
              onClick={() => switchStatusFilter(tab.id)}
            >
              <span>{tab.label}</span>
              <span
                className={`world-badge ${
                  tab.id === "new" && tab.count > 0 && activeKind === "report"
                    ? "world-badge--urgent"
                    : tab.count > 0
                      ? "world-badge--active"
                      : "world-badge--muted"
                }`}
              >
                {formatCountBadge(tab.count, tab.more)}
              </span>
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="world-toast world-toast--notice" role="status">
          <span>{notice}</span>
        </div>
      )}

      {listError && (
        <div className="world-toast world-toast--error" role="alert">
          <span>{listError}</span>
          <button type="button" className="small outline" disabled={loading} onClick={() => void loadAll()}>
            다시 시도
          </button>
        </div>
      )}

      <div className="teacher-mailbox-workspace">
        {/* Left Pane: Scrollable List */}
        <div className="teacher-mailbox-list-pane" aria-label="편지·신고 목록">
          <div className="teacher-mailbox-list-head">
            <h3>{kindLabels[activeKind]} 목록</h3>
            <span className="field-help">최근 접수 순 · {visibleItems.length}건</span>
          </div>

          {loading && visibleItems.length === 0 && (
            <p className="teacher-mailbox-empty" role="status">목록을 불러오는 중이에요…</p>
          )}

          {!loading && !listError && visibleItems.length === 0 && (
            <div className="teacher-mailbox-empty">
              <strong>표시할 {kindLabels[activeKind]}가 없어요.</strong>
              <p>
                {statusFilter === "checked"
                  ? "아직 열람한 미처리 항목이 없어요."
                  : statusFilter === "resolved"
                    ? "처리 완료한 항목이 이곳에 보관돼요."
                    : activeKind === "report"
                      ? "학생이 신고한 내용은 이곳에 가장 먼저 표시돼요."
                      : "학생이 보낸 고민과 편지가 이곳에 모여요."}
              </p>
            </div>
          )}

          {visibleItems.length > 0 && (
            <ul className="teacher-mailbox-list">
              {visibleItems.map((item) => {
                const isSelected = selected === item.mailId;
                const badge = getRowBadge(item);
                return (
                  <li key={item.mailId}>
                    <button
                      type="button"
                      className={`teacher-mailbox-row${isSelected ? " is-selected" : ""}`}
                      ref={(element) => {
                        if (element) rowButtons.current.set(item.mailId, element);
                        else rowButtons.current.delete(item.mailId);
                      }}
                      aria-pressed={isSelected}
                      aria-controls={isSelected ? "teacher-mailbox-detail" : undefined}
                      disabled={saving}
                      onClick={() => openMail(item.mailId)}
                    >
                      <span className={`teacher-mailbox-kind is-${item.kind}`}>{rowKindLabels[item.kind]}</span>
                      <span className="teacher-mailbox-sender">
                        <strong>{item.studentName}</strong>
                        <time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time>
                      </span>
                      <span className="teacher-mailbox-row-end">
                        <span className={badge.className}>{badge.label}</span>
                        <span>{isSelected ? "열람 중" : "열기 →"}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {activeMoreCursor && (
            <div className="teacher-mailbox-pagination">
              <button type="button" className="small outline" disabled={loadingMore || saving} onClick={() => void loadMore()}>
                {loadingMore ? "불러오는 중…" : "이전 내용 더 보기"}
              </button>
            </div>
          )}
        </div>

        {/* Right Pane: Detail / Reading / Resolution */}
        <div className="teacher-mailbox-detail-pane" ref={detailPaneRef}>
          {!selected ? (
            <div className="teacher-mailbox-detail-empty">
              <WorldPixelIcon name="envelope" size="medium" />
              <h3>편지·신고 확인 공간</h3>
              <p>왼쪽 목록에서 편지나 신고를 선택하면 내용이 이곳에 열려요.</p>
            </div>
          ) : (
            <section
              id="teacher-mailbox-detail"
              className="teacher-mailbox-detail"
              aria-labelledby="teacher-mailbox-detail-heading"
              aria-busy={detailLoading || saving}
            >
              <div className="teacher-mailbox-detail-head">
                <div className="teacher-mailbox-detail-title-wrap">
                  <button
                    type="button"
                    className="small outline teacher-mailbox-back-btn"
                    disabled={saving}
                    onClick={() => closeDetail(true)}
                  >
                    ← 목록으로 돌아가기
                  </button>
                  <h3 ref={detailHeading} id="teacher-mailbox-detail-heading" tabIndex={-1}>
                    {(detail?.studentName ?? selectedSummary?.studentName ?? "학생")}의 {rowKindLabels[detail?.kind ?? selectedSummary?.kind ?? activeKind]}
                  </h3>
                </div>

                <div className="teacher-mailbox-detail-controls">
                  {!bodyHidden ? (
                    <>
                      <span
                        className={`world-badge ${isExpiringSoon ? "world-badge--urgent" : ""}`}
                        aria-live="off"
                      >
                        열람 유지 {formatCountdown(remainingSeconds)}
                      </span>
                      <button type="button" className="small outline" disabled={saving} onClick={extendTimer}>
                        시간 연장 (+5분)
                      </button>
                    </>
                  ) : (
                    <span className="world-badge world-badge--urgent">원문 가려짐</span>
                  )}
                  <button type="button" className="small outline" disabled={saving} onClick={() => closeDetail(true)}>
                    원문 닫기
                  </button>
                </div>
              </div>

              {isExpiringSoon && (
                <div className="teacher-mailbox-expiry-warning" role="alert">
                  <span>열람 시간이 곧 만료돼요. 작성 중인 처리 메모를 보호하려면 &apos;시간 연장&apos;을 눌러 주세요.</span>
                  <button type="button" className="small outline" disabled={saving} onClick={extendTimer}>
                    시간 연장 (+5분)
                  </button>
                </div>
              )}

              {detailLoading && <p className="world-state" role="status">원문을 불러오는 중이에요…</p>}

              {detailError && (
                <div className="world-toast world-toast--error" role="alert">
                  <span>{detailError}</span>
                  <button type="button" className="small outline" disabled={detailLoading} onClick={reopenBody}>
                    다시 불러오기
                  </button>
                </div>
              )}

              {(detail || selectedSummary) && (
                <div className="teacher-mailbox-detail-meta">
                  <span className={`world-badge ${effectiveStatus === "resolved" ? "world-badge--success" : "world-badge--active"}`}>
                    {effectiveStatus === "resolved" ? "처리 완료" : "접수됨 · 처리 대기"}
                  </span>
                  <time dateTime={detail?.createdAt ?? selectedSummary?.createdAt}>
                    {dateLabel(detail?.createdAt ?? selectedSummary?.createdAt ?? "")}
                  </time>
                </div>
              )}

              {bodyHidden ? (
                <div className="teacher-mailbox-hidden-body" role="status">
                  <strong>원문 가려짐 — 다시 열기</strong>
                  <p>
                    개인정보 보호를 위해 학생 원문을 가렸어요. 아래에 작성 중인 처리 메모는 안전하게 유지되고 있으니 원문을 다시 열어 이어서 작업할 수 있어요.
                  </p>
                  <WorldButton variant="secondary" disabled={detailLoading || saving} onClick={reopenBody}>
                    원문 다시 열기
                  </WorldButton>
                </div>
              ) : (
                <>
                  {detail?.kind === "letter" && detail.letter && (
                    <dl className="teacher-mailbox-fields">
                      <div>
                        <dt>편지 제목</dt>
                        <dd>{detail.letter.subject || "제목 없는 편지"}</dd>
                      </div>
                      <div>
                        <dt>편지 내용</dt>
                        <dd>{detail.letter.body}</dd>
                      </div>
                    </dl>
                  )}

                  {detail?.kind === "report" && detail.report && (
                    <dl className="teacher-mailbox-fields">
                      <div>
                        <dt>1. 누가 · 관련 학생 모두</dt>
                        <dd>{detail.report.relatedStudents.length ? detail.report.relatedStudents.join(", ") : "아직 모르겠어요"}</dd>
                      </div>
                      <div>
                        <dt>2. 언제</dt>
                        <dd>{detail.report.occurredAt || "아직 모르겠어요"}</dd>
                      </div>
                      <div>
                        <dt>3. 어디에서</dt>
                        <dd>{detail.report.location || "아직 모르겠어요"}</dd>
                      </div>
                      <div>
                        <dt>4. 무엇을·어떻게 · 일어난 상황</dt>
                        <dd>{detail.report.incident}</dd>
                      </div>
                      <div>
                        <dt>5. 왜 · 알고 있는 이유</dt>
                        <dd>{detail.report.reason || "잘 모르겠어요 / 적지 않았어요"}</dd>
                      </div>
                      <div>
                        <dt>6. 목격학생</dt>
                        <dd>
                          {detail.report.witnesses.length ? (
                            <ul>
                              {detail.report.witnesses.map((witness, index) => (
                                <li key={index}>
                                  {witness.name}
                                  {witness.otherClass ? ` · 다른 반 (${witness.className || "반 미입력"})` : " · 우리 반"}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            "없거나 아직 모르겠어요"
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>7. 현재 감정</dt>
                        <dd>{detail.report.feelings || "적지 않았어요"}</dd>
                      </div>
                      <div>
                        <dt>8. 원하는 조치</dt>
                        <dd>{detail.report.desiredAction || "적지 않았어요"}</dd>
                      </div>
                      <div>
                        <dt>9. 필요한 도움</dt>
                        <dd>{detail.report.neededHelp || "적지 않았어요"}</dd>
                      </div>
                    </dl>
                  )}
                </>
              )}

              {(detail || bodyHidden) && (
                effectiveStatus === "resolved" ? (
                  <section className="teacher-mailbox-resolution is-resolved">
                    <h4>처리 기록 · 교사 전용</h4>
                    <p>{detail?.resolution || "처리 완료로 기록된 내용이에요."}</p>
                    {detail?.resolvedAt && <time dateTime={detail.resolvedAt}>{dateLabel(detail.resolvedAt)}</time>}
                  </section>
                ) : (
                  <form className="teacher-mailbox-resolution" onSubmit={(event) => void resolveMail(event)}>
                    <h4>확인과 조치 기록</h4>
                    <p className="field-help">
                      원문을 읽는 것만으로 처리 완료가 되지 않아요. 필요한 확인과 조치 후 기록해 주세요.
                    </p>
                    <label htmlFor="teacher-mail-resolution">
                      처리 기록 <span className="field-help">학생에게 공개되지 않아요.</span>
                    </label>
                    <textarea
                      ref={resolutionField}
                      id="teacher-mail-resolution"
                      rows={4}
                      maxLength={1000}
                      required
                      value={resolution}
                      disabled={saving}
                      aria-describedby={processError ? "teacher-mail-resolution-error teacher-mail-resolution-count" : "teacher-mail-resolution-count"}
                      aria-invalid={Boolean(processError)}
                      onChange={(event) => {
                        setResolution(event.target.value);
                        setProcessError("");
                      }}
                    />
                    <small id="teacher-mail-resolution-count" className="field-help">
                      {resolution.length.toLocaleString()} / 1,000자
                    </small>
                    {processError && (
                      <div id="teacher-mail-resolution-error" className="world-toast world-toast--error" role="alert">
                        <span>{processError}</span>
                      </div>
                    )}
                    <div className="teacher-mailbox-resolution-actions">
                      <WorldButton type="submit" variant="primary" disabled={saving}>
                        {saving ? "처리 기록 저장 중…" : "기록하고 처리 완료"}
                      </WorldButton>
                    </div>
                  </form>
                )
              )}
            </section>
          )}
        </div>
      </div>

      {pendingAction && (
        <ConfirmDialog
          title={pendingAction.title}
          detail={pendingAction.detail}
          confirmLabel={pendingAction.confirmLabel}
          busy={saving}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => {
            const run = pendingAction.run;
            setPendingAction(null);
            run();
          }}
        />
      )}
    </section>
  );
}
