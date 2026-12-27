import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "./firebase";
import { WorldPixelIcon } from "./WorldPage";
import "./teacher-manitto.css";

type Round = { roundId: string; title: string; status: string; participantCount: number; startsAt: string };
type Assignment = { giverUid: string; giverName: string; receiverUid: string; receiverName: string };
type AssignmentResult = { participantCount: number; assignments: Assignment[] };
type PreviewMember = { studentUid: string; displayName: string; accessStatus?: string };

const visibleStatuses = new Set(["active", "paused", "reveal_pending", "revealed", "archived"]);
const statusLabels: Record<string, string> = {
  active: "진행 중",
  paused: "일시정지",
  reveal_pending: "공개 대기",
  revealed: "공개 완료",
  archived: "보관",
};
const AUTO_HIDE_SECONDS = 5 * 60;

const FALLBACK_PREVIEW_MEMBERS: PreviewMember[] = [
  { studentUid: "sun-01", displayName: "김하늘", accessStatus: "active" },
  { studentUid: "sun-02", displayName: "이서준", accessStatus: "active" },
  { studentUid: "sun-03", displayName: "박지우", accessStatus: "active" },
  { studentUid: "sun-04", displayName: "최도윤", accessStatus: "active" },
  { studentUid: "sun-05", displayName: "정서연", accessStatus: "active" },
  { studentUid: "sun-06", displayName: "강민재", accessStatus: "active" },
];

function getWindowPreview() {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as {
    __MANITTO_PREVIEW__?: {
      teacherRoomPreview?: boolean;
      membersByClass?: Record<string, PreviewMember[]>;
    };
  }).__MANITTO_PREVIEW__;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function buildPreviewAssignments(classId: string, roundId: string): AssignmentResult {
  const previewMembers = getWindowPreview()?.membersByClass?.[classId];
  const roster = previewMembers && previewMembers.length >= 2 ? previewMembers : FALLBACK_PREVIEW_MEMBERS;
  const shift = roundId === "round-preview-past" ? (roster.length > 2 ? 2 : 1) : 1;
  const assignments: Assignment[] = roster.map((member, index) => {
    const target = roster[(index + shift) % roster.length];
    return {
      giverUid: member.studentUid,
      giverName: member.displayName,
      receiverUid: target.studentUid,
      receiverName: target.displayName,
    };
  });
  return { participantCount: roster.length, assignments };
}

export function TeacherAssignments({ classId, previewMode }: { classId: string; previewMode?: boolean }) {
  const isPreview = Boolean(previewMode || getWindowPreview()?.teacherRoomPreview);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [roundId, setRoundId] = useState("");
  const [result, setResult] = useState<AssignmentResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [remainingSec, setRemainingSec] = useState(AUTO_HIDE_SECONDS);
  const requestVersion = useRef(0);

  const hide = useCallback(() => {
    requestVersion.current += 1;
    setResult(null);
    setBusy(false);
    setSearch("");
    setRemainingSec(AUTO_HIDE_SECONDS);
  }, []);

  useEffect(() => {
    let active = true;
    hide();
    if (isPreview) {
      const previewRoster = getWindowPreview()?.membersByClass?.[classId];
      const count = previewRoster && previewRoster.length >= 2 ? previewRoster.length : FALLBACK_PREVIEW_MEMBERS.length;
      const previewRounds: Round[] = [
        {
          roundId: "round-preview-active",
          title: "2학기 따뜻한 마니또",
          status: "active",
          participantCount: count,
          startsAt: new Date().toISOString(),
        },
        {
          roundId: "round-preview-past",
          title: "1학기 첫 마니또",
          status: "archived",
          participantCount: count,
          startsAt: new Date(Date.now() - 90 * 86400_000).toISOString(),
        },
      ];
      setRounds(previewRounds);
      setRoundId(previewRounds[0].roundId);
      setError("");
      setLoading(false);
      return () => {
        active = false;
        requestVersion.current += 1;
      };
    }

    setLoading(true);
    void call<{ classId: string }, { rounds: Round[] }>("listRounds", { classId })
      .then(({ rounds: items }) => {
        if (!active) return;
        const available = items.filter((item) => visibleStatuses.has(item.status));
        setRounds(available);
        setRoundId(
          available.find((item) => ["active", "paused", "reveal_pending"].includes(item.status))?.roundId
            ?? available[0]?.roundId
            ?? "",
        );
        setError("");
      })
      .catch(() => {
        if (active) setError("시즌 목록을 불러오지 못했어요. 페이지를 다시 열어 주세요.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      requestVersion.current += 1;
    };
  }, [classId, isPreview, hide]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") hide();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [hide]);

  useEffect(() => {
    if (!result) return;
    setRemainingSec(AUTO_HIDE_SECONDS);
    const interval = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          hide();
          return AUTO_HIDE_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [result, hide]);

  async function show() {
    if (!roundId || busy) return;
    if (isPreview) {
      setError("");
      setResult(buildPreviewAssignments(classId, roundId));
      setRemainingSec(AUTO_HIDE_SECONDS);
      return;
    }
    const version = ++requestVersion.current;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await call<{ classId: string; roundId: string }, AssignmentResult>(
        "getAssignmentsForTeacher",
        { classId, roundId },
      );
      if (version === requestVersion.current && document.visibilityState === "visible") {
        setResult(data);
        setRemainingSec(AUTO_HIDE_SECONDS);
      }
    } catch (cause) {
      if (version === requestVersion.current) {
        setError(
          cause && typeof cause === "object" && "code" in cause && String(cause.code).includes("failed-precondition")
            ? "배정 정보가 일치하지 않아요. 시즌 운영을 멈추고 관리자에게 문의해 주세요."
            : "배정표를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.",
        );
      }
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  const selected = rounds.find((item) => item.roundId === roundId);
  const incoming = useMemo(
    () => new Map(result?.assignments.map((item) => [item.receiverUid, item.giverName])),
    [result],
  );
  const filteredAssignments = useMemo(() => {
    if (!result) return [];
    const keyword = search.trim().toLowerCase();
    if (!keyword) return result.assignments;
    return result.assignments.filter((item) => {
      const carerName = incoming.get(item.giverUid) ?? "";
      return (
        item.giverName.toLowerCase().includes(keyword)
        || item.receiverName.toLowerCase().includes(keyword)
        || carerName.toLowerCase().includes(keyword)
      );
    });
  }, [result, search, incoming]);

  return (
    <section className="panel teacher-assignments">
      <div className="page-header">
        <div>
          <div className="manitto-title-row">
            <WorldPixelIcon name="clipboard" size="xs" />
            <h2 data-teacher-page-title tabIndex={-1}>배정 확인</h2>
          </div>
          <p>시즌을 시작할 때 확정한 학생별 관계를 교사 전용 화면에서 안전하게 확인해요.</p>
        </div>
      </div>

      <p className="field-help">
        배정 관계는 담당 선생님에게만 보여요. 학생에게는 공개 승인 전까지 상대 이름을 보여주지 않습니다. 다른 탭으로 이동하거나 5분이 지나면 자동으로 가려집니다.
      </p>

      {loading ? (
        <p role="status">시즌 목록을 불러오는 중이에요…</p>
      ) : rounds.length === 0 ? (
        !error && <p className="muted">배정된 시즌이 없어요. 시즌 설정에서 참가자를 정하고 시즌을 시작해 주세요.</p>
      ) : (
        <div className="assignment-controls">
          <label htmlFor="assignment-round">확인할 시즌</label>
          <select
            id="assignment-round"
            value={roundId}
            disabled={busy || rounds.length === 0}
            onChange={(event) => {
              hide();
              setRoundId(event.target.value);
              setError("");
            }}
          >
            {rounds.map((item) => (
              <option key={item.roundId} value={item.roundId}>
                {item.title} · {statusLabels[item.status] ?? item.status} ({item.participantCount}명)
              </option>
            ))}
          </select>
          <button
            type="button"
            className="primary-cta"
            disabled={!roundId || busy}
            onClick={() => void show()}
          >
            {busy ? "확인 중…" : result ? "다시 확인" : "배정표 확인하기"}
          </button>
        </div>
      )}

      {error && <p className="world-toast world-toast--error" role="alert">{error}</p>}

      {result && selected && (
        <div className="manitto-stack">
          <div className="manitto-assignment-bar" role="status">
            <div className="manitto-assignment-bar__copy">
              <strong>모두 한 명씩 배정됐어요</strong>
              <span>
                참가 {result.participantCount}명 · 맡은 관계 {result.assignments.length}건 · 맡겨진 학생 {incoming.size}명
              </span>
            </div>
            <div className="manitto-countdown-controls">
              <span
                className={`manitto-countdown-badge${remainingSec <= 60 ? " is-low" : ""}`}
                aria-live="off"
              >
                {formatCountdown(remainingSec)} 후 자동 가림
              </span>
              <button
                type="button"
                className="small outline"
                onClick={() => setRemainingSec(AUTO_HIDE_SECONDS)}
              >
                시간 연장
              </button>
              <button type="button" className="small outline" onClick={hide}>
                지금 가리기
              </button>
            </div>
          </div>

          <div className="manitto-assignment-search-row">
            <label className="manitto-search-field">
              <span className="sr-only">배정표 학생 이름 검색</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="학생 이름 검색 (예: 김하늘)"
                aria-label="배정표 학생 이름 검색"
              />
            </label>
            <span className="world-badge world-badge--muted">
              표시 {filteredAssignments.length} / {result.assignments.length}명
            </span>
          </div>

          <p className="field-help">
            시즌 시작 당시 확정 배정입니다. 중간에 참여를 멈춘 학생이 있어도 관계를 다시 섞지 않아요.
          </p>

          {filteredAssignments.length === 0 ? (
            <p className="muted">‘{search.trim()}’과(와) 일치하는 학생 배정 기록이 없어요.</p>
          ) : (
            <div className="assignment-table-wrap">
              <table>
                <caption>{selected.title} 학생별 배정</caption>
                <thead>
                  <tr>
                    <th scope="col">학생</th>
                    <th scope="col">내가 맡은 친구</th>
                    <th scope="col">나를 맡은 친구</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAssignments.map((item) => (
                    <tr key={item.giverUid}>
                      <th scope="row">{item.giverName}</th>
                      <td data-label="내가 맡은 친구">{item.receiverName}</td>
                      <td data-label="나를 맡은 친구">{incoming.get(item.giverUid) ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
