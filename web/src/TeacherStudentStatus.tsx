import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "./firebase";
import "./teacher-manitto.css";

export type Student = {
  studentUid: string;
  displayName: string;
  participationStatus: string;
  completedMissions: number;
  totalMissions: number;
  sentMessages: number;
};

export type Detail = {
  studentUid: string;
  displayName: string;
  targetDisplayName?: string | null;
  carerDisplayName?: string | null;
  missions: Array<{ missionId: string; text: string; status: "done" | "todo" | "skipped" }>;
  messages: Array<{
    messageId: string;
    direction: "sent" | "received";
    conversation?: "caredFor" | "carer" | "unknown";
    senderName: string;
    receiverName: string;
    text: string;
    status: string;
    date: string;
  }>;
};

export type StudentAccessInfo = {
  lastLoginAt: string | null;
  hasActivity: boolean;
  accessStatus: string;
};

type FilterMode = "all" | "noLogin" | "hasHelp";

const missionLabels = { done: "완료", todo: "아직 하지 않음", skipped: "쉬기" };
const messageStatusLabels: Record<string, string> = {
  moderated: "교사가 숨김",
  rejected: "전달되지 않음",
  pending: "검토 대기",
  delivered: "전달됨",
};
const AUTO_HIDE_SECONDS = 5 * 60;

const FALLBACK_PREVIEW_MEMBERS = [
  { studentUid: "sun-01", displayName: "김하늘", accessStatus: "active" },
  { studentUid: "sun-02", displayName: "이서준", accessStatus: "active" },
  { studentUid: "sun-03", displayName: "박지우", accessStatus: "active" },
  { studentUid: "sun-04", displayName: "최도윤", accessStatus: "active" },
  { studentUid: "sun-05", displayName: "정서연", accessStatus: "active" },
  { studentUid: "sun-06", displayName: "강민재", accessStatus: "active" },
];

const PREVIEW_SAMPLE_MISSIONS = [
  { missionId: "pm-1", text: "아침에 눈을 맞추며 밝게 인사하기" },
  { missionId: "pm-2", text: "친구의 좋은 점을 찾아 칭찬 한마디 건네기" },
  { missionId: "pm-3", text: "모둠 활동에서 친구 의견을 끝까지 듣기" },
  { missionId: "pm-4", text: "쉬는 시간에 친구와 함께 정리 정돈 돕기" },
  { missionId: "pm-5", text: "힘들어 보이는 친구에게 응원 쪽지 남기기" },
  { missionId: "pm-6", text: "급식 줄이나 복도에서 먼저 양보하기" },
];

function hasWindowPreview(): boolean {
  return typeof window !== "undefined"
    && Boolean((window as unknown as { __MANITTO_PREVIEW__?: { teacherRoomPreview?: boolean } }).__MANITTO_PREVIEW__?.teacherRoomPreview);
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function buildPreviewStudents(
  previewMembers?: Array<{ studentUid: string; displayName: string; accessStatus?: string }>,
): Student[] {
  const roster = previewMembers && previewMembers.length > 0 ? previewMembers : FALLBACK_PREVIEW_MEMBERS;
  const completedPattern = [7, 5, 6, 4, 0, 2];
  const sentPattern = [3, 2, 2, 1, 0, 1];
  return roster.map((member, index) => ({
    studentUid: member.studentUid,
    displayName: member.displayName,
    participationStatus: "active",
    completedMissions: completedPattern[index % completedPattern.length],
    totalMissions: 12,
    sentMessages: sentPattern[index % sentPattern.length],
  }));
}

function buildPreviewDetail(
  studentUid: string,
  previewMembers?: Array<{ studentUid: string; displayName: string; accessStatus?: string }>,
): Detail {
  const roster = previewMembers && previewMembers.length > 0 ? previewMembers : FALLBACK_PREVIEW_MEMBERS;
  const idx = Math.max(0, roster.findIndex((item) => item.studentUid === studentUid));
  const student = roster[idx] ?? roster[0];
  const target = roster[(idx + 1) % roster.length];
  const carer = roster[(idx - 1 + roster.length) % roster.length];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  return {
    studentUid: student.studentUid,
    displayName: student.displayName,
    targetDisplayName: target.displayName,
    carerDisplayName: carer.displayName,
    missions: PREVIEW_SAMPLE_MISSIONS.map((mission, mIdx) => ({
      ...mission,
      status: idx === 4 ? "todo" : mIdx < 3 ? "done" : mIdx === 5 ? "skipped" : "todo",
    })),
    messages: idx === 4
      ? []
      : [
        {
          messageId: `prev-${student.studentUid}-1`,
          direction: "sent",
          conversation: "caredFor",
          senderName: student.displayName,
          receiverName: target.displayName,
          text: "오늘 모둠 활동할 때 자료 정리해 줘서 정말 고마웠어! 덕분에 빨리 끝냈어 😊",
          status: "delivered",
          date: today,
        },
        {
          messageId: `prev-${student.studentUid}-2`,
          direction: "received",
          conversation: "caredFor",
          senderName: target.displayName,
          receiverName: student.displayName,
          text: "우와 따뜻한 쪽지 고마워! 내일도 같이 즐겁게 지내자!",
          status: "delivered",
          date: today,
        },
        {
          messageId: `prev-${student.studentUid}-3`,
          direction: "received",
          conversation: "carer",
          senderName: carer.displayName,
          receiverName: student.displayName,
          text: "쉬는 시간에 필통 떨어졌을 때 바로 주워 줘서 고마웠어. 항상 응원하고 있어!",
          status: "delivered",
          date: today,
        },
        {
          messageId: `prev-${student.studentUid}-4`,
          direction: "sent",
          conversation: "carer",
          senderName: student.displayName,
          receiverName: carer.displayName,
          text: "고마워! 누가 보냈는지 궁금하지만 끝까지 비밀 지킬게!",
          status: "delivered",
          date: today,
        },
      ],
  };
}

const fetchStatus = (classId: string, roundId: string) =>
  call<object, { students: Student[] }>("getTeacherStudentStatus", { classId, roundId });
const fetchDetail = (classId: string, roundId: string, studentUid: string) =>
  call<object, Detail>("getTeacherStudentDetail", { classId, roundId, studentUid });

export function TeacherStudentStatus({
  classId,
  roundId,
  loadStatus = fetchStatus,
  loadDetail = fetchDetail,
  previewMode,
  previewMembers,
  accessMap,
  helpStudentNames,
}: {
  classId: string;
  roundId: string;
  loadStatus?: (classId: string, roundId: string) => Promise<{ students: Student[] }>;
  loadDetail?: (classId: string, roundId: string, studentUid: string) => Promise<Detail>;
  previewMode?: boolean;
  previewMembers?: Array<{ studentUid: string; displayName: string; accessStatus?: string }>;
  accessMap?: Record<string, StudentAccessInfo>;
  helpStudentNames?: string[];
}) {
  const isPreview = Boolean(previewMode || hasWindowPreview());
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailSection, setDetailSection] = useState<"missions" | "messages">("missions");
  const [mailSide, setMailSide] = useState<"caredFor" | "carer">("caredFor");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [remainingSec, setRemainingSec] = useState(AUTO_HIDE_SECONDS);
  const detailRequest = useRef(0);
  const summaryRequest = useRef(0);
  const detailElement = useRef<HTMLElement | null>(null);
  const cardElements = useRef(new Map<string, HTMLButtonElement>());

  const helpNameSet = useMemo(() => new Set(helpStudentNames ?? []), [helpStudentNames]);

  const closeDetail = useCallback((focusStudentUid?: string | null) => {
    detailRequest.current++;
    setSelected(null);
    setDetail(null);
    setDetailError("");
    setRemainingSec(AUTO_HIDE_SECONDS);
    if (focusStudentUid) {
      requestAnimationFrame(() => cardElements.current.get(focusStudentUid)?.focus());
    }
  }, []);

  const load = useCallback(async () => {
    const version = ++summaryRequest.current;
    setLoading(true);
    setError("");
    if (isPreview && loadStatus === fetchStatus) {
      if (version === summaryRequest.current) {
        setStudents(buildPreviewStudents(previewMembers));
        setLoading(false);
      }
      return;
    }
    try {
      const result = await loadStatus(classId, roundId);
      if (version === summaryRequest.current) setStudents(result.students);
    } catch {
      if (version === summaryRequest.current) setError("학생 상태를 불러오지 못했어요.");
    } finally {
      if (version === summaryRequest.current) setLoading(false);
    }
  }, [classId, roundId, loadStatus, isPreview, previewMembers]);

  useEffect(() => {
    setSelected(null);
    setDetail(null);
    detailRequest.current++;
    void load();
    return () => {
      summaryRequest.current++;
      detailRequest.current++;
    };
  }, [load]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") closeDetail();
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [closeDetail]);

  useEffect(() => {
    if (!selected) return;
    requestAnimationFrame(() => {
      detailElement.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    setRemainingSec(AUTO_HIDE_SECONDS);
    const interval = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          closeDetail();
          return AUTO_HIDE_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [selected, closeDetail]);

  async function open(studentUid: string) {
    if (selected === studentUid) {
      closeDetail(studentUid);
      return;
    }
    const version = ++detailRequest.current;
    setSelected(studentUid);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    setDetailSection("missions");
    setMailSide("caredFor");
    setRemainingSec(AUTO_HIDE_SECONDS);

    if (isPreview && loadDetail === fetchDetail) {
      if (version === detailRequest.current) {
        setDetail(buildPreviewDetail(studentUid, previewMembers));
        setDetailLoading(false);
      }
      return;
    }
    try {
      const result = await loadDetail(classId, roundId, studentUid);
      if (version === detailRequest.current) setDetail(result);
    } catch {
      if (version === detailRequest.current) setDetailError("학생 기록을 불러오지 못했어요. 다시 열어 주세요.");
    } finally {
      if (version === detailRequest.current) setDetailLoading(false);
    }
  }

  const isNoLogin = useCallback(
    (student: Student) => {
      const access = accessMap?.[student.studentUid];
      if (access) return !access.lastLoginAt;
      return student.completedMissions === 0 && student.sentMessages === 0;
    },
    [accessMap],
  );

  const hasHelpRequest = useCallback(
    (student: Student) => helpNameSet.has(student.displayName),
    [helpNameSet],
  );

  const noLoginCount = useMemo(() => students.filter(isNoLogin).length, [students, isNoLogin]);
  const helpCount = useMemo(() => students.filter(hasHelpRequest).length, [students, hasHelpRequest]);

  const filteredStudents = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return students.filter((student) => {
      if (keyword && !student.displayName.toLowerCase().includes(keyword)) return false;
      if (filter === "noLogin" && !isNoLogin(student)) return false;
      if (filter === "hasHelp" && !hasHelpRequest(student)) return false;
      return true;
    });
  }, [students, search, filter, isNoLogin, hasHelpRequest]);

  return (
    <section className="teacher-status-section" aria-label="학생별 상태">
      <div className="status-toolbar">
        <p className="field-help">이번 시즌의 지원용 기록이에요. 비교하거나 평가하는 수치로 사용하지 마세요.</p>
        <button type="button" className="small outline" onClick={() => void load()}>
          상태 새로고침
        </button>
      </div>

      {!loading && !error && students.length > 0 && (
        <div className="manitto-filter-bar">
          <label className="manitto-search-field">
            <span className="sr-only">학생 이름 검색</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="학생 이름 검색"
              aria-label="학생 이름 검색"
            />
          </label>
          <div className="manitto-filter-chips" role="group" aria-label="학생 상태 빠른 필터">
            <button
              type="button"
              className="manitto-chip-btn"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
            >
              전체 · {students.length}명
            </button>
            <button
              type="button"
              className="manitto-chip-btn"
              aria-pressed={filter === "noLogin"}
              onClick={() => setFilter("noLogin")}
            >
              입장 기록 없음 · {noLoginCount}명
            </button>
            <button
              type="button"
              className="manitto-chip-btn"
              aria-pressed={filter === "hasHelp"}
              onClick={() => setFilter("hasHelp")}
            >
              도움 요청 있음 · {helpCount}명
            </button>
          </div>
        </div>
      )}

      {loading && <p role="status">학생 상태를 불러오는 중이에요…</p>}
      {error && (
        <div className="world-toast world-toast--error" role="alert">
          <span>{error}</span>
          <button type="button" className="small outline" onClick={() => void load()}>
            다시 시도
          </button>
        </div>
      )}
      {!loading && !error && students.length === 0 && <p className="muted">이 시즌에 참가한 학생이 없어요.</p>}
      {!loading && !error && students.length > 0 && filteredStudents.length === 0 && (
        <p className="muted">조건에 맞는 학생이 없어요. 검색어나 필터를 초기화해 보세요.</p>
      )}

      {!loading && !error && students.length > 0 && (
        <div className={`manitto-student-workspace${selected ? " has-selection" : ""}`}>
          <div className="teacher-status-grid">
            {filteredStudents.map((student) => {
              const noLogin = isNoLogin(student);
              const hasHelp = hasHelpRequest(student);
              return (
                <button
                  key={student.studentUid}
                  type="button"
                  ref={(node) => {
                    if (node) cardElements.current.set(student.studentUid, node);
                    else cardElements.current.delete(student.studentUid);
                  }}
                  className="teacher-status-card"
                  aria-expanded={selected === student.studentUid}
                  aria-controls={selected === student.studentUid ? "teacher-student-detail" : undefined}
                  onClick={() => void open(student.studentUid)}
                >
                  <div className="status-card-head">
                    <strong>{student.displayName}</strong>
                    <span className={`world-badge ${student.participationStatus === "stopped" ? "world-badge--urgent" : "world-badge--active"}`}>
                      {student.participationStatus === "stopped" ? "참여 중단" : "참여 중"}
                    </span>
                  </div>
                  {(noLogin || hasHelp) && (
                    <div className="manitto-card-badges">
                      {hasHelp && <span className="world-badge world-badge--urgent">도움 요청</span>}
                      {noLogin && <span className="world-badge world-badge--muted">입장 기록 없음</span>}
                    </div>
                  )}
                  <div className="status-card-metrics">
                    <span>완료한 미션 <b>{student.completedMissions}/{student.totalMissions}개</b></span>
                    <span>보낸 쪽지 <b>{student.sentMessages}건</b></span>
                  </div>
                  <small>{selected === student.studentUid ? "기록 닫기" : "미션·쪽지 기록 보기"}</small>
                </button>
              );
            })}
          </div>

          {selected && (
            <section
              ref={detailElement}
              id="teacher-student-detail"
              className="teacher-student-detail"
              aria-label="선택한 학생의 기록"
            >
              <div className="manitto-detail-head">
                <h4>
                  {detail?.displayName ?? students.find((item) => item.studentUid === selected)?.displayName}의 기록
                </h4>
                <div className="manitto-countdown-controls">
                  <span className={`manitto-countdown-badge${remainingSec <= 60 ? " is-low" : ""}`}>
                    {formatCountdown(remainingSec)} 후 자동 닫힘
                  </span>
                  <button type="button" className="small outline" onClick={() => closeDetail(selected)}>
                    닫기
                  </button>
                </div>
              </div>

              {detailLoading && <p role="status">기록을 불러오는 중이에요…</p>}
              {detailError && <p className="world-toast world-toast--error" role="alert">{detailError}</p>}

              {detail && (
                <>
                  <div className="teacher-detail-tabs segmented-track" role="group" aria-label="학생 기록 종류">
                    <button
                      type="button"
                      className={detailSection === "missions" ? "small is-active" : "small outline"}
                      aria-pressed={detailSection === "missions"}
                      onClick={() => setDetailSection("missions")}
                    >
                      미션 · {detail.missions.length}개
                    </button>
                    <button
                      type="button"
                      className={detailSection === "messages" ? "small is-active" : "small outline"}
                      aria-pressed={detailSection === "messages"}
                      onClick={() => setDetailSection("messages")}
                    >
                      쪽지 · {detail.messages.length}건
                    </button>
                  </div>

                  {detailSection === "missions" && (
                    detail.missions.length === 0 ? (
                      <p className="muted">저장된 미션이 없어요.</p>
                    ) : (
                      <div className="teacher-status-missions">
                        {(["done", "todo", "skipped"] as const).map((status) => {
                          const items = detail.missions.filter((item) => item.status === status);
                          return (
                            <section key={status}>
                              <h5>{missionLabels[status]} · {items.length}개</h5>
                              {items.length > 0 && (
                                <ul>
                                  {items.map((item) => (
                                    <li key={item.missionId}>{item.text}</li>
                                  ))}
                                </ul>
                              )}
                            </section>
                          );
                        })}
                      </div>
                    )
                  )}

                  {detailSection === "messages" && (() => {
                    const studentName = detail.displayName;
                    const caredForMessages = detail.messages.filter((m) => {
                      if (m.conversation) return m.conversation === "caredFor";
                      if (detail.targetDisplayName) {
                        return m.receiverName === detail.targetDisplayName || m.senderName === detail.targetDisplayName;
                      }
                      return m.direction === "sent";
                    });
                    const carerMessages = detail.messages.filter((m) => {
                      if (m.conversation) return m.conversation === "carer";
                      if (detail.carerDisplayName) {
                        return m.receiverName === detail.carerDisplayName || m.senderName === detail.carerDisplayName;
                      }
                      return m.direction === "received";
                    });
                    const classifiedIds = new Set([...caredForMessages, ...carerMessages].map((m) => m.messageId));
                    const unknownMessages = detail.messages.filter((m) => !classifiedIds.has(m.messageId));
                    const activeMessages = mailSide === "caredFor" ? caredForMessages : carerMessages;

                    const renderMessageItem = (message: Detail["messages"][number]) => {
                      const isSentByThisStudent = message.direction === "sent";
                      return (
                        <li
                          key={message.messageId}
                          className={`teacher-msg-item ${isSentByThisStudent ? "sent-by-student" : "sent-by-partner"}`}
                        >
                          <div className="teacher-msg-meta">
                            <span className={`teacher-msg-badge ${isSentByThisStudent ? "is-sender" : "is-partner"}`}>
                              {isSentByThisStudent ? "내가 보냄" : `${message.senderName} 보냄`}
                            </span>
                            <span className="teacher-msg-direction">
                              {message.senderName} → {message.receiverName}
                            </span>
                            <small>{message.date} · {messageStatusLabels[message.status] ?? message.status}</small>
                          </div>
                          <p className="teacher-msg-content">{message.text}</p>
                        </li>
                      );
                    };

                    return (
                      <>
                        <p className="field-help">
                          이 학생의 쪽지 대화를 학생 화면과 동일하게 2개의 대화방으로 나누어 보여줘요. 이 열람은 안전 감사 기록에 남습니다.
                        </p>
                        <div className="teacher-mail-tabs segmented-track" role="group" aria-label="쪽지 대화방 선택">
                          <button
                            type="button"
                            className={mailSide === "caredFor" ? "small is-active" : "small outline"}
                            aria-pressed={mailSide === "caredFor"}
                            onClick={() => setMailSide("caredFor")}
                          >
                            내가 챙기는 친구에게{detail.targetDisplayName ? ` (${detail.targetDisplayName})` : ""} · {caredForMessages.length}건
                          </button>
                          <button
                            type="button"
                            className={mailSide === "carer" ? "small is-active" : "small outline"}
                            aria-pressed={mailSide === "carer"}
                            onClick={() => setMailSide("carer")}
                          >
                            나를 챙겨주는 친구에게{detail.carerDisplayName ? ` (${detail.carerDisplayName})` : ""} · {carerMessages.length}건
                          </button>
                        </div>
                        <div className="teacher-conversation-hint">
                          {mailSide === "caredFor" ? (
                            <p>
                              <strong>{studentName}</strong>이(가) 챙기는 친구
                              {detail.targetDisplayName ? <> <strong>[{detail.targetDisplayName}]</strong></> : null}에게 보낸 쪽지와 답장 대화예요.
                            </p>
                          ) : (
                            <p>
                              <strong>{studentName}</strong>을(를) 챙겨주는 친구
                              {detail.carerDisplayName ? <> <strong>[{detail.carerDisplayName}]</strong></> : null}이(가) 보낸 쪽지와 <strong>{studentName}</strong>의 답장 대화예요.
                            </p>
                          )}
                        </div>
                        {activeMessages.length === 0 ? (
                          <p className="muted">이 대화방에서 주고받은 쪽지가 아직 없어요.</p>
                        ) : (
                          <ol className="teacher-status-messages">
                            {activeMessages.map(renderMessageItem)}
                          </ol>
                        )}
                        {unknownMessages.length > 0 && (
                          <section className="teacher-unknown-messages" aria-label="대화방이 분류되지 않은 쪽지">
                            <h5>대화방이 분류되지 않은 쪽지 · {unknownMessages.length}건</h5>
                            <ol className="teacher-status-messages">
                              {unknownMessages.map(renderMessageItem)}
                            </ol>
                          </section>
                        )}
                      </>
                    );
                  })()}
                </>
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
