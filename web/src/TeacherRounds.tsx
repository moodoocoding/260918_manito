import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { call, db } from "./firebase";
import { CheckboxRow, ConfirmDialog } from "./DesignSystem";
import { TeacherCommunity } from "./TeacherCommunity";
import { TeacherStudentStatus, type StudentAccessInfo } from "./TeacherStudentStatus";
import { StudentRosterImporter } from "./StudentRosterImporter";
import { WorldPixelIcon } from "./WorldPage";
import "./teacher-manitto.css";

type Member = { studentUid: string; displayName: string; accessStatus: string };
type Round = {
  roundId: string;
  title: string;
  status: string;
  startsAt: string;
  endsAt: string;
  activityDates: string[];
  participantCount: number;
  rosterVersion: number;
  allowFreeTextMessages: boolean;
};
type HelpItem = {
  helpId: string;
  studentName: string;
  category: string;
  note: string;
  messageId: string | null;
};
type ResolvedHelpItem = HelpItem & {
  resolution: string;
  resolvedAt: string;
};
type Overview = {
  helps: HelpItem[];
  pendingMessages: Array<{ messageId: string; senderName: string; receiverName: string; text: string }>;
  participation: Array<{
    studentUid: string;
    displayName: string;
    status: string;
    accessStatus: string;
    lastLoginAt: string | null;
    hasActivity: boolean;
  }>;
  activityDates: string[];
};
type Summary = {
  helpCount: number;
  pendingMessageCount: number;
  participantCount: number;
  activityDates: string[];
  helps?: Overview["helps"];
  pendingMessages?: Overview["pendingMessages"];
};
type SafetyMessage = { text: string; senderName: string; receiverName: string; status: string };
type Mission = { missionId: string; text: string; category: string };
type MonitoredMessage = {
  messageId: string;
  senderName: string;
  receiverName: string;
  date: string;
  status: string;
  kind: string;
  replyToMessageId: string | null;
};
type Settings = {
  participantIds: string[];
  excludedPairs: Array<{ a: string; b: string }>;
  missionIds: string[];
  activityDates: string[];
};
type ReflectionItem = {
  studentUid: string;
  studentName: string;
  participationStatus: string;
  caredForName: string | null;
  carerName: string | null;
  thankYouText: string | null;
  receivedThankYouText: string | null;
  reflectionText: string | null;
};

type PreviewStore = {
  rounds: Round[];
  settingsByRound: Record<string, Settings>;
  overviewByRound: Record<string, Overview>;
  resolvedHelpsByRound: Record<string, ResolvedHelpItem[]>;
  monitoredByRound: Record<string, MonitoredMessage[]>;
  messageTextById: Record<string, SafetyMessage>;
  reflectionsByRound: Record<string, ReflectionItem[]>;
  catalog: Mission[];
};

const roundStatusLabels: Record<string, string> = {
  draft: "준비 중",
  ready: "시작 준비 완료",
  active: "진행 중",
  paused: "일시정지",
  reveal_pending: "공개 대기",
  revealed: "공개 완료",
  archived: "보관",
  cancelled: "취소",
};
const participationLabels: Record<string, string> = { active: "참여 중", stopped: "참여 중단" };
const helpCategoryLabels: Record<string, string> = { uncomfortable: "불편·걱정", message: "쪽지 신고" };
const missionCategoryNames = ["인사와 칭찬", "경청과 대화", "협력과 배려", "감사와 응원", "우리 반 미션"];
const wizardSteps = [
  { num: 1, label: "일정·기본" },
  { num: 2, label: "참가자·제외" },
  { num: 3, label: "미션 선택" },
  { num: 4, label: "확인·시작" },
] as const;

const FALLBACK_PREVIEW_MEMBERS: Member[] = [
  { studentUid: "sun-01", displayName: "김하늘", accessStatus: "active" },
  { studentUid: "sun-02", displayName: "이서준", accessStatus: "active" },
  { studentUid: "sun-03", displayName: "박지우", accessStatus: "active" },
  { studentUid: "sun-04", displayName: "최도윤", accessStatus: "active" },
  { studentUid: "sun-05", displayName: "정서연", accessStatus: "active" },
  { studentUid: "sun-06", displayName: "강민재", accessStatus: "active" },
];

const PREVIEW_CATALOG: Mission[] = [
  { missionId: "m-greet-1", category: "인사와 칭찬", text: "아침에 눈을 맞추며 밝게 인사하기" },
  { missionId: "m-greet-2", category: "인사와 칭찬", text: "친구의 장점 한 가지를 찾아 진심으로 칭찬하기" },
  { missionId: "m-greet-3", category: "인사와 칭찬", text: "헤어질 때 따뜻한 인사말 건네기" },
  { missionId: "m-listen-1", category: "경청과 대화", text: "친구가 말할 때 끝까지 고개 끄덕이며 듣기" },
  { missionId: "m-listen-2", category: "경청과 대화", text: "모둠 토의에서 친구 의견에 공감 한마디 더하기" },
  { missionId: "m-listen-3", category: "경청과 대화", text: "쉬는 시간에 친구의 관심사 물어보기" },
  { missionId: "m-coop-1", category: "협력과 배려", text: "교실 정리 시간에 친구 자리 정리 함께 돕기" },
  { missionId: "m-coop-2", category: "협력과 배려", text: "학습 준비물을 나누어 쓰거나 챙겨 주기" },
  { missionId: "m-coop-3", category: "협력과 배려", text: "복도나 급식 줄에서 먼저 양보하기" },
  { missionId: "m-cheer-1", category: "감사와 응원", text: "힘들어 보이는 친구에게 짧은 응원 말 전하기" },
  { missionId: "m-cheer-2", category: "감사와 응원", text: "고마웠던 순간을 떠올려 감사 표현하기" },
  { missionId: "m-cheer-3", category: "감사와 응원", text: "발표하는 친구에게 큰 박수로 응원하기" },
  { missionId: "m-cheer-4", category: "감사와 응원", text: "오늘 잘한 일을 찾아 칭찬 쪽지 남기기" },
  { missionId: "custom_preview_1", category: "우리 반 미션", text: "우리 반 도서 코너 책을 함께 정리하기" },
  { missionId: "custom_preview_2", category: "우리 반 미션", text: "칠판 지우개나 학급 물품 제자리에 놓기" },
];

function hasWindowPreview(): boolean {
  return typeof window !== "undefined"
    && Boolean((window as unknown as { __MANITTO_PREVIEW__?: { teacherRoomPreview?: boolean } }).__MANITTO_PREVIEW__?.teacherRoomPreview);
}

function koreaDay(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function schoolDays(start: string, end: string): string[] {
  const dates: string[] = [];
  if (!start || !end || end < start) return dates;
  for (let day = start; day <= end && dates.length < 20; day = addDays(day, 1)) {
    const weekDay = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekDay !== 0 && weekDay !== 6) dates.push(day);
  }
  return dates;
}

function nextNWeekdays(start: string, targetCount: number): { endDay: string; dates: string[] } {
  const dates: string[] = [];
  let cursor = start;
  while (dates.length < targetCount) {
    const weekDay = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    if (weekDay !== 0 && weekDay !== 6) dates.push(cursor);
    if (dates.length < targetCount) cursor = addDays(cursor, 1);
  }
  return { endDay: cursor, dates };
}

function computeExtendedDates(existingDates: string[], currentEndDay: string, newEndDay: string): string[] {
  const merged = new Set(existingDates);
  if (newEndDay > currentEndDay) {
    for (let day = addDays(currentEndDay, 1); day <= newEndDay && merged.size < 20; day = addDays(day, 1)) {
      const weekDay = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (weekDay !== 0 && weekDay !== 6) merged.add(day);
    }
  }
  return [...merged].sort();
}

function startOfKoreaDay(day: string): string { return new Date(`${day}T00:00:00+09:00`).toISOString(); }
function endOfKoreaDay(day: string): string { return new Date(`${day}T23:59:59.999+09:00`).toISOString(); }

function buildInitialPreviewStore(members: Member[]): PreviewStore {
  const roster = members.length >= 4 ? members : FALLBACK_PREVIEW_MEMBERS;
  const today = koreaDay();
  const activeStart = addDays(today, -1);
  const { endDay: activeEnd, dates: activeDates } = nextNWeekdays(activeStart, 5);
  const pastStart = addDays(today, -60);
  const { endDay: pastEnd, dates: pastDates } = nextNWeekdays(pastStart, 5);
  const selected12 = PREVIEW_CATALOG.slice(0, 12).map((m) => m.missionId);
  const participantIds = roster.map((m) => m.studentUid);
  const nameAt = (idx: number) => roster[idx % roster.length]?.displayName ?? `학생 ${idx + 1}`;

  const activeRound: Round = {
    roundId: "round-preview-active",
    title: "2학기 따뜻한 마니또",
    status: "active",
    startsAt: startOfKoreaDay(activeStart),
    endsAt: endOfKoreaDay(activeEnd),
    activityDates: activeDates,
    participantCount: roster.length,
    rosterVersion: 1,
    allowFreeTextMessages: true,
  };

  const pastRound: Round = {
    roundId: "round-preview-past",
    title: "1학기 첫 마니또",
    status: "archived",
    startsAt: startOfKoreaDay(pastStart),
    endsAt: endOfKoreaDay(pastEnd),
    activityDates: pastDates,
    participantCount: roster.length,
    rosterVersion: 1,
    allowFreeTextMessages: true,
  };

  const openHelp: HelpItem = {
    helpId: "help-preview-1",
    studentName: nameAt(0),
    category: "message",
    note: "익명 쪽지에서 살짝 장난스러운 표현이 신경 쓰여요. 선생님께서 한 번 확인해 주실 수 있을까요?",
    messageId: "msg-preview-3",
  };
  const resolvedHelp: ResolvedHelpItem = {
    helpId: "help-preview-2",
    studentName: nameAt(3),
    category: "uncomfortable",
    note: "오늘 어떤 미션부터 시작하면 좋을지 고민돼요.",
    messageId: null,
    resolution: "쉬운 인사 미션부터 천천히 해 보자고 함께 이야기하며 안심시켰어요.",
    resolvedAt: addDays(today, -1),
  };

  const monitoredMessages: MonitoredMessage[] = [
    {
      messageId: "msg-preview-1",
      senderName: nameAt(0),
      receiverName: nameAt(1),
      date: today,
      status: "delivered",
      kind: "free",
      replyToMessageId: null,
    },
    {
      messageId: "msg-preview-2",
      senderName: nameAt(1),
      receiverName: nameAt(0),
      date: today,
      status: "delivered",
      kind: "reply",
      replyToMessageId: "msg-preview-1",
    },
    {
      messageId: "msg-preview-3",
      senderName: nameAt(2),
      receiverName: nameAt(0),
      date: today,
      status: "delivered",
      kind: "free",
      replyToMessageId: null,
    },
    {
      messageId: "msg-preview-4",
      senderName: nameAt(3),
      receiverName: nameAt(4),
      date: addDays(today, -1),
      status: "delivered",
      kind: "free",
      replyToMessageId: null,
    },
    {
      messageId: "msg-preview-5",
      senderName: nameAt(4),
      receiverName: nameAt(3),
      date: addDays(today, -1),
      status: "delivered",
      kind: "reply",
      replyToMessageId: "msg-preview-4",
    },
  ];

  const messageTextById: Record<string, SafetyMessage> = {
    "msg-preview-1": {
      senderName: nameAt(0),
      receiverName: nameAt(1),
      status: "delivered",
      text: "오늘 모둠 활동할 때 자료 정리해 줘서 정말 고마웠어! 덕분에 빨리 끝냈어 😊",
    },
    "msg-preview-2": {
      senderName: nameAt(1),
      receiverName: nameAt(0),
      status: "delivered",
      text: "우와 따뜻한 쪽지 고마워! 내일도 같이 즐겁게 지내자!",
    },
    "msg-preview-3": {
      senderName: nameAt(2),
      receiverName: nameAt(0),
      status: "delivered",
      text: "쉬는 시간에 필통 떨어졌을 때 주워 줘서 고마워. 아까 복도에서 놀려서 미안해!",
    },
    "msg-preview-4": {
      senderName: nameAt(3),
      receiverName: nameAt(4),
      status: "delivered",
      text: "체육 시간에 패스 잘해 줘서 재밌었어! 다음 시간에도 잘 부탁해.",
    },
    "msg-preview-5": {
      senderName: nameAt(4),
      receiverName: nameAt(3),
      status: "delivered",
      text: "고마워! 너도 정말 잘했어. 끝까지 비밀 잘 지킬게!",
    },
  };

  const participation = roster.map((member, index) => ({
    studentUid: member.studentUid,
    displayName: member.displayName,
    status: "active",
    accessStatus: member.accessStatus || "active",
    lastLoginAt: index === 4 ? null : new Date(Date.now() - index * 14 * 3600_000).toISOString(),
    hasActivity: index !== 4 && index !== 5,
  }));

  const pastReflections: ReflectionItem[] = roster.map((member, index) => {
    const caredFor = roster[(index + 1) % roster.length];
    const carer = roster[(index - 1 + roster.length) % roster.length];
    const sampleThanks = [
      "일주일 동안 몰래 챙겨 주고 따뜻한 쪽지 보내 줘서 정말 고마웠어!",
      "쉬는 시간마다 웃어 주고 응원해 줘서 힘이 많이 났어. 고마워!",
      "누구인지 정말 궁금했는데 너였다니 놀랐어! 덕분에 즐거운 한 주였어.",
      "모둠 활동 때 먼저 도와줘서 고마웠어. 앞으로도 친하게 지내자!",
      null,
      "매일 아침 인사해 줘서 기분이 좋았어. 다음에도 또 하고 싶어!",
    ];
    const sampleReflections = [
      "친구를 몰래 돕는 게 처음엔 쑥스러웠지만 기분이 정말 뿌듯했어요.",
      "평소에 잘 이야기 못 했던 친구와 더 가까워진 것 같아 좋았어요.",
      "작은 칭찬 한마디가 친구에게 큰 힘이 된다는 걸 알게 되었어요.",
      "비밀을 끝까지 지키려고 노력하는 과정이 재미있었어요.",
      null,
      "다음 시즌에는 더 다양한 배려 미션에 도전해 보고 싶어요!",
    ];
    return {
      studentUid: member.studentUid,
      studentName: member.displayName,
      participationStatus: "active",
      caredForName: caredFor.displayName,
      carerName: carer.displayName,
      thankYouText: sampleThanks[index % sampleThanks.length],
      receivedThankYouText: null,
      reflectionText: sampleReflections[index % sampleReflections.length],
    };
  });

  return {
    rounds: [activeRound, pastRound],
    settingsByRound: {
      [activeRound.roundId]: {
        participantIds,
        excludedPairs: [],
        missionIds: selected12,
        activityDates: activeDates,
      },
      [pastRound.roundId]: {
        participantIds,
        excludedPairs: [],
        missionIds: selected12.slice(0, 10),
        activityDates: pastDates,
      },
    },
    overviewByRound: {
      [activeRound.roundId]: {
        helps: [openHelp],
        pendingMessages: [],
        participation,
        activityDates: activeDates,
      },
      [pastRound.roundId]: {
        helps: [],
        pendingMessages: [],
        participation,
        activityDates: pastDates,
      },
    },
    resolvedHelpsByRound: {
      [activeRound.roundId]: [resolvedHelp],
      [pastRound.roundId]: [],
    },
    monitoredByRound: {
      [activeRound.roundId]: monitoredMessages,
      [pastRound.roundId]: [],
    },
    messageTextById,
    reflectionsByRound: {
      [pastRound.roundId]: pastReflections,
      [activeRound.roundId]: pastReflections,
    },
    catalog: [...PREVIEW_CATALOG],
  };
}

export type TeacherRoundView = "overview" | "rounds" | "status" | "history";
export type TeacherStatusSection = "students" | "help" | "messages" | "access";

export function TeacherRounds({
  classId,
  gradeBand,
  members,
  view,
  statusTarget,
  onNavigate,
  onDirtyChange,
  onRegisterStudents,
  previewMode,
}: {
  classId: string;
  gradeBand: string;
  members: Member[];
  view: TeacherRoundView;
  statusTarget?: TeacherStatusSection | null;
  onNavigate: (view: TeacherRoundView | "assignments", section?: TeacherStatusSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterStudents?: (names: string[]) => Promise<void>;
  previewMode?: boolean;
}) {
  const isPreview = Boolean(previewMode || hasWindowPreview());
  const effectiveMembers = useMemo(
    () => (isPreview && members.length === 0 ? FALLBACK_PREVIEW_MEMBERS : members),
    [isPreview, members],
  );

  const previewStoreRef = useRef<PreviewStore | null>(null);
  const previewClassKey = useRef("");
  const ensurePreviewStore = useCallback((): PreviewStore => {
    const key = `${classId}:${effectiveMembers.map((m) => m.studentUid).join(",")}`;
    if (!previewStoreRef.current || previewClassKey.current !== key) {
      previewStoreRef.current = buildInitialPreviewStore(effectiveMembers);
      previewClassKey.current = key;
    }
    return previewStoreRef.current;
  }, [classId, effectiveMembers]);

  const [showImporter, setShowImporter] = useState(false);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [roundsLoading, setRoundsLoading] = useState(true);
  const [roundsError, setRoundsError] = useState(false);
  const [chosen, setChosen] = useState<string>("");
  const chosenRef = useRef("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [resolvedHelps, setResolvedHelps] = useState<ResolvedHelpItem[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [overviewMonitoredCount, setOverviewMonitoredCount] = useState<number | null>(null);
  const [catalog, setCatalog] = useState<Mission[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const catalogLoadedKey = useRef("");
  const [customMission, setCustomMission] = useState("");
  const [missionSearch, setMissionSearch] = useState("");
  const [editingMissionId, setEditingMissionId] = useState<string | null>(null);
  const [editingMissionText, setEditingMissionText] = useState("");
  const [deletingMission, setDeletingMission] = useState<Mission | null>(null);
  const [reflections, setReflections] = useState<ReflectionItem[] | null>(null);
  const [reflectionsLoading, setReflectionsLoading] = useState(false);
  const [reflectionsError, setReflectionsError] = useState(false);
  const reflectionsRequest = useRef(0);

  // Wizard state (4 steps)
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(() => koreaDay());
  const [end, setEnd] = useState(() => addDays(koreaDay(), 4));
  const [dates, setDates] = useState(() => schoolDays(koreaDay(), addDays(koreaDay(), 4)).join(", "));
  const [extendEnd, setExtendEnd] = useState("");
  const [step, setStep] = useState(1);
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [participants, setParticipants] = useState<string[]>([]);
  const [excludedPairs, setExcludedPairs] = useState<Array<{ a: string; b: string }>>([]);
  const [pairA, setPairA] = useState("");
  const [pairB, setPairB] = useState("");
  const [missionIds, setMissionIds] = useState<string[]>([]);
  const [nextTitle, setNextTitle] = useState("");

  // Dialogs & feedback
  const [confirmAction, setConfirmAction] = useState<{ name: string; roundId?: string; studentUid?: string } | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<{ roundId: string; edit: boolean; listMode: boolean } | null>(null);
  const [confirmSaveAndStart, setConfirmSaveAndStart] = useState(false);
  const [overviewError, setOverviewError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stepError, setStepError] = useState("");
  const [notice, setNotice] = useState("");

  // Safety / status state
  const [resolution, setResolution] = useState<Record<string, string>>({});
  const [safetyMessages, setSafetyMessages] = useState<Record<string, SafetyMessage>>({});
  const [revealingIds, setRevealingIds] = useState<Record<string, boolean>>({});
  const [monitoredMessages, setMonitoredMessages] = useState<MonitoredMessage[]>([]);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [messageListError, setMessageListError] = useState(false);
  const [moderationTarget, setModerationTarget] = useState<string | null>(null);
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [openReviewMessageId, setOpenReviewMessageId] = useState<string | null>(null);
  const [statusSection, setStatusSection] = useState<TeacherStatusSection>(statusTarget ?? "students");
  const [accessSearch, setAccessSearch] = useState("");
  const [accessFilter, setAccessFilter] = useState<"all" | "noLogin" | "noActivity">("all");

  const safetyRequest = useRef(0);
  const summaryRequest = useRef(0);
  const statusSectionTouched = useRef(Boolean(statusTarget));
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const pendingSave = useRef<{ key: string; requestId: string } | null>(null);
  const pendingStatusAction = useRef<{ key: string; requestId: string } | null>(null);
  const manualListMode = useRef(false);

  useEffect(() => {
    onDirtyChange?.(view === "rounds" && creating && dirty);
  }, [view, creating, dirty, onDirtyChange]);

  // Clean up print mode class if component unmounts or after printing
  useEffect(() => {
    const cleanupPrint = () => {
      document.body.classList.remove("is-printing-reflections");
    };
    window.addEventListener("afterprint", cleanupPrint);
    return () => {
      window.removeEventListener("afterprint", cleanupPrint);
      cleanupPrint();
    };
  }, []);

  const load = useCallback(async () => {
    setRoundsLoading(true);
    try {
      if (isPreview) {
        const store = ensurePreviewStore();
        setRounds([...store.rounds]);
        setRoundsError(false);
        return;
      }
      try {
        const snapshot = await getDocs(collection(db, `classes/${classId}/rounds`));
        const directRounds: Round[] = snapshot.docs
          .map((doc) => {
            const startsAtRaw = doc.get("startsAt");
            const endsAtRaw = doc.get("endsAt");
            const startsAt = typeof startsAtRaw?.toDate === "function" ? startsAtRaw.toDate().toISOString() : String(startsAtRaw ?? "");
            const endsAt = typeof endsAtRaw?.toDate === "function" ? endsAtRaw.toDate().toISOString() : String(endsAtRaw ?? "");
            return {
              roundId: doc.id,
              title: String(doc.get("title") ?? ""),
              status: String(doc.get("status") ?? "draft"),
              startsAt,
              endsAt,
              activityDates: Array.isArray(doc.get("activityDates")) ? (doc.get("activityDates") as string[]) : [],
              participantCount: Number(doc.get("participantCount") ?? 0),
              rosterVersion: Number(doc.get("rosterVersion") ?? 1),
              allowFreeTextMessages: doc.get("allowFreeTextMessages") !== false,
            };
          })
          .sort((a, b) => String(b.startsAt).localeCompare(String(a.startsAt)));
        setRounds(directRounds);
        setRoundsError(false);
        return;
      } catch {
        // Fallback to callable function if direct Firestore read fails
      }
      const result = await call<{ classId: string }, { rounds: Round[] }>("listRounds", { classId });
      setRounds(result.rounds);
      setRoundsError(false);
    } finally {
      setRoundsLoading(false);
    }
  }, [classId, isPreview, ensurePreviewStore]);

  const loadOverview = useCallback(async (roundId: string) => {
    if (isPreview) {
      const store = ensurePreviewStore();
      const previewOverview = store.overviewByRound[roundId] ?? {
        helps: [],
        pendingMessages: [],
        participation: effectiveMembers.map((m) => ({
          studentUid: m.studentUid,
          displayName: m.displayName,
          status: "active",
          accessStatus: m.accessStatus,
          lastLoginAt: new Date().toISOString(),
          hasActivity: true,
        })),
        activityDates: store.rounds.find((r) => r.roundId === roundId)?.activityDates ?? [],
      };
      if (chosenRef.current === roundId) {
        setOverview({
          ...previewOverview,
          helps: [...previewOverview.helps],
          pendingMessages: [...previewOverview.pendingMessages],
          participation: [...previewOverview.participation],
        });
        setResolvedHelps([...(store.resolvedHelpsByRound[roundId] ?? [])]);
        setOverviewError(false);
      }
      return;
    }
    const result = await call<object, Overview>("getTeacherRoundOverview", { classId, roundId });
    if (chosenRef.current === roundId) {
      setOverview(result);
      setOverviewError(false);
      if (!statusSectionTouched.current && result.helps.length > 0) setStatusSection("help");
    }
  }, [classId, isPreview, ensurePreviewStore, effectiveMembers]);

  const loadSummary = useCallback(async (roundId: string) => {
    const version = ++summaryRequest.current;
    if (isPreview) {
      const store = ensurePreviewStore();
      const round = store.rounds.find((r) => r.roundId === roundId);
      const ov = store.overviewByRound[roundId];
      const msgCount = (store.monitoredByRound[roundId] ?? []).length;
      if (version !== summaryRequest.current) return;
      setSummary({
        helpCount: ov?.helps.length ?? 0,
        pendingMessageCount: ov?.pendingMessages.length ?? 0,
        participantCount: round?.participantCount ?? effectiveMembers.length,
        activityDates: round?.activityDates ?? [],
      });
      setOverviewMonitoredCount(msgCount);
      setOverviewError(false);
      return;
    }
    const result = await call<object, Summary>("getTeacherRoundOverview", { classId, roundId, summaryOnly: true });
    if (version !== summaryRequest.current) return;
    setSummary({
      helpCount: result.helpCount ?? result.helps?.length ?? 0,
      pendingMessageCount: result.pendingMessageCount ?? result.pendingMessages?.length ?? 0,
      participantCount: result.participantCount,
      activityDates: result.activityDates,
    });
    setOverviewMonitoredCount(null);
    setOverviewError(false);
  }, [classId, isPreview, ensurePreviewStore, effectiveMembers.length]);

  const loadReflections = useCallback(async (roundId: string) => {
    const version = ++reflectionsRequest.current;
    setReflectionsLoading(true);
    setReflectionsError(false);
    if (isPreview) {
      const store = ensurePreviewStore();
      if (version === reflectionsRequest.current && chosenRef.current === roundId) {
        setReflections([...(store.reflectionsByRound[roundId] ?? [])]);
        setReflectionsLoading(false);
      }
      return;
    }
    try {
      const result = await call<object, { roundId: string; title: string; items: ReflectionItem[] }>(
        "getRoundReflectionsForTeacher",
        { classId, roundId },
      );
      if (version === reflectionsRequest.current && chosenRef.current === roundId && document.visibilityState === "visible") {
        setReflections(result.items);
      }
    } catch {
      if (version === reflectionsRequest.current) setReflectionsError(true);
    } finally {
      if (version === reflectionsRequest.current) setReflectionsLoading(false);
    }
  }, [classId, isPreview, ensurePreviewStore]);

  useEffect(() => {
    summaryRequest.current++;
    reflectionsRequest.current++;
    manualListMode.current = false;
    chosenRef.current = "";
    setChosen("");
    setOverview(null);
    setResolvedHelps([]);
    setSummary(null);
    setReflections(null);
    void load().catch(() => {
      setRoundsError(true);
      setError("시즌 목록을 불러오지 못했어요.");
    });
  }, [load]);

  const loadCatalog = useCallback(async () => {
    const key = `${classId}:${gradeBand}:${isPreview ? "preview" : "live"}`;
    if (isPreview) {
      const store = ensurePreviewStore();
      catalogLoadedKey.current = key;
      setCatalog([...store.catalog]);
      setCatalogError(false);
      return;
    }
    try {
      const result = await call<object, { missions: Mission[] }>("getMissionCatalog", { classId, gradeBand });
      catalogLoadedKey.current = key;
      setCatalog(result.missions);
      setCatalogError(false);
    } catch {
      catalogLoadedKey.current = "";
      setCatalogError(true);
    }
  }, [classId, gradeBand, isPreview, ensurePreviewStore]);

  const loadMonitoredMessages = useCallback(async (roundId: string, cursor?: string) => {
    if (isPreview) {
      const store = ensurePreviewStore();
      if (view !== "status" || chosenRef.current !== roundId) return;
      setMonitoredMessages([...(store.monitoredByRound[roundId] ?? [])]);
      setMessageCursor(null);
      setMessageListError(false);
      return;
    }
    try {
      const result = await call<object, { messages: MonitoredMessage[]; nextCursor: string | null }>(
        "listTeacherMessages",
        { classId, roundId, ...(cursor ? { cursor } : {}) },
      );
      if (view !== "status" || chosenRef.current !== roundId) return;
      setMonitoredMessages((old) => (cursor ? [...old, ...result.messages] : result.messages));
      setMessageCursor(result.nextCursor);
      setMessageListError(false);
    } catch {
      setMessageListError(true);
    }
  }, [classId, view, isPreview, ensurePreviewStore]);

  useEffect(() => {
    const key = `${classId}:${gradeBand}:${isPreview ? "preview" : "live"}`;
    if (catalogLoadedKey.current !== key) {
      setCatalog([]);
      setCatalogError(false);
    }
    if (view === "rounds" && creating && catalogLoadedKey.current !== key) {
      catalogLoadedKey.current = key;
      void loadCatalog();
    }
  }, [classId, gradeBand, view, creating, loadCatalog, isPreview]);

  useEffect(() => {
    setParticipants(effectiveMembers.filter((m) => m.accessStatus === "active").map((m) => m.studentUid));
  }, [effectiveMembers]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== "visible") {
        safetyRequest.current++;
        reflectionsRequest.current++;
        setSafetyMessages({});
        setReflections(null);
        setOpenHelpId(null);
        setOpenReviewMessageId(null);
        setMonitoredMessages([]);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  const activeRound = rounds.find((item) => ["active", "paused", "reveal_pending"].includes(item.status))
    ?? rounds.find((item) => item.status === "revealed");
  const roundOrder = (status: string) =>
    ["active", "paused", "reveal_pending"].includes(status) ? 0
      : ["ready", "draft"].includes(status) ? 1 : 2;
  const orderedRounds = useMemo(
    () => [...rounds].sort((a, b) => roundOrder(a.status) - roundOrder(b.status) || b.startsAt.localeCompare(a.startsAt)),
    [rounds],
  );
  const pastRounds = useMemo(
    () => orderedRounds.filter((r) => ["revealed", "archived", "cancelled"].includes(r.status)),
    [orderedRounds],
  );
  const bannerRound = activeRound ?? orderedRounds.find((item) => ["ready", "draft"].includes(item.status));
  const chosenRound = rounds.find((item) => item.roundId === chosen);
  const current = view === "status" ? activeRound : chosenRound;

  const selectRound = useCallback(async (roundId: string) => {
    chosenRef.current = roundId;
    setChosen(roundId);
    setOverview(null);
    setResolvedHelps([]);
    setSummary(null);
    setReflections(null);
    setReflectionsError(false);
    setSafetyMessages({});
    setOpenHelpId(null);
    setOpenReviewMessageId(null);
    if (!roundId) {
      setTitle("");
      setExcludedPairs([]);
      setMissionIds([]);
      setParticipants(effectiveMembers.filter((m) => m.accessStatus === "active").map((m) => m.studentUid));
      const today = koreaDay();
      const lastDay = addDays(today, 4);
      setStart(today);
      setEnd(lastDay);
      setDates(schoolDays(today, lastDay).join(", "));
      setStep(1);
      setDirty(false);
      return;
    }
    try {
      const round = rounds.find((r) => r.roundId === roundId)
        ?? (isPreview ? ensurePreviewStore().rounds.find((r) => r.roundId === roundId) : undefined);
      let settings: Settings;
      if (isPreview) {
        const store = ensurePreviewStore();
        settings = store.settingsByRound[roundId] ?? {
          participantIds: effectiveMembers.filter((m) => m.accessStatus === "active").map((m) => m.studentUid),
          excludedPairs: [],
          missionIds: store.catalog.slice(0, 10).map((m) => m.missionId),
          activityDates: round?.activityDates ?? schoolDays(koreaDay(), addDays(koreaDay(), 4)),
        };
      } else {
        settings = await call<object, Settings>("getRoundSettingsForTeacher", { classId, roundId });
      }
      if (chosenRef.current !== roundId) return;
      if (round) {
        const roundStartDay = koreaDay(new Date(round.startsAt));
        const roundEndDay = koreaDay(new Date(round.endsAt));
        setTitle(round.title);
        setStart(roundStartDay);
        setEnd(roundEndDay);
        const suggestedExtend = addDays(roundEndDay, 3);
        const maxExtend = addDays(roundStartDay, 29);
        setExtendEnd(suggestedExtend <= maxExtend ? suggestedExtend : maxExtend);
      }
      setParticipants(settings.participantIds);
      setMissionIds(settings.missionIds);
      setDates(
        settings.activityDates.length
          ? settings.activityDates.join(", ")
          : schoolDays(koreaDay(), addDays(koreaDay(), 4)).join(", "),
      );
      setExcludedPairs(settings.excludedPairs);
      setStep(1);
      setDirty(false);
      if (round && ["revealed", "archived"].includes(round.status)) {
        void loadReflections(roundId);
      }
      if (view === "status") {
        await loadOverview(roundId);
        await loadMonitoredMessages(roundId);
      } else {
        await loadSummary(roundId);
      }
    } catch {
      setOverviewError(true);
      setError("시즌 현황을 불러오지 못했어요. 다시 시도해 주세요.");
    }
  }, [classId, effectiveMembers, ensurePreviewStore, isPreview, loadMonitoredMessages, loadOverview, loadReflections, loadSummary, rounds, view]);

  useEffect(() => {
    if (view === "overview") {
      if (activeRound) void loadSummary(activeRound.roundId).catch(() => setOverviewError(true));
      else setSummary(null);
    }
    if (view === "rounds" && !creating && !chosenRef.current && !manualListMode.current && orderedRounds.length > 0) {
      const target = activeRound ?? orderedRounds[0];
      if (target) void selectRound(target.roundId);
    }
    if (view === "history" && pastRounds.length > 0 && !pastRounds.some((r) => r.roundId === chosenRef.current)) {
      void selectRound(pastRounds[0].roundId);
    }
    if (view === "status" && activeRound) {
      if (chosenRef.current !== activeRound.roundId) void selectRound(activeRound.roundId);
      else {
        void loadOverview(activeRound.roundId).catch(() => setOverviewError(true));
        void loadMonitoredMessages(activeRound.roundId);
      }
    }
  }, [view, activeRound?.roundId, creating, orderedRounds, pastRounds, selectRound, loadSummary, loadOverview, loadMonitoredMessages]);

  useEffect(() => {
    if (view !== "status") {
      safetyRequest.current++;
      setSafetyMessages({});
      setOpenHelpId(null);
      setOpenReviewMessageId(null);
      setMonitoredMessages([]);
      setMessageCursor(null);
    }
    if (view !== "rounds") {
      manualListMode.current = false;
      if (creating) {
        setCreating(false);
        setDirty(false);
      }
    }
  }, [view]);

  useEffect(() => {
    if (view !== "status") return;
    statusSectionTouched.current = Boolean(statusTarget);
    setStatusSection(statusTarget ?? "students");
  }, [view, statusTarget]);

  useEffect(() => {
    if (view === "status") statusHeading.current?.focus();
  }, [statusSection, view, current?.roundId]);

  function chooseStatusSection(section: TeacherStatusSection) {
    statusSectionTouched.current = true;
    safetyRequest.current++;
    setSafetyMessages({});
    setOpenHelpId(null);
    setOpenReviewMessageId(null);
    setStatusSection(section);
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      try {
        await load();
        if (chosenRef.current) {
          if (view === "status") {
            await loadOverview(chosenRef.current);
            await loadMonitoredMessages(chosenRef.current);
          } else {
            await loadSummary(chosenRef.current);
          }
        } else if (view === "overview" && activeRound) {
          await loadSummary(activeRound.roundId);
        }
      } catch {
        setError("작업은 완료됐어요. 최신 목록을 다시 불러와 주세요.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "처리하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const selectedDates = useMemo(() => dates.split(/[\s,]+/).filter(Boolean), [dates]);

  function markChanged() {
    setDirty(true);
    setNotice("");
    setStepError("");
  }

  function applyRoundSwitch(roundId: string, edit: boolean, listMode: boolean) {
    manualListMode.current = listMode;
    setCreating(edit);
    setStepError("");
    setError("");
    void selectRound(roundId);
  }

  function chooseRound(roundId: string, edit = false, listMode = false) {
    if (dirty && creating) {
      setPendingSwitch({ roundId, edit, listMode });
      return;
    }
    applyRoundSwitch(roundId, edit, listMode);
  }

  // Step validation checks
  const step1Valid = Boolean(
    title.trim()
      && start
      && end
      && end >= start
      && new Date(endOfKoreaDay(end)).getTime() - new Date(startOfKoreaDay(start)).getTime() <= 30 * 86400_000
      && selectedDates.length >= 3
      && selectedDates.length <= 20
      && !selectedDates.some((day) => day < start || day > end),
  );
  const step2Valid = Boolean(
    participants.length >= 4
      && participants.length <= 40
      && !excludedPairs.some((pair) => !participants.includes(pair.a) || !participants.includes(pair.b)),
  );
  const step3Valid = missionIds.length >= 1;
  const allWizardValid = step1Valid && step2Valid && step3Valid;

  function validateStep(stepNum: number): string | null {
    if (stepNum === 1 && !step1Valid) {
      return "활동 주제와 시작·종료일을 확인하고, 기간 안의 수업일을 3~20일 선택해 주세요.";
    }
    if (stepNum === 2 && !step2Valid) {
      return effectiveMembers.length === 0
        ? "먼저 학생 명단을 등록해 주세요."
        : "참가 학생 4~40명과 참가자 사이의 제외 관계를 확인해 주세요.";
    }
    if (stepNum === 3 && !step3Valid) {
      return "미션을 한 개 이상 선택해 주세요.";
    }
    return null;
  }

  function goToStep(targetStep: number) {
    setError("");
    setStepError("");
    setStep(targetStep);
  }

  function nextStep() {
    setError("");
    const message = validateStep(step);
    if (message) {
      setStepError(message);
      return;
    }
    setStepError("");
    setStep((value) => Math.min(4, value + 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function formData() {
    return {
      classId,
      title: title.trim(),
      startsAt: startOfKoreaDay(start),
      endsAt: endOfKoreaDay(end),
      activityDates: selectedDates,
      participantIds: participants,
      excludedPairs: excludedPairs.map(({ a, b }) => [a, b]),
      missionIds,
      allowFreeTextMessages: true,
    };
  }

  async function saveRoundCore(): Promise<string> {
    const err1 = validateStep(1);
    if (err1) { setStep(1); setStepError(err1); throw new Error(err1); }
    const err2 = validateStep(2);
    if (err2) { setStep(2); setStepError(err2); throw new Error(err2); }
    const err3 = validateStep(3);
    if (err3) { setStep(3); setStepError(err3); throw new Error(err3); }

    const payload = formData();
    if (isPreview) {
      const store = ensurePreviewStore();
      const isEditingDraft = Boolean(current && ["draft", "ready"].includes(current.status));
      const targetId = isEditingDraft && current ? current.roundId : `round-preview-${Date.now()}`;
      const savedRound: Round = {
        roundId: targetId,
        title: payload.title,
        status: "draft",
        startsAt: payload.startsAt,
        endsAt: payload.endsAt,
        activityDates: payload.activityDates,
        participantCount: payload.participantIds.length,
        rosterVersion: 1,
        allowFreeTextMessages: true,
      };
      if (isEditingDraft) {
        store.rounds = store.rounds.map((r) => (r.roundId === targetId ? savedRound : r));
      } else {
        store.rounds = [savedRound, ...store.rounds];
      }
      store.settingsByRound[targetId] = {
        participantIds: [...participants],
        excludedPairs: [...excludedPairs],
        missionIds: [...missionIds],
        activityDates: [...selectedDates],
      };
      return targetId;
    }

    const key = JSON.stringify([current?.roundId ?? null, payload]);
    if (pendingSave.current?.key !== key) pendingSave.current = { key, requestId: crypto.randomUUID() };
    const result = current && ["draft", "ready"].includes(current.status)
      ? await call<object, { roundId: string }>("updateRound", {
        ...payload,
        roundId: current.roundId,
        requestId: pendingSave.current.requestId,
      })
      : await call<object, { roundId: string }>("createRound", {
        ...payload,
        requestId: pendingSave.current.requestId,
      });
    pendingSave.current = null;
    return result.roundId;
  }

  async function saveRound(event?: React.FormEvent) {
    event?.preventDefault();
    await run(async () => {
      const roundId = await saveRoundCore();
      manualListMode.current = false;
      chosenRef.current = roundId;
      setChosen(roundId);
      setDirty(false);
      setCreating(false);
      setNotice("준비 내용을 저장했어요. 조건을 확인한 뒤 시즌을 시작할 수 있어요.");
    });
  }

  async function saveAndStartRound() {
    setConfirmSaveAndStart(false);
    await run(async () => {
      const roundId = await saveRoundCore();
      if (isPreview) {
        const store = ensurePreviewStore();
        store.rounds = store.rounds.map((r) => {
          if (r.roundId === roundId) return { ...r, status: "active" };
          if (["active", "paused", "reveal_pending"].includes(r.status)) return { ...r, status: "archived" };
          return r;
        });
      } else {
        const prepareResult = await call<object, { roundId: string; status: string; rosterVersion: number }>(
          "prepareRound",
          { classId, roundId },
        );
        await call<object, object>("startRound", {
          classId,
          roundId,
          rosterVersion: prepareResult.rosterVersion,
          requestId: crypto.randomUUID(),
        });
      }
      manualListMode.current = false;
      chosenRef.current = roundId;
      setChosen(roundId);
      setDirty(false);
      setCreating(false);
      setNotice("설정을 저장하고 비밀친구 매칭을 시작했어요!");
    });
  }

  async function addCustomMission() {
    const trimmed = customMission.trim();
    if (!trimmed) return;
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        const created: Mission = {
          missionId: `custom_${Date.now()}`,
          text: trimmed,
          category: "우리 반 미션",
        };
        store.catalog = [...store.catalog, created];
        setCatalog([...store.catalog]);
        setCustomMission("");
        setMissionIds((old) => [...old, created.missionId]);
        markChanged();
        setNotice("우리 반 미션을 추가했어요.");
        return;
      }
      const result = await call<object, Mission>("createCustomMission", {
        classId,
        text: trimmed,
        requestId: crypto.randomUUID(),
      });
      setCatalog((old) => [...old, result]);
      setCustomMission("");
      setMissionIds((old) => [...old, result.missionId]);
      markChanged();
      setNotice("우리 반 미션을 추가했어요.");
    });
  }

  async function saveCustomMissionEdit(missionId: string) {
    const trimmed = editingMissionText.trim();
    if (!trimmed) {
      setError("미션 내용을 입력해 주세요.");
      return;
    }
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        store.catalog = store.catalog.map((item) => (item.missionId === missionId ? { ...item, text: trimmed } : item));
        setCatalog([...store.catalog]);
        setEditingMissionId(null);
        setEditingMissionText("");
        setNotice("우리 반 미션을 수정했어요.");
        return;
      }
      const result = await call<object, Mission>("updateCustomMission", {
        classId,
        missionId,
        text: trimmed,
        requestId: crypto.randomUUID(),
      });
      setCatalog((old) => old.map((item) => (item.missionId === missionId ? { ...item, text: result.text } : item)));
      setEditingMissionId(null);
      setEditingMissionText("");
      setNotice("우리 반 미션을 수정했어요.");
    });
  }

  async function confirmDeleteCustomMission(mission: Mission) {
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        store.catalog = store.catalog.filter((item) => item.missionId !== mission.missionId);
        setCatalog([...store.catalog]);
        setMissionIds((old) => old.filter((id) => id !== mission.missionId));
        setDeletingMission(null);
        markChanged();
        setNotice("우리 반 미션을 삭제했어요.");
        return;
      }
      await call<object, object>("deleteCustomMission", {
        classId,
        missionId: mission.missionId,
        requestId: crypto.randomUUID(),
      });
      setCatalog((old) => old.filter((item) => item.missionId !== mission.missionId));
      setMissionIds((old) => old.filter((id) => id !== mission.missionId));
      setDeletingMission(null);
      markChanged();
      setNotice("우리 반 미션을 삭제했어요.");
    });
  }

  function applyRecommendedMissions() {
    if (catalog.length === 0) return;
    const picked: string[] = [];
    const perCategoryOrder = ["인사와 칭찬", "경청과 대화", "협력과 배려", "감사와 응원", "우리 반 미션"];
    for (let roundIdx = 0; picked.length < 10 && roundIdx < 5; roundIdx++) {
      for (const category of perCategoryOrder) {
        if (picked.length >= 10) break;
        const list = catalog.filter((m) => m.category === category);
        const item = list[roundIdx];
        if (item && !picked.includes(item.missionId)) picked.push(item.missionId);
      }
    }
    setMissionIds(picked);
    markChanged();
    setNotice(`추천 미션 ${picked.length}개를 자동으로 선택했어요.`);
  }

  async function action(name: string, explicitRoundId?: string) {
    const targetRound = (explicitRoundId ? rounds.find((r) => r.roundId === explicitRoundId) : current) ?? current;
    if (!targetRound) return;

    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        if (name === "delete") {
          const wasRunning = ["active", "paused", "reveal_pending"].includes(targetRound.status);
          store.rounds = store.rounds.filter((r) => r.roundId !== targetRound.roundId);
          manualListMode.current = true;
          chosenRef.current = "";
          setChosen("");
          setOverview(null);
          setSummary(null);
          setReflections(null);
          setNotice(wasRunning ? "시즌을 중지하고 완전히 삭제했어요." : "시즌을 완전히 삭제했어요.");
          return;
        }
        const statusMap: Record<string, string> = {
          prepare: "ready",
          start: "active",
          pause: "paused",
          resume: "active",
          end: "reveal_pending",
          reveal: "revealed",
          archive: "archived",
          cancel: "cancelled",
        };
        const nextStatus = statusMap[name] ?? targetRound.status;
        store.rounds = store.rounds.map((r) => (r.roundId === targetRound.roundId ? { ...r, status: nextStatus } : r));
        if (nextStatus === "paused") {
          const roundEndDay = koreaDay(new Date(targetRound.endsAt));
          const roundStartDay = koreaDay(new Date(targetRound.startsAt));
          const suggested = addDays(roundEndDay, 3);
          const maxExtend = addDays(roundStartDay, 29);
          setExtendEnd(suggested <= maxExtend ? suggested : maxExtend);
        }
        if (name === "reveal") {
          chosenRef.current = targetRound.roundId;
          void loadReflections(targetRound.roundId);
        }
        setNotice(
          name === "start"
            ? "조건을 확인하고 비밀친구 매칭을 시작했어요!"
            : name === "reveal"
              ? "정체 공개를 승인했어요. 학생들이 마니또 결과를 확인할 수 있어요."
              : "시즌 상태를 변경했어요.",
        );
        return;
      }

      const key = JSON.stringify([name, targetRound.roundId, targetRound.rosterVersion]);
      if (pendingStatusAction.current?.key !== key) {
        pendingStatusAction.current = { key, requestId: crypto.randomUUID() };
      }
      const requestId = pendingStatusAction.current.requestId;
      if (name === "delete") {
        const wasRunning = ["active", "paused", "reveal_pending"].includes(targetRound.status);
        await call<object, object>("deleteRound", { classId, roundId: targetRound.roundId, requestId });
        pendingStatusAction.current = null;
        manualListMode.current = true;
        chosenRef.current = "";
        setChosen("");
        setOverview(null);
        setSummary(null);
        setReflections(null);
        setNotice(wasRunning ? "시즌을 중지하고 완전히 삭제했어요." : "시즌을 완전히 삭제했어요.");
        return;
      }
      if (name === "prepare") {
        await call<object, object>("prepareRound", { classId, roundId: targetRound.roundId });
      } else if (name === "start") {
        let rosterVersion = targetRound.rosterVersion;
        if (targetRound.status === "draft") {
          const prepareResult = await call<object, { roundId: string; status: string; rosterVersion: number }>(
            "prepareRound",
            { classId, roundId: targetRound.roundId },
          );
          rosterVersion = prepareResult.rosterVersion;
        }
        await call<object, object>("startRound", {
          classId,
          roundId: targetRound.roundId,
          rosterVersion,
          requestId,
        });
        pendingStatusAction.current = null;
        setNotice("조건을 확인하고 비밀친구 매칭을 시작했어요!");
        return;
      } else if (name === "reveal") {
        await call<object, object>("revealRound", { classId, roundId: targetRound.roundId, requestId });
        void loadReflections(targetRound.roundId);
      } else {
        await call<object, object>("changeRoundStatus", {
          classId,
          roundId: targetRound.roundId,
          action: name,
          requestId,
        });
      }
      pendingStatusAction.current = null;
      setNotice("시즌 상태를 변경했어요.");
    });
  }

  async function extendPausedRound(round: Round, newEndDay: string, extendedActivityDates: string[]) {
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        store.rounds = store.rounds.map((r) =>
          r.roundId === round.roundId
            ? { ...r, endsAt: endOfKoreaDay(newEndDay), activityDates: extendedActivityDates }
            : r,
        );
        if (store.settingsByRound[round.roundId]) {
          store.settingsByRound[round.roundId].activityDates = extendedActivityDates;
        }
        setNotice("일시정지 기간을 연장했어요.");
        return;
      }
      await call<object, object>("extendRound", {
        classId,
        roundId: round.roundId,
        endsAt: endOfKoreaDay(newEndDay),
        activityDates: extendedActivityDates,
        requestId: crypto.randomUUID(),
      });
      setNotice("기간을 연장했어요.");
    });
  }

  async function review(messageId: string, decision: "approve" | "reject") {
    if (!current) return;
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        const ov = store.overviewByRound[current.roundId];
        if (ov) {
          ov.pendingMessages = ov.pendingMessages.filter((m) => m.messageId !== messageId);
        }
        setNotice("쪽지를 검토했어요.");
        return;
      }
      await call<object, object>("reviewMessage", {
        classId,
        roundId: current.roundId,
        messageId,
        decision,
        requestId: crypto.randomUUID(),
      });
      setNotice("쪽지를 검토했어요.");
    });
  }

  async function resolve(helpId: string) {
    if (!current) return;
    const noteText = (resolution[helpId] ?? "").trim();
    if (!noteText) return;
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        const ov = store.overviewByRound[current.roundId];
        const targetHelp = ov?.helps.find((h) => h.helpId === helpId);
        if (ov) {
          ov.helps = ov.helps.filter((h) => h.helpId !== helpId);
        }
        if (targetHelp) {
          const prevResolved = store.resolvedHelpsByRound[current.roundId] ?? [];
          store.resolvedHelpsByRound[current.roundId] = [
            { ...targetHelp, resolution: noteText, resolvedAt: koreaDay() },
            ...prevResolved,
          ];
        }
        setResolution((old) => {
          const next = { ...old };
          delete next[helpId];
          return next;
        });
        setOpenHelpId(null);
        setNotice("도움 요청을 처리했어요.");
        return;
      }
      await call<object, object>("resolveHelpRequest", {
        classId,
        roundId: current.roundId,
        helpId,
        resolution: noteText,
        requestId: crypto.randomUUID(),
      });
      setResolution((old) => {
        const next = { ...old };
        delete next[helpId];
        return next;
      });
      setOpenHelpId(null);
      setNotice("도움 요청을 처리했어요.");
    });
  }

  // Lightweight single-message reveal: does NOT reload listRounds or getTeacherRoundOverview
  async function inspectMessage(messageId: string) {
    if (!current || revealingIds[messageId]) return;
    const roundId = current.roundId;
    const version = ++safetyRequest.current;
    setError("");
    setRevealingIds((old) => ({ ...old, [messageId]: true }));
    try {
      if (isPreview) {
        const store = ensurePreviewStore();
        const found = store.messageTextById[messageId] ?? {
          senderName: "학생",
          receiverName: "친구",
          status: "delivered",
          text: "따뜻한 응원 쪽지 내용이에요.",
        };
        if (version === safetyRequest.current && view === "status" && chosenRef.current === roundId) {
          setSafetyMessages((old) => ({ ...old, [messageId]: found }));
        }
        return;
      }
      const result = await call<object, SafetyMessage>("getMessageForReview", {
        classId,
        roundId,
        messageId,
      });
      if (
        version === safetyRequest.current
        && view === "status"
        && document.visibilityState === "visible"
        && chosenRef.current === roundId
      ) {
        setSafetyMessages((old) => ({ ...old, [messageId]: result }));
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "쪽지 원문을 불러오지 못했어요.");
    } finally {
      setRevealingIds((old) => {
        const next = { ...old };
        delete next[messageId];
        return next;
      });
    }
  }

  async function hideForClass(messageId: string) {
    if (!current) return;
    const roundId = current.roundId;
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        store.monitoredByRound[roundId] = (store.monitoredByRound[roundId] ?? []).map((item) =>
          item.messageId === messageId ? { ...item, status: "moderated" } : item,
        );
        setMonitoredMessages([...(store.monitoredByRound[roundId] ?? [])]);
        setSafetyMessages((old) => {
          const next = { ...old };
          delete next[messageId];
          return next;
        });
        setNotice("쪽지를 학생 화면에서 숨겼어요.");
        return;
      }
      await call<object, object>("moderateMessage", {
        classId,
        roundId,
        messageId,
        requestId: crypto.randomUUID(),
      });
      setMonitoredMessages((old) => old.map((item) => (item.messageId === messageId ? { ...item, status: "moderated" } : item)));
      setSafetyMessages((old) => {
        const next = { ...old };
        delete next[messageId];
        return next;
      });
      setNotice("쪽지를 학생 화면에서 숨겼어요.");
    });
  }

  async function stop(studentUid: string) {
    if (!current) return;
    await run(async () => {
      if (isPreview) {
        const store = ensurePreviewStore();
        const ov = store.overviewByRound[current.roundId];
        if (ov) {
          ov.participation = ov.participation.map((p) =>
            p.studentUid === studentUid ? { ...p, status: "stopped" } : p,
          );
        }
        setNotice("학생 참여를 중단했어요.");
        return;
      }
      await call<object, object>("stopRoundParticipation", {
        classId,
        roundId: current.roundId,
        studentUid,
        requestId: crypto.randomUUID(),
      });
      setNotice("참여를 중단했어요.");
    });
  }

  async function copySettings() {
    if (!current || !nextTitle.trim()) return;
    await run(async () => {
      const nextStart = koreaDay();
      const nextEnd = addDays(nextStart, 4);
      const nextDates = schoolDays(nextStart, nextEnd);
      if (isPreview) {
        const store = ensurePreviewStore();
        const newId = `round-preview-copy-${Date.now()}`;
        const prevSettings = store.settingsByRound[current.roundId];
        const copiedRound: Round = {
          roundId: newId,
          title: nextTitle.trim(),
          status: "draft",
          startsAt: startOfKoreaDay(nextStart),
          endsAt: endOfKoreaDay(nextEnd),
          activityDates: nextDates,
          participantCount: prevSettings?.participantIds.length ?? effectiveMembers.length,
          rosterVersion: 1,
          allowFreeTextMessages: true,
        };
        store.rounds = [copiedRound, ...store.rounds];
        store.settingsByRound[newId] = {
          participantIds: prevSettings?.participantIds ?? effectiveMembers.map((m) => m.studentUid),
          excludedPairs: prevSettings?.excludedPairs ?? [],
          missionIds: prevSettings?.missionIds ?? store.catalog.slice(0, 10).map((m) => m.missionId),
          activityDates: nextDates,
        };
        chosenRef.current = newId;
        setChosen(newId);
        setTitle(nextTitle.trim());
        setStart(nextStart);
        setEnd(nextEnd);
        setDates(nextDates.join(", "));
        setNextTitle("");
        setStep(1);
        setDirty(false);
        setCreating(true);
        onNavigate("rounds");
        setNotice("설정을 복사했어요. 수업일을 확인하고 저장해 주세요.");
        return;
      }
      const result = await call<object, { roundId: string }>("copyRoundSettings", {
        classId,
        sourceRoundId: current.roundId,
        title: nextTitle.trim(),
        startsAt: startOfKoreaDay(nextStart),
        endsAt: endOfKoreaDay(nextEnd),
        requestId: crypto.randomUUID(),
      });
      chosenRef.current = result.roundId;
      setChosen(result.roundId);
      setTitle(nextTitle.trim());
      setStart(nextStart);
      setEnd(nextEnd);
      setDates(nextDates.join(", "));
      setNextTitle("");
      setStep(1);
      setDirty(false);
      setCreating(true);
      onNavigate("rounds");
      setNotice("설정을 복사했어요. 수업일을 확인하고 저장해 주세요.");
    });
  }

  function printReflections() {
    document.body.classList.add("is-printing-reflections");
    window.print();
    // Fallback cleanup for browsers where afterprint doesn't fire on cancel
    window.setTimeout(() => {
      document.body.classList.remove("is-printing-reflections");
    }, 1000);
  }

  function askAction(name: string, options?: { roundId?: string; studentUid?: string }) {
    setConfirmAction({ name, roundId: options?.roundId, studentUid: options?.studentUid });
  }

  function confirmedAction() {
    const pending = confirmAction;
    setConfirmAction(null);
    if (!pending) return;
    if (pending.name === "stop" && pending.studentUid) void stop(pending.studentUid);
    else void action(pending.name, pending.roundId);
  }

  const targetConfirmRound = (confirmAction?.roundId ? rounds.find((r) => r.roundId === confirmAction.roundId) : current) ?? current;
  const isRunningRound = ["active", "paused", "reveal_pending"].includes(targetConfirmRound?.status ?? "");
  const isOverdueActiveRound = Boolean(
    activeRound && ["active", "paused"].includes(activeRound.status) && new Date(activeRound.endsAt).getTime() <= Date.now(),
  );
  const hasPendingSafetyForReveal = Boolean(summary && summary.helpCount + summary.pendingMessageCount > 0);

  const confirmLabels: Record<string, { title: string; detail: string; button: string }> = {
    start: {
      title: "매칭하고 시작할까요?",
      detail: `${targetConfirmRound?.title ?? "이 활동"}의 배정을 확정합니다. 시작 뒤에는 같은 활동을 다시 추첨할 수 없어요.`,
      button: "매칭하고 시작",
    },
    end: {
      title: "활동을 종료할까요?",
      detail: `${targetConfirmRound?.title ?? "이 활동"}의 새 제출을 닫고 공개 대기로 옮깁니다. 친구 정체는 아직 공개되지 않아요.`,
      button: "활동 종료",
    },
    reveal: {
      title: "친구 정체를 공개할까요?",
      detail: `${targetConfirmRound?.title ?? "이 활동"}에서 처리할 도움·쪽지가 없는지 서버가 다시 확인합니다. 승인하면 학생별 본인 관계가 공개됩니다.`,
      button: "정체 공개 승인",
    },
    cancel: {
      title: "시즌을 취소할까요?",
      detail: `${targetConfirmRound?.title ?? "이 활동"}을 취소합니다. 참가자는 이 시즌에서 더 활동할 수 없어요.`,
      button: "시즌 취소",
    },
    delete: {
      title: isRunningRound ? "시즌을 즉시 중지하고 삭제할까요?" : "이 시즌을 완전히 삭제할까요?",
      detail: `${targetConfirmRound?.title ?? "이 활동"}의 배정·미션·쪽지 기록을 모두 삭제하고 진행 상태를 해제합니다. 삭제한 시즌은 복구할 수 없어요.`,
      button: isRunningRound ? "시즌 중지 및 삭제" : "시즌 삭제",
    },
    stop: {
      title: "학생 참여를 중단할까요?",
      detail: `${overview?.participation.find((p) => p.studentUid === confirmAction?.studentUid)?.displayName ?? "선택한 학생"}의 이 시즌 제출과 정체 공개를 차단합니다.`,
      button: "참여 중단",
    },
  };
  const confirmation = confirmAction ? confirmLabels[confirmAction.name] : null;

  // Derived student access map & open help names for TeacherStudentStatus
  const studentAccessMap = useMemo<Record<string, StudentAccessInfo>>(() => {
    const map: Record<string, StudentAccessInfo> = {};
    for (const p of overview?.participation ?? []) {
      map[p.studentUid] = {
        lastLoginAt: p.lastLoginAt,
        hasActivity: p.hasActivity,
        accessStatus: p.accessStatus,
      };
    }
    return map;
  }, [overview]);

  const helpStudentNames = useMemo(
    () => (overview?.helps ?? []).map((h) => h.studentName),
    [overview],
  );

  // Access tab filtering
  const filteredAccessList = useMemo(() => {
    const list = overview?.participation ?? [];
    const keyword = accessSearch.trim().toLowerCase();
    return list.filter((p) => {
      if (keyword && !p.displayName.toLowerCase().includes(keyword)) return false;
      if (accessFilter === "noLogin" && p.lastLoginAt) return false;
      if (accessFilter === "noActivity" && p.hasActivity) return false;
      return true;
    });
  }, [overview, accessSearch, accessFilter]);

  function renderReflectionsCard(round: Round) {
    if (!["revealed", "archived"].includes(round.status)) return null;
    const submittedThanks = reflections?.filter((item) => item.thankYouText).length ?? 0;
    const submittedReflections = reflections?.filter((item) => item.reflectionText).length ?? 0;
    return (
      <section className="manitto-reflections-section manitto-reflections-printable" aria-label="우리 반 감사 인사 및 활동 소감">
        <div className="manitto-reflections-head">
          <div>
            <h3>우리 반 감사 인사 · 활동 소감 모아보기</h3>
            <p>
              정체 공개 후 학생들이 남긴 감사 편지와 마니또 활동 소감을 한눈에 확인하고 인쇄할 수 있어요.
              {reflections ? ` (감사 인사 ${submittedThanks}명 · 활동 소감 ${submittedReflections}명 작성)` : ""}
            </p>
          </div>
          <div className="action-row no-print">
            <button
              type="button"
              className="small outline"
              disabled={reflectionsLoading}
              onClick={() => void loadReflections(round.roundId)}
            >
              {reflectionsLoading ? "불러오는 중…" : "새로고침"}
            </button>
            <button
              type="button"
              className="small outline"
              disabled={!reflections || reflections.length === 0}
              onClick={printReflections}
            >
              소감·감사 인사 인쇄
            </button>
          </div>
        </div>
        {reflectionsError && (
          <div className="world-toast world-toast--error no-print" role="alert">
            <span>감사 인사·활동 소감을 불러오지 못했어요.</span>
            <button type="button" className="small outline" onClick={() => void loadReflections(round.roundId)}>
              다시 시도
            </button>
          </div>
        )}
        {reflectionsLoading && !reflections && <p role="status">학생들의 감사 인사와 소감을 불러오는 중이에요…</p>}
        {reflections && reflections.length === 0 && <p className="muted">참가 학생 기록이 없어요.</p>}
        {reflections && reflections.length > 0 && (
          <div className="manitto-reflection-grid">
            {reflections.map((item) => (
              <article key={item.studentUid} className="manitto-reflection-card">
                <div className="manitto-reflection-card__head">
                  <strong>{item.studentName}</strong>
                  <span className={`world-badge ${item.participationStatus === "stopped" ? "world-badge--urgent" : "world-badge--active"}`}>
                    {item.participationStatus === "stopped" ? "참여 중단" : `챙긴 친구: ${item.caredForName ?? "-"}`}
                  </span>
                </div>
                {item.participationStatus !== "stopped" && (
                  <p className="manitto-reflection-carer">
                    나를 챙긴 마니또: <strong>{item.carerName ?? "-"}</strong>
                  </p>
                )}
                <div className="manitto-reflection-quote">
                  <div className="manitto-reflection-quote__label">마니또에게 보낸 감사 인사</div>
                  <p className={item.thankYouText ? undefined : "is-empty"}>
                    {item.thankYouText ?? "아직 작성하지 않았어요."}
                  </p>
                </div>
                <div className="manitto-reflection-quote">
                  <div className="manitto-reflection-quote__label">이번 시즌 활동 소감</div>
                  <p className={item.reflectionText ? undefined : "is-empty"}>
                    {item.reflectionText ?? "아직 작성하지 않았어요."}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  const pageMeta: Record<TeacherRoundView, { title: string; subtitle: string; icon: "sprout" | "clipboard" | "envelope" | "book" }> = {
    overview: { title: "운영 요약", subtitle: "도움 요청과 쪽지 대화를 가장 먼저 확인하세요.", icon: "sprout" },
    rounds: { title: "시즌 설정", subtitle: "준비부터 공개까지 4단계로 간편하게 시즌을 운영해요.", icon: "clipboard" },
    status: { title: "상태 확인", subtitle: "학생별 미션·쪽지 대화와 도움 요청을 비공개로 확인해요.", icon: "envelope" },
    history: { title: "지난 활동", subtitle: "지난 시즌 소감을 돌아보고 설정을 복사해 다음 활동을 준비해요.", icon: "book" },
  };
  const activeMeta = pageMeta[view];

  return (
    <section className="panel round-panel">
      <div className="page-header">
        <div>
          <div className="manitto-title-row">
            <WorldPixelIcon name={activeMeta.icon} size="xs" />
            <h2 data-teacher-page-title tabIndex={-1}>{activeMeta.title}</h2>
          </div>
          <p>{activeMeta.subtitle}</p>
        </div>
        {view === "rounds" && (
          <div className="action-row">
            <button type="button" className="outline" onClick={() => chooseRound("", false, true)}>
              시즌 목록
            </button>
            <button type="button" className="primary-cta" onClick={() => chooseRound("", true, false)}>
              새 시즌 준비
            </button>
          </div>
        )}
      </div>

      {error && <p className="world-toast world-toast--error" role="alert">{error}</p>}
      {notice && <p className="world-toast world-toast--notice" role="status">{notice}</p>}

      {/* ===================== VIEW: OVERVIEW ===================== */}
      {view === "overview" && (
        <div className="manitto-stack">
          <div className={`season-status-banner${bannerRound ? " is-active" : " is-empty"}`}>
            <div>
              <div className="manitto-banner-head">
                <span className={`world-badge ${bannerRound ? "world-badge--active" : "world-badge--muted"}`}>
                  {bannerRound ? (roundStatusLabels[bannerRound.status] ?? bannerRound.status) : roundsLoading ? "시즌 확인 중" : "시즌 준비 필요"}
                </span>
                {bannerRound && (
                  <span className="world-badge world-badge--muted">
                    {koreaDay(new Date(bannerRound.startsAt))} ~ {koreaDay(new Date(bannerRound.endsAt))}
                  </span>
                )}
              </div>
              <h3>{bannerRound ? bannerRound.title : roundsLoading ? "시즌 정보를 확인하고 있어요…" : "현재 진행 중인 시즌이 없어요"}</h3>
              <p>
                {bannerRound
                  ? `참가 학생 ${bannerRound.participantCount}명 · 수업일 ${bannerRound.activityDates.length}일 운영`
                  : roundsLoading
                    ? "학급의 최근 활동 상태를 불러오고 있어요."
                    : "학생을 등록하고 새 시즌을 준비해 보세요."}
              </p>
            </div>
            {!roundsLoading && (
              <button
                type="button"
                className={bannerRound ? "outline" : "primary-cta"}
                onClick={() => {
                  if (bannerRound) chooseRound(bannerRound.roundId, false, false);
                  onNavigate("rounds");
                }}
              >
                {activeRound ? "진행 시즌 관리하기" : bannerRound ? "준비 중인 시즌 열기" : "새 시즌 준비하기"}
              </button>
            )}
          </div>

          {isOverdueActiveRound && activeRound && (
            <div className="manitto-alert-card manitto-alert-card--urgent">
              <div className="manitto-alert-card__body">
                <WorldPixelIcon name="clipboard" size="small" />
                <div className="manitto-alert-card__copy">
                  <strong>예정된 활동 종료일({koreaDay(new Date(activeRound.endsAt))})이 지났어요</strong>
                  <p>활동을 마치고 정체 공개 대기로 전환하면 새 미션·쪽지 제출이 마감됩니다.</p>
                </div>
              </div>
              <button
                type="button"
                className="primary-cta"
                disabled={busy}
                onClick={() => askAction("end", { roundId: activeRound.roundId })}
              >
                활동 종료하기 (공개 대기)
              </button>
            </div>
          )}

          {activeRound?.status === "reveal_pending" && (
            <div className="manitto-alert-card manitto-alert-card--info">
              <div className="manitto-alert-card__body">
                <WorldPixelIcon name="sprout" size="small" />
                <div className="manitto-alert-card__copy">
                  <strong>활동이 종료되어 친구 정체 공개 승인을 기다리고 있어요</strong>
                  <p>
                    {hasPendingSafetyForReveal
                      ? `미처리 도움 요청 ${summary?.helpCount ?? 0}건·검토 쪽지 ${summary?.pendingMessageCount ?? 0}건을 먼저 처리한 뒤 정체를 공개할 수 있어요.`
                      : "안전 확인이 끝났다면 바로 정체 공개를 승인해 학생들이 자신의 마니또를 확인하고 감사 인사를 남기게 해 주세요."}
                  </p>
                </div>
              </div>
              {hasPendingSafetyForReveal ? (
                <button type="button" className="outline" onClick={() => onNavigate("status", "help")}>
                  미처리 도움·쪽지 확인하기
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-cta"
                  disabled={busy}
                  onClick={() => askAction("reveal", { roundId: activeRound.roundId })}
                >
                  정체 공개 승인하기
                </button>
              )}
            </div>
          )}

          {overviewError ? (
            <div className="world-toast world-toast--error" role="alert">
              <span>현황을 불러오지 못했어요.</span>
              <button
                type="button"
                className="small outline"
                onClick={() => activeRound && void loadSummary(activeRound.roundId).catch(() => setOverviewError(true))}
              >
                다시 시도
              </button>
            </div>
          ) : activeRound && !summary ? (
            <p role="status">현황을 불러오는 중이에요…</p>
          ) : null}

          <div className="manitto-overview-grid">
            {/* 1. 도움 요청 */}
            <article className={`manitto-summary-card${(summary?.helpCount ?? 0) > 0 ? " manitto-summary-card--urgent" : ""}`}>
              <div className="manitto-summary-card__head">
                <div className="manitto-summary-card__title">
                  <span className="manitto-summary-card__icon">
                    <WorldPixelIcon name="bulletin" size="xs" />
                  </span>
                  <h3>도움 요청</h3>
                </div>
                <span className={`world-badge ${(summary?.helpCount ?? 0) > 0 ? "world-badge--urgent" : "world-badge--active"}`}>
                  {(summary?.helpCount ?? 0) > 0 ? `우선 처리 ${summary?.helpCount}건` : "대기 없음"}
                </span>
              </div>
              <div className="manitto-summary-card__body">
                <p className="manitto-summary-card__metric">
                  {!roundsLoading && !activeRound ? "0건" : summary ? `${summary.helpCount}건` : "확인 중"}
                </p>
                <p className="manitto-summary-card__desc">
                  학생이 보낸 불편·걱정과 신고 쪽지를 비공개로 확인하고 처리 내용을 기록해요.
                </p>
              </div>
              <div className="manitto-summary-card__footer">
                <button
                  type="button"
                  className={(summary?.helpCount ?? 0) > 0 ? "primary-cta" : "outline"}
                  onClick={() => onNavigate("status", "help")}
                >
                  도움 요청 확인
                </button>
              </div>
            </article>

            {/* 2. 쪽지 대화 모니터링 */}
            <article className="manitto-summary-card">
              <div className="manitto-summary-card__head">
                <div className="manitto-summary-card__title">
                  <span className="manitto-summary-card__icon">
                    <WorldPixelIcon name="envelope" size="xs" />
                  </span>
                  <h3>쪽지 대화 모니터링</h3>
                </div>
                <span className="world-badge world-badge--active">
                  {overviewMonitoredCount !== null ? `최근 ${overviewMonitoredCount}건` : "안전 모니터링"}
                </span>
              </div>
              <div className="manitto-summary-card__body">
                <p className="manitto-summary-card__metric">
                  {overviewMonitoredCount !== null ? `대화 ${overviewMonitoredCount}건` : "즉시 전달·감사 열람"}
                </p>
                <p className="manitto-summary-card__desc">
                  주고받은 쪽지 원문을 필요할 때 확인하고 문제가 있는 쪽지는 학생 화면에서 숨길 수 있어요.
                </p>
              </div>
              <div className="manitto-summary-card__footer">
                <button type="button" className="outline" onClick={() => onNavigate("status", "messages")}>
                  쪽지 대화 보기
                </button>
              </div>
            </article>

            {/* 3. 학생 활동 확인 */}
            <article className="manitto-summary-card">
              <div className="manitto-summary-card__head">
                <div className="manitto-summary-card__title">
                  <span className="manitto-summary-card__icon">
                    <WorldPixelIcon name="clipboard" size="xs" />
                  </span>
                  <h3>학생 활동 확인</h3>
                </div>
                <span className="world-badge world-badge--active">
                  참가 {summary?.participantCount ?? activeRound?.participantCount ?? 0}명
                </span>
              </div>
              <div className="manitto-summary-card__body">
                <p className="manitto-summary-card__metric">
                  참가 학생 {summary?.participantCount ?? activeRound?.participantCount ?? 0}명
                </p>
                <p className="manitto-summary-card__desc">
                  학생별 미션 진행과 2개 쪽지 대화방, 최근 입장 여부를 비공개로 살펴봐요.
                </p>
              </div>
              <div className="manitto-summary-card__footer">
                <button type="button" className="outline" onClick={() => onNavigate("status", "students")}>
                  학생 기록 보기
                </button>
              </div>
            </article>

            {/* 4. 시즌 일정 */}
            <article className="manitto-summary-card">
              <div className="manitto-summary-card__head">
                <div className="manitto-summary-card__title">
                  <span className="manitto-summary-card__icon">
                    <WorldPixelIcon name="book" size="xs" />
                  </span>
                  <h3>시즌 일정</h3>
                </div>
                <span className="world-badge world-badge--muted">
                  수업일 {summary?.activityDates.length ?? activeRound?.activityDates.length ?? 0}일
                </span>
              </div>
              <div className="manitto-summary-card__body">
                {(summary?.activityDates ?? activeRound?.activityDates ?? []).length > 0 ? (
                  <div className="date-chip-list">
                    {(summary?.activityDates ?? activeRound?.activityDates ?? []).map((d) => (
                      <span key={d} className="date-chip">{d}</span>
                    ))}
                  </div>
                ) : (
                  <p className="manitto-summary-card__desc">진행 중인 수업일 정보가 없어요.</p>
                )}
              </div>
              <div className="manitto-summary-card__footer">
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    if (bannerRound) chooseRound(bannerRound.roundId, false, false);
                    onNavigate("rounds");
                  }}
                >
                  시즌 설정 보기
                </button>
              </div>
            </article>
          </div>
        </div>
      )}

      {/* ===================== VIEW: ROUNDS LIST ===================== */}
      {view === "rounds" && !creating && !current && (
        <div className="round-list">
          {roundsError ? (
            <div className="world-toast world-toast--error" role="alert">
              <span>시즌 목록을 불러오지 못했어요.</span>
              <button type="button" className="small outline" onClick={() => void load().catch(() => setRoundsError(true))}>
                다시 시도
              </button>
            </div>
          ) : roundsLoading && rounds.length === 0 ? (
            <p role="status">시즌 목록을 불러오는 중이에요…</p>
          ) : rounds.length === 0 ? (
            <p className="muted">아직 시즌이 없어요. 오른쪽 상단의 ‘새 시즌 준비’를 눌러 첫 시즌을 만들어 보세요.</p>
          ) : (
            orderedRounds.map((round) => (
              <button key={round.roundId} type="button" onClick={() => chooseRound(round.roundId, false, false)}>
                <div className="manitto-round-row-copy">
                  <strong>{round.title}</strong>
                  <small>
                    {koreaDay(new Date(round.startsAt))} ~ {koreaDay(new Date(round.endsAt))} · 참가 {round.participantCount}명 · 수업일 {round.activityDates.length}일
                  </small>
                </div>
                <span className={`world-badge ${["active", "reveal_pending"].includes(round.status) ? "world-badge--active" : "world-badge--muted"}`}>
                  {roundStatusLabels[round.status] ?? round.status}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* ===================== VIEW: ROUNDS 4-STEP WIZARD ===================== */}
      {view === "rounds" && creating && (!current || ["draft", "ready"].includes(current.status)) && (
        <form
          className="teacher-page-form"
          onSubmit={(event) => {
            if (step === 4) void saveRound(event);
            else {
              event.preventDefault();
              nextStep();
            }
          }}
        >
          <div className="manitto-wizard-meta">
            <span className={`world-badge ${dirty || !current ? "world-badge--muted" : "world-badge--active"}`}>
              {dirty || !current ? "준비 내용: 아직 저장 전" : "저장된 초안 수정 중"}
            </span>
            <span className="field-help">단계 번호를 눌러 원하는 항목으로 바로 이동할 수 있어요.</span>
          </div>

          <ol className="round-nav" aria-label="시즌 준비 4단계">
            {wizardSteps.map((item) => {
              const isCurrent = step === item.num;
              const isDone =
                (item.num === 1 && step1Valid && step !== 1)
                || (item.num === 2 && step2Valid && step !== 2)
                || (item.num === 3 && step3Valid && step !== 3)
                || (item.num === 4 && allWizardValid && step !== 4);
              return (
                <li key={item.num}>
                  <button
                    type="button"
                    className={`manitto-step-btn${isDone ? " is-completed" : ""}`}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(item.num)}
                  >
                    <span className="manitto-step-num" aria-hidden="true">
                      {isDone ? "✓" : item.num}
                    </span>
                    <span className="manitto-step-label">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="manitto-wizard-body">
            {/* Step 1: 일정·기본 */}
            {step === 1 && (
              <>
                <h3>1. 일정·기본 정보</h3>
                <label>
                  활동 주제
                  <input
                    required
                    maxLength={60}
                    value={title}
                    placeholder="예: 2학기 따뜻한 마니또"
                    aria-invalid={!!stepError && !title.trim()}
                    aria-describedby={stepError ? "round-step-error" : undefined}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      markChanged();
                    }}
                  />
                </label>
                <div className="form-grid">
                  <label>
                    시작일
                    <input
                      required
                      type="date"
                      value={start}
                      onChange={(event) => {
                        const next = event.target.value;
                        const nextEnd = end < next ? addDays(next, 4) : end;
                        setStart(next);
                        setEnd(nextEnd);
                        setDates(schoolDays(next, nextEnd).join(", "));
                        markChanged();
                      }}
                    />
                  </label>
                  <label>
                    종료일
                    <input
                      required
                      type="date"
                      min={start}
                      value={end}
                      onChange={(event) => {
                        const next = event.target.value;
                        setEnd(next);
                        setDates(schoolDays(start, next).join(", "));
                        markChanged();
                      }}
                    />
                  </label>
                </div>
                <div className="season-presets" role="group" aria-label="시즌 기간 빠른 선택">
                  <span>시작일 포함 빠른 선택</span>
                  {[5, 10, 15, 20].map((days) => (
                    <button
                      key={days}
                      type="button"
                      className={end === addDays(start, days - 1) ? "small" : "small outline"}
                      aria-pressed={end === addDays(start, days - 1)}
                      disabled={!start}
                      onClick={() => {
                        const next = addDays(start, days - 1);
                        setEnd(next);
                        setDates(schoolDays(start, next).join(", "));
                        markChanged();
                      }}
                    >
                      {days}일
                    </button>
                  ))}
                </div>
                <div>
                  <p className="field-help">
                    선택한 기간의 평일 <strong>{selectedDates.length}일</strong>을 활동일로 사용해요. (수업일 3~20일 권장)
                  </p>
                  {selectedDates.length > 0 && (
                    <div className="date-chip-list">
                      {selectedDates.map((d) => (
                        <span key={d} className="date-chip">{d}</span>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Step 2: 참가자·제외 */}
            {step === 2 && (
              effectiveMembers.length === 0 ? (
                <div className="roster-onboarding-section">
                  <h3>2. 학생 명단 등록</h3>
                  <p className="field-help">
                    새 시즌을 시작하기 위해 우리 반 학생 명단을 등록해 주세요. 엑셀, PDF, 한글 파일 또는 명단 텍스트를 넣으면 이름을 자동으로 찾아 즉시 등록해요.
                  </p>
                  {onRegisterStudents && (
                    <StudentRosterImporter
                      busy={busy}
                      onRegister={async (names) => {
                        await onRegisterStudents(names);
                        markChanged();
                      }}
                    />
                  )}
                </div>
              ) : (
                <>
                  <div className="manitto-section-bar">
                    <div>
                      <h3>2. 참가자와 필수 제외 관계</h3>
                      <p className="field-help">
                        {participants.length}명 선택 · {effectiveMembers.length - participants.length}명 미선택 (4~40명)
                      </p>
                    </div>
                    {onRegisterStudents && (
                      <button
                        type="button"
                        className="small outline"
                        onClick={() => setShowImporter((v) => !v)}
                      >
                        {showImporter ? "명단 추가 닫기" : "학생 명단 추가 / 가져오기"}
                      </button>
                    )}
                  </div>

                  {showImporter && onRegisterStudents && (
                    <StudentRosterImporter
                      busy={busy}
                      onCancel={() => setShowImporter(false)}
                      onRegister={async (names) => {
                        await onRegisterStudents(names);
                        setShowImporter(false);
                        markChanged();
                      }}
                    />
                  )}

                  <div className="manitto-filter-bar">
                    <label className="manitto-search-field">
                      <span className="sr-only">참가 학생 검색</span>
                      <input
                        type="search"
                        value={memberSearch}
                        onChange={(event) => setMemberSearch(event.target.value)}
                        placeholder="표시 이름 검색"
                        aria-label="참가 학생 검색"
                      />
                    </label>
                    <div className="action-row">
                      <button
                        type="button"
                        className="small outline"
                        onClick={() => {
                          setParticipants(effectiveMembers.filter((m) => m.accessStatus === "active").map((m) => m.studentUid));
                          markChanged();
                        }}
                      >
                        입장 가능 전체 선택
                      </button>
                      <button
                        type="button"
                        className="small outline"
                        onClick={() => {
                          setParticipants([]);
                          setExcludedPairs([]);
                          markChanged();
                        }}
                      >
                        선택 해제
                      </button>
                    </div>
                  </div>

                  <fieldset className="manitto-fieldset" aria-describedby={stepError ? "round-step-error" : undefined}>
                    <legend>참가 학생 ({participants.length}명)</legend>
                    <div className="participant-grid">
                      {effectiveMembers
                        .filter((m) => m.displayName.includes(memberSearch.trim()))
                        .map((m) => (
                          <CheckboxRow
                            key={m.studentUid}
                            checked={participants.includes(m.studentUid)}
                            disabled={m.accessStatus !== "active"}
                            onChange={(checked) => {
                              setParticipants((old) => (checked ? [...old, m.studentUid] : old.filter((id) => id !== m.studentUid)));
                              setExcludedPairs((old) => old.filter((p) => checked || (p.a !== m.studentUid && p.b !== m.studentUid)));
                              markChanged();
                            }}
                          >
                            {m.displayName}
                            {m.accessStatus !== "active" ? " · 입장 제한" : ""}
                          </CheckboxRow>
                        ))}
                    </div>
                  </fieldset>

                  <fieldset className="manitto-fieldset">
                    <legend>필수 제외 관계 · {excludedPairs.length}쌍</legend>
                    <p className="field-help">서로 배정되지 않아야 할 두 학생을 선택해 주세요. 양방향으로 적용됩니다.</p>
                    <div className="action-row">
                      <select aria-label="첫 번째 참가자" value={pairA} onChange={(e) => setPairA(e.target.value)}>
                        <option value="">첫 번째 학생</option>
                        {effectiveMembers
                          .filter((m) => participants.includes(m.studentUid))
                          .map((m) => (
                            <option key={m.studentUid} value={m.studentUid}>{m.displayName}</option>
                          ))}
                      </select>
                      <select aria-label="두 번째 참가자" value={pairB} onChange={(e) => setPairB(e.target.value)}>
                        <option value="">두 번째 학생</option>
                        {effectiveMembers
                          .filter((m) => participants.includes(m.studentUid))
                          .map((m) => (
                            <option key={m.studentUid} value={m.studentUid}>{m.displayName}</option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="small outline"
                        disabled={!pairA || !pairB || pairA === pairB}
                        onClick={() => {
                          if (!excludedPairs.some((p) => [p.a, p.b].includes(pairA) && [p.a, p.b].includes(pairB))) {
                            setExcludedPairs((old) => [...old, { a: pairA, b: pairB }]);
                            markChanged();
                          }
                          setPairA("");
                          setPairB("");
                        }}
                      >
                        제외 추가
                      </button>
                    </div>
                    {excludedPairs.length > 0 && (
                      <ul className="manitto-exclusion-list">
                        {excludedPairs.map((p) => (
                          <li key={`${p.a}_${p.b}`} className="manitto-exclusion-chip">
                            <span>
                              {effectiveMembers.find((m) => m.studentUid === p.a)?.displayName} ↔{" "}
                              {effectiveMembers.find((m) => m.studentUid === p.b)?.displayName}
                            </span>
                            <button
                              type="button"
                              className="chip-close"
                              aria-label="제외 관계 제거"
                              onClick={() => {
                                setExcludedPairs((old) => old.filter((pair) => pair !== p));
                                markChanged();
                              }}
                            >
                              ✕
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </fieldset>
                </>
              )
            )}

            {/* Step 3: 미션 선택 */}
            {step === 3 && (
              <>
                <div className="manitto-section-bar">
                  <div>
                    <h3>3. 미션 선택</h3>
                    <p className="field-help">
                      기간 안에 할 미션을 원하는 만큼 골라 주세요. 학생은 원하는 순서로 진행하거나 쉬어 갈 수 있어요.
                    </p>
                  </div>
                  <span className={`world-badge ${missionIds.length > 0 ? "world-badge--active" : "world-badge--muted"}`}>
                    선택 {missionIds.length}개
                  </span>
                </div>

                {catalogError && (
                  <div className="world-toast world-toast--error" role="alert">
                    <span>미션 목록을 불러오지 못했어요.</span>
                    <button type="button" className="small outline" onClick={() => void loadCatalog()}>
                      다시 시도
                    </button>
                  </div>
                )}

                <div className="manitto-mission-toolbar">
                  <label className="manitto-mission-search">
                    <span className="sr-only">미션 검색</span>
                    <input
                      type="search"
                      value={missionSearch}
                      onChange={(event) => setMissionSearch(event.target.value)}
                      placeholder="미션 문구 검색 (예: 인사, 칭찬, 정리)"
                      aria-label="미션 검색"
                    />
                  </label>
                  <div className="manitto-mission-actions">
                    <button
                      type="button"
                      className="small outline"
                      disabled={catalog.length === 0}
                      onClick={applyRecommendedMissions}
                    >
                      추천 10개 자동 선택
                    </button>
                    {missionIds.length > 0 && (
                      <button
                        type="button"
                        className="small outline"
                        onClick={() => {
                          setMissionIds([]);
                          markChanged();
                        }}
                      >
                        선택 초기화
                      </button>
                    )}
                  </div>
                </div>

                {missionCategoryNames.map((category) => {
                  const keyword = missionSearch.trim().toLowerCase();
                  const allInCategory = catalog.filter((mission) => mission.category === category);
                  const visibleInCategory = keyword
                    ? allInCategory.filter((mission) => mission.text.toLowerCase().includes(keyword))
                    : allInCategory;
                  if (visibleInCategory.length === 0) return null;
                  const selectedInCategory = visibleInCategory.filter((m) => missionIds.includes(m.missionId)).length;
                  const allVisibleSelected = selectedInCategory === visibleInCategory.length;

                  return (
                    <section className="mission-category" key={category} aria-label={category}>
                      <div className="manitto-category-head">
                        <h4>
                          {category}
                          <span className="world-badge world-badge--muted">
                            {selectedInCategory} / {visibleInCategory.length}개
                          </span>
                        </h4>
                        <button
                          type="button"
                          className="small outline"
                          onClick={() => {
                            const visibleIds = visibleInCategory.map((m) => m.missionId);
                            if (allVisibleSelected) {
                              setMissionIds((old) => old.filter((id) => !visibleIds.includes(id)));
                            } else {
                              setMissionIds((old) => Array.from(new Set([...old, ...visibleIds])));
                            }
                            markChanged();
                          }}
                        >
                          {allVisibleSelected ? "이 영역 해제" : "이 영역 전체 선택"}
                        </button>
                      </div>
                      <div className="mission-grid">
                        {visibleInCategory.map((m) => {
                          const isCustom = m.missionId.startsWith("custom_");
                          const isEditing = editingMissionId === m.missionId;
                          if (isCustom && isEditing) {
                            return (
                              <div key={m.missionId} className="manitto-custom-mission-edit">
                                <label>
                                  우리 반 미션 수정
                                  <input
                                    maxLength={100}
                                    value={editingMissionText}
                                    onChange={(e) => setEditingMissionText(e.target.value)}
                                  />
                                </label>
                                <div className="action-row">
                                  <button
                                    type="button"
                                    className="small"
                                    disabled={busy || !editingMissionText.trim()}
                                    onClick={() => void saveCustomMissionEdit(m.missionId)}
                                  >
                                    저장
                                  </button>
                                  <button
                                    type="button"
                                    className="small outline"
                                    disabled={busy}
                                    onClick={() => {
                                      setEditingMissionId(null);
                                      setEditingMissionText("");
                                    }}
                                  >
                                    취소
                                  </button>
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div key={m.missionId} className={isCustom ? "manitto-custom-mission-item" : undefined}>
                              <CheckboxRow
                                checked={missionIds.includes(m.missionId)}
                                onChange={(checked) => {
                                  setMissionIds((old) => (checked ? [...old, m.missionId] : old.filter((id) => id !== m.missionId)));
                                  markChanged();
                                }}
                              >
                                {m.text}
                              </CheckboxRow>
                              {isCustom && (
                                <div className="action-row">
                                  <button
                                    type="button"
                                    className="small outline"
                                    disabled={busy}
                                    onClick={() => {
                                      setEditingMissionId(m.missionId);
                                      setEditingMissionText(m.text);
                                    }}
                                  >
                                    문구 수정
                                  </button>
                                  <button
                                    type="button"
                                    className="small danger outline"
                                    disabled={busy}
                                    onClick={() => setDeletingMission(m)}
                                  >
                                    삭제
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}

                <div className="custom-mission-form">
                  <h4>우리 반 미션 추가</h4>
                  <p className="field-help">
                    학교에서 돈 없이 안전하게 할 수 있는 행동을 적어 주세요. 외모·성적·신체 접촉·구매·개인정보 질문은 제외해 주세요.
                  </p>
                  <div className="manitto-custom-mission-row">
                    <label>
                      새 미션 내용
                      <input
                        maxLength={100}
                        value={customMission}
                        onChange={(event) => setCustomMission(event.target.value)}
                        placeholder="예: 친구의 의견을 끝까지 들어주기"
                      />
                    </label>
                    <button
                      type="button"
                      className="outline"
                      disabled={busy || !customMission.trim()}
                      onClick={() => void addCustomMission()}
                    >
                      미션 추가
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Step 4: 확인·시작 */}
            {step === 4 && (
              <>
                <h3>4. 준비 내용 확인 및 시작</h3>
                <p className="field-help">
                  모든 조건을 확인한 뒤 초안으로 저장하거나 바로 비밀친구 매칭을 시작할 수 있어요.
                </p>

                <div className="manitto-checklist" aria-label="서버 시작 조건 확인">
                  <div className={`manitto-check-item ${step1Valid ? "is-ok" : "is-missing"}`}>
                    <span>1. 주제·수업일 ({selectedDates.length}일)</span>
                    {step1Valid ? (
                      <span className="world-badge world-badge--active">준비 완료</span>
                    ) : (
                      <button type="button" className="small outline" onClick={() => goToStep(1)}>수정</button>
                    )}
                  </div>
                  <div className={`manitto-check-item ${step2Valid ? "is-ok" : "is-missing"}`}>
                    <span>2. 참가 학생 ({participants.length}명)</span>
                    {step2Valid ? (
                      <span className="world-badge world-badge--active">준비 완료</span>
                    ) : (
                      <button type="button" className="small outline" onClick={() => goToStep(2)}>수정</button>
                    )}
                  </div>
                  <div className={`manitto-check-item ${step3Valid ? "is-ok" : "is-missing"}`}>
                    <span>3. 선택 미션 ({missionIds.length}개)</span>
                    {step3Valid ? (
                      <span className="world-badge world-badge--active">준비 완료</span>
                    ) : (
                      <button type="button" className="small outline" onClick={() => goToStep(3)}>수정</button>
                    )}
                  </div>
                  <div className="manitto-check-item is-ok">
                    <span>4. 쪽지·안전 정책</span>
                    <span className="world-badge world-badge--active">자동 적용</span>
                  </div>
                </div>

                <dl className="review-summary">
                  <div>
                    <dt>활동 주제</dt>
                    <dd>{title.trim() || "미입력"}</dd>
                  </div>
                  <div>
                    <dt>운영 기간</dt>
                    <dd>{start} ~ {end} (평일 {selectedDates.length}일)</dd>
                  </div>
                  <div>
                    <dt>참가 학생</dt>
                    <dd>{participants.length}명 (필수 제외 {excludedPairs.length}쌍)</dd>
                  </div>
                  <div>
                    <dt>쪽지 및 안전 모니터링</dt>
                    <dd>자유 쪽지·익명 답장 즉시 전달 (1일 10건, 200자 이내) · 교사 대화 모니터링·숨김 자동 적용</dd>
                  </div>
                  <div>
                    <dt>선택한 미션 ({missionIds.length}개)</dt>
                    <dd>
                      {missionIds.length === 0 ? (
                        "선택한 미션이 없어요."
                      ) : (
                        <ol className="mission-review-list">
                          {missionIds.map((id) => (
                            <li key={id}>{catalog.find((mission) => mission.missionId === id)?.text ?? "미션 확인 필요"}</li>
                          ))}
                        </ol>
                      )}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </div>

          {stepError && <p id="round-step-error" className="world-toast world-toast--error" role="alert">{stepError}</p>}

          <div className="manitto-wizard-footer">
            <div className="action-row">
              {step > 1 && (
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    setStep((value) => value - 1);
                    setError("");
                    setStepError("");
                  }}
                >
                  이전 단계
                </button>
              )}
            </div>
            <div className="action-row">
              {step < 4 ? (
                <button
                  type="button"
                  className="primary-cta"
                  onClick={(event) => {
                    event.preventDefault();
                    nextStep();
                  }}
                >
                  다음 단계
                </button>
              ) : (
                <>
                  <button type="submit" className="outline" disabled={busy || catalogError || !allWizardValid}>
                    {busy ? "저장 중…" : "초안만 저장"}
                  </button>
                  <button
                    type="button"
                    className="primary-cta"
                    disabled={busy || catalogError || !allWizardValid}
                    onClick={() => setConfirmSaveAndStart(true)}
                  >
                    저장하고 시즌 시작
                  </button>
                </>
              )}
            </div>
          </div>
        </form>
      )}

      {/* ===================== VIEW: ROUND DETAIL ===================== */}
      {view === "rounds" && current && !creating && (() => {
        const currentStartDay = koreaDay(new Date(current.startsAt));
        const currentEndDay = koreaDay(new Date(current.endsAt));
        const minExtendDay = addDays(currentEndDay, 1);
        const maxExtendDay = addDays(currentStartDay, 29);
        const effectiveExtendEnd = extendEnd && extendEnd >= minExtendDay ? extendEnd : minExtendDay;
        const extendedDates = computeExtendedDates(current.activityDates, currentEndDay, effectiveExtendEnd);
        const existingDateSet = new Set(current.activityDates);
        const canExtend = effectiveExtendEnd >= minExtendDay
          && effectiveExtendEnd <= maxExtendDay
          && extendedDates.length >= 3
          && extendedDates.length <= 20;

        return (
          <div className="manitto-stack">
            <div className="season-status-banner is-active">
              <div>
                <div className="manitto-banner-head">
                  <span className="world-badge world-badge--active">
                    {roundStatusLabels[current.status] ?? current.status}
                  </span>
                </div>
                <h3>{current.title}</h3>
                <p>
                  {currentStartDay} ~ {currentEndDay} · 참가 {current.participantCount}명 · 수업일 {current.activityDates.length}일
                </p>
              </div>
              <div className="action-row">
                {["draft", "ready"].includes(current.status) && (
                  <button type="button" className="outline" onClick={() => setCreating(true)}>
                    준비 내용 수정
                  </button>
                )}
                {["active", "paused", "reveal_pending", "revealed", "archived"].includes(current.status) && (
                  <button type="button" className="outline" onClick={() => onNavigate("assignments")}>
                    학생별 배정 확인
                  </button>
                )}
              </div>
            </div>

            <div className="round-lifecycle-box">
              <div className="manitto-lifecycle-head">
                <strong>시즌 진행 관리</strong>
                <span className="field-help">진행 상태 변경과 중단·삭제를 구분해 안전하게 관리해요.</span>
              </div>

              <div className="manitto-lifecycle-main">
                {["draft", "ready"].includes(current.status) && (
                  <button type="button" className="primary-cta" disabled={busy} onClick={() => askAction("start")}>
                    매칭하고 시작
                  </button>
                )}
                {current.status === "active" && (
                  <>
                    <button type="button" className="outline" disabled={busy} onClick={() => void action("pause")}>
                      시즌 일시정지
                    </button>
                    <button type="button" className="primary-cta" disabled={busy} onClick={() => askAction("end")}>
                      활동 종료 (공개 대기)
                    </button>
                  </>
                )}
                {current.status === "paused" && (
                  <>
                    <button type="button" className="primary-cta" disabled={busy} onClick={() => void action("resume")}>
                      활동 재개
                    </button>
                    <button type="button" className="outline" disabled={busy} onClick={() => askAction("end")}>
                      활동 종료 (공개 대기)
                    </button>
                  </>
                )}
                {current.status === "reveal_pending" && (
                  <button type="button" className="primary-cta" disabled={busy} onClick={() => askAction("reveal")}>
                    정체 공개 승인
                  </button>
                )}
                {["revealed", "cancelled"].includes(current.status) && (
                  <button type="button" className="primary-cta" disabled={busy} onClick={() => void action("archive")}>
                    보관하고 다음 시즌 준비
                  </button>
                )}
              </div>

              <div className="manitto-lifecycle-danger">
                <span className="manitto-lifecycle-danger-label">중단 및 삭제</span>
                <div className="manitto-lifecycle-danger-actions">
                  {["draft", "ready", "active", "paused"].includes(current.status) && (
                    <button type="button" className="danger outline" disabled={busy} onClick={() => askAction("cancel")}>
                      시즌 취소
                    </button>
                  )}
                  <button type="button" className="danger" disabled={busy} onClick={() => askAction("delete")}>
                    {["active", "paused", "reveal_pending"].includes(current.status) ? "시즌 중지 및 삭제" : "시즌 삭제"}
                  </button>
                </div>
              </div>
            </div>

            {current.status === "paused" && (
              <div className="manitto-extend-box">
                <h3>일시정지 중 기간 연장</h3>
                <p className="field-help">
                  새 종료일을 선택하면 기존 수업일({current.activityDates.length}일)을 유지한 채 이후 평일 수업일을 자동으로 추가해요. (전체 기간 30일·수업일 최대 20일 이내)
                </p>
                <div className="manitto-extend-row">
                  <label>
                    새 종료일
                    <input
                      type="date"
                      min={minExtendDay}
                      max={maxExtendDay}
                      value={effectiveExtendEnd}
                      onChange={(e) => setExtendEnd(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="primary-cta"
                    disabled={busy || !canExtend}
                    onClick={() => void extendPausedRound(current, effectiveExtendEnd, extendedDates)}
                  >
                    기간 연장 적용
                  </button>
                </div>
                <div>
                  <p className="field-help">
                    연장 후 활동일: 총 <strong>{extendedDates.length}일</strong> (기존 {current.activityDates.length}일 유지 · 신규 {Math.max(0, extendedDates.length - current.activityDates.length)}일 추가)
                  </p>
                  <div className="date-chip-list">
                    {extendedDates.map((day) => (
                      <span
                        key={day}
                        className={`date-chip${existingDateSet.has(day) ? "" : " date-chip--new"}`}
                      >
                        {day}
                        {!existingDateSet.has(day) ? " (추가)" : ""}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {current.status === "reveal_pending" && summary && summary.helpCount + summary.pendingMessageCount > 0 && (
              <div className="world-toast world-toast--error" role="alert">
                <span>
                  도움 요청 {summary.helpCount}건과 검토할 쪽지 {summary.pendingMessageCount}건을 처리한 뒤 공개해 주세요.
                </span>
                <button type="button" className="small outline" onClick={() => onNavigate("status", "help")}>
                  상태 확인으로
                </button>
              </div>
            )}

            {renderReflectionsCard(current)}

            <TeacherCommunity
              key={current.roundId}
              classId={classId}
              roundId={current.roundId}
              roundStatus={current.status}
              previewMode={isPreview}
            />
          </div>
        );
      })()}

      {/* ===================== VIEW: STATUS & MONITORING ===================== */}
      {view === "status" && (
        <div className="teacher-status-layout">
          {!current ? (
            roundsLoading ? (
              <p role="status">시즌 상태를 확인하고 있어요…</p>
            ) : (
              <p className="muted">진행 중인 활동이 없어요. 지난 시즌은 지난 활동에서 확인해 주세요.</p>
            )
          ) : (
            <>
              <div className="status-round-context">
                <div className="manitto-banner-head">
                  <span className="world-badge world-badge--active">
                    {roundStatusLabels[current.status] ?? current.status}
                  </span>
                  <strong>{current.title}</strong>
                </div>
                <span className="field-help">참가 {current.participantCount}명 · 수업일 {current.activityDates.length}일</span>
              </div>

              <nav className="teacher-status-nav segmented-track" aria-label="상태 확인 업무">
                {(
                  [
                    ["students", "학생 기록"],
                    ["help", `도움 요청${overview?.helps.length ? ` · ${overview.helps.length}건` : ""}`],
                    ["messages", `쪽지 관리${monitoredMessages.length ? ` · ${monitoredMessages.length}건` : ""}`],
                    ["access", "접속 지원"],
                  ] as const
                ).map(([section, label]) => (
                  <button
                    key={section}
                    type="button"
                    aria-pressed={statusSection === section}
                    onClick={() => chooseStatusSection(section)}
                  >
                    {label}
                  </button>
                ))}
              </nav>

              <div className="status-section-head">
                <h3 className="status-section-title" ref={statusHeading} tabIndex={-1}>
                  {statusSection === "students"
                    ? "학생별 미션·쪽지 기록"
                    : statusSection === "help"
                      ? "도움 요청"
                      : statusSection === "messages"
                        ? "쪽지 대화 모니터링"
                        : "접속·활동 지원"}
                </h3>
                {statusSection !== "students" && (
                  <button
                    type="button"
                    className="small outline status-refresh"
                    disabled={busy}
                    onClick={() => {
                      void loadOverview(current.roundId).catch(() => setOverviewError(true));
                      if (statusSection === "messages") void loadMonitoredMessages(current.roundId);
                    }}
                  >
                    목록 새로고침
                  </button>
                )}
              </div>

              {statusSection === "students" && (
                <TeacherStudentStatus
                  classId={classId}
                  roundId={current.roundId}
                  previewMode={isPreview}
                  previewMembers={effectiveMembers}
                  accessMap={studentAccessMap}
                  helpStudentNames={helpStudentNames}
                />
              )}

              {statusSection !== "students" && (
                <>
                  {overviewError && <p className="world-toast world-toast--error" role="alert">목록을 불러오지 못했어요. 다시 시도해 주세요.</p>}
                  {!overview && !overviewError && <p role="status">도움·쪽지 목록을 불러오는 중이에요…</p>}

                  {overview && (
                    <>
                      {/* Help Tab */}
                      {statusSection === "help" && (
                        <div className="manitto-stack">
                          <p className="field-help">
                            학생이 직접 전한 불편·걱정이에요. 내용을 확인한 뒤 처리 내용을 자세히 기록해 주세요.
                          </p>
                          <div className="manitto-section-bar">
                            <h4 id="teacher-help-requests">대기 중인 요청 · {overview.helps.length}건</h4>
                            <span className={`world-badge ${overview.helps.length > 0 ? "world-badge--urgent" : "world-badge--active"}`}>
                              {overview.helps.length > 0 ? "처리 필요" : "모두 처리됨"}
                            </span>
                          </div>
                          {overview.helps.length === 0 ? (
                            <p className="muted">대기 중인 도움 요청이 없어요.</p>
                          ) : (
                            overview.helps.map((h) => {
                              const isOpen = openHelpId === h.helpId;
                              const linkedMsg = h.messageId ? safetyMessages[h.messageId] : undefined;
                              const isRevealing = Boolean(h.messageId && revealingIds[h.messageId]);
                              return (
                                <article className="review-card manitto-help-card" key={h.helpId}>
                                  <div className="manitto-help-head">
                                    <div className="manitto-banner-head">
                                      <strong>{h.studentName}</strong>
                                      <span className="world-badge world-badge--urgent">
                                        {helpCategoryLabels[h.category] ?? h.category}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      className="small outline"
                                      onClick={() => {
                                        setOpenHelpId((old) => (old === h.helpId ? null : h.helpId));
                                        setOpenReviewMessageId(null);
                                      }}
                                    >
                                      {isOpen ? "내용 닫기" : "내용 확인 및 처리"}
                                    </button>
                                  </div>
                                  {isOpen && (
                                    <div className="manitto-stack">
                                      <p className="manitto-help-note">{h.note}</p>
                                      {h.messageId && (
                                        <div className="manitto-stack">
                                          <div className="action-row">
                                            <button
                                              type="button"
                                              className="small outline"
                                              disabled={isRevealing}
                                              onClick={() =>
                                                linkedMsg
                                                  ? setSafetyMessages((old) => {
                                                    const next = { ...old };
                                                    delete next[h.messageId!];
                                                    return next;
                                                  })
                                                  : void inspectMessage(h.messageId!)
                                              }
                                            >
                                              {isRevealing ? "원문 불러오는 중…" : linkedMsg ? "신고 쪽지 원문 닫기" : "신고 쪽지 원문 확인"}
                                            </button>
                                          </div>
                                          {linkedMsg && (
                                            <p className="safety-secret">
                                              <strong>발신 {linkedMsg.senderName} → 수신 {linkedMsg.receiverName}</strong>
                                              {"\n"}
                                              {linkedMsg.text}
                                            </p>
                                          )}
                                        </div>
                                      )}
                                      <div className="manitto-help-form">
                                        <label htmlFor={`help-res-${h.helpId}`}>
                                          처리 내용 기록
                                          <textarea
                                            id={`help-res-${h.helpId}`}
                                            rows={3}
                                            value={resolution[h.helpId] ?? ""}
                                            placeholder="학생과 나눈 지도 내용이나 조치 결과를 기록해 주세요."
                                            onChange={(e) =>
                                              setResolution((old) => ({ ...old, [h.helpId]: e.target.value }))
                                            }
                                          />
                                        </label>
                                        <div className="action-row">
                                          <button
                                            type="button"
                                            className="primary-cta"
                                            disabled={busy || !resolution[h.helpId]?.trim()}
                                            onClick={() => void resolve(h.helpId)}
                                          >
                                            처리 완료 기록
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </article>
                              );
                            })
                          )}

                          {resolvedHelps.length > 0 && (
                            <div className="manitto-stack">
                              <h4>처리 완료된 요청 · {resolvedHelps.length}건</h4>
                              {resolvedHelps.map((h) => (
                                <article className="review-card manitto-help-card is-resolved" key={h.helpId}>
                                  <div className="manitto-help-head">
                                    <div className="manitto-banner-head">
                                      <strong>{h.studentName}</strong>
                                      <span className="world-badge world-badge--muted">
                                        {helpCategoryLabels[h.category] ?? h.category}
                                      </span>
                                      <span className="world-badge world-badge--active">처리 완료 · {h.resolvedAt}</span>
                                    </div>
                                  </div>
                                  <p className="field-help">학생 요청: {h.note}</p>
                                  <p className="manitto-help-note">선생님 조치: {h.resolution}</p>
                                </article>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Messages Tab */}
                      {statusSection === "messages" && (
                        <div className="manitto-stack">
                          {/* Only show legacy pending queue when items actually exist */}
                          {overview.pendingMessages.length > 0 && (
                            <div className="manitto-stack">
                              <div className="manitto-section-bar">
                                <h4>이전 방식 검토 대기 · {overview.pendingMessages.length}건</h4>
                                <span className="world-badge world-badge--urgent">검토 필요</span>
                              </div>
                              {overview.pendingMessages.map((m, index) => (
                                <div className="review-card" key={m.messageId}>
                                  <div className="manitto-help-head">
                                    <strong>검토할 쪽지 {index + 1}</strong>
                                    <button
                                      type="button"
                                      className="small outline"
                                      onClick={() => {
                                        setOpenReviewMessageId((old) => (old === m.messageId ? null : m.messageId));
                                        setOpenHelpId(null);
                                      }}
                                    >
                                      {openReviewMessageId === m.messageId ? "원문 닫기" : "원문 확인"}
                                    </button>
                                  </div>
                                  {openReviewMessageId === m.messageId && (
                                    <div className="manitto-stack">
                                      <p className="field-help">{m.senderName} → {m.receiverName}</p>
                                      <p className="safety-secret">{m.text}</p>
                                      <div className="action-row">
                                        <button type="button" className="primary-cta" disabled={busy} onClick={() => void review(m.messageId, "approve")}>
                                          승인
                                        </button>
                                        <button type="button" className="danger outline" disabled={busy} onClick={() => void review(m.messageId, "reject")}>
                                          반려
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          <p className="field-help" id="teacher-mail-monitoring">
                            배정된 친구 사이의 쪽지와 답장을 최신순으로 확인해요. 원문은 열 때마다 안전 열람 기록이 남습니다.
                          </p>
                          {messageListError && (
                            <p className="world-toast world-toast--error" role="alert">
                              쪽지 목록을 불러오지 못했어요. 새로고침을 눌러 다시 시도해 주세요.
                            </p>
                          )}
                          {monitoredMessages.length === 0 && !messageListError ? (
                            <p className="muted">아직 주고받은 쪽지가 없어요.</p>
                          ) : (
                            <div className="monitored-list">
                              {monitoredMessages.map((item) => {
                                const revealed = safetyMessages[item.messageId];
                                const isRevealing = Boolean(revealingIds[item.messageId]);
                                return (
                                  <div className="review-card" key={item.messageId}>
                                    <div className="monitored-heading">
                                      <strong>{item.senderName} → {item.receiverName}</strong>
                                      <div className="manitto-banner-head">
                                        <span className="world-badge world-badge--muted">
                                          {item.date} · {item.replyToMessageId ? "답장" : "첫 쪽지"}
                                        </span>
                                        <span className={`world-badge ${item.status === "moderated" ? "world-badge--urgent" : "world-badge--active"}`}>
                                          {item.status === "moderated" ? "교사가 숨김" : item.status === "pending" ? "검토 대기" : "전달됨"}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="action-row">
                                      <button
                                        type="button"
                                        className="small outline"
                                        disabled={isRevealing}
                                        onClick={() =>
                                          revealed
                                            ? setSafetyMessages((old) => {
                                              const next = { ...old };
                                              delete next[item.messageId];
                                              return next;
                                            })
                                            : void inspectMessage(item.messageId)
                                        }
                                      >
                                        {isRevealing ? "원문 불러오는 중…" : revealed ? "원문 가리기" : "원문 확인"}
                                      </button>
                                      {item.status === "delivered" && (
                                        <button
                                          type="button"
                                          className="small danger outline"
                                          disabled={busy}
                                          onClick={() => setModerationTarget(item.messageId)}
                                        >
                                          학생 화면에서 숨기기
                                        </button>
                                      )}
                                    </div>
                                    {revealed && <p className="safety-secret">{revealed.text}</p>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {messageCursor && (
                            <button
                              type="button"
                              className="outline"
                              disabled={busy}
                              onClick={() => void loadMonitoredMessages(current.roundId, messageCursor)}
                            >
                              이전 쪽지 더 보기
                            </button>
                          )}
                        </div>
                      )}

                      {/* Access Tab */}
                      {statusSection === "access" && (
                        <div className="manitto-stack">
                          <p className="field-help">
                            학생별 지원을 위한 비공개 정보예요. 점수나 순위로 사용하지 마세요.
                          </p>
                          <div className="manitto-filter-bar">
                            <label className="manitto-search-field">
                              <span className="sr-only">접속 지원 학생 검색</span>
                              <input
                                type="search"
                                value={accessSearch}
                                onChange={(e) => setAccessSearch(e.target.value)}
                                placeholder="학생 이름 검색"
                                aria-label="접속 지원 학생 검색"
                              />
                            </label>
                            <div className="manitto-filter-chips" role="group" aria-label="접속 상태 필터">
                              <button
                                type="button"
                                className="manitto-chip-btn"
                                aria-pressed={accessFilter === "all"}
                                onClick={() => setAccessFilter("all")}
                              >
                                전체 · {overview.participation.length}명
                              </button>
                              <button
                                type="button"
                                className="manitto-chip-btn"
                                aria-pressed={accessFilter === "noLogin"}
                                onClick={() => setAccessFilter("noLogin")}
                              >
                                입장 기록 없음 · {overview.participation.filter((p) => !p.lastLoginAt).length}명
                              </button>
                              <button
                                type="button"
                                className="manitto-chip-btn"
                                aria-pressed={accessFilter === "noActivity"}
                                onClick={() => setAccessFilter("noActivity")}
                              >
                                활동 기록 없음 · {overview.participation.filter((p) => !p.hasActivity).length}명
                              </button>
                            </div>
                          </div>

                          {filteredAccessList.length === 0 ? (
                            <p className="muted">조건에 맞는 학생이 없어요.</p>
                          ) : (
                            <ul className="manitto-access-list">
                              {filteredAccessList.map((p) => (
                                <li key={p.studentUid} className="manitto-access-row">
                                  <div className="manitto-access-row__info">
                                    <div className="manitto-access-row__head">
                                      <strong>{p.displayName}</strong>
                                      <span className={`world-badge ${p.status === "stopped" ? "world-badge--urgent" : "world-badge--active"}`}>
                                        {participationLabels[p.status] ?? p.status}
                                      </span>
                                      {!p.lastLoginAt && (
                                        <span className="world-badge world-badge--muted">입장 기록 없음</span>
                                      )}
                                    </div>
                                    <span className="manitto-access-row__meta">
                                      {p.accessStatus === "active" ? "입장 가능" : "입장 제한"} ·{" "}
                                      {p.lastLoginAt ? `최근 입장 ${new Date(p.lastLoginAt).toLocaleDateString("ko-KR")}` : "아직 입장하지 않음"} ·{" "}
                                      {p.hasActivity ? "활동 기록 있음" : "활동 기록 없음"}
                                    </span>
                                  </div>
                                  {p.status === "active" && ["active", "paused", "reveal_pending"].includes(current.status) && (
                                    <button
                                      type="button"
                                      className="small danger outline"
                                      disabled={busy}
                                      onClick={() => askAction("stop", { studentUid: p.studentUid })}
                                    >
                                      참여 중단
                                    </button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* ===================== VIEW: HISTORY ===================== */}
      {view === "history" && (
        <div className="manitto-stack">
          <div className="round-list" role="group" aria-label="지난 시즌 목록">
            {roundsLoading && rounds.length === 0 ? (
              <p role="status">지난 활동을 불러오는 중이에요…</p>
            ) : pastRounds.length === 0 ? (
              <p className="muted">지난 활동이 없어요.</p>
            ) : (
              pastRounds.map((round) => {
                const isSelected = current?.roundId === round.roundId;
                return (
                  <button
                    key={round.roundId}
                    type="button"
                    className={isSelected ? "is-active" : undefined}
                    aria-pressed={isSelected}
                    onClick={() => chooseRound(round.roundId, false, false)}
                  >
                    <div className="manitto-round-row-copy">
                      <strong>{round.title}</strong>
                      <small>
                        {koreaDay(new Date(round.startsAt))} ~ {koreaDay(new Date(round.endsAt))} · 참가 {round.participantCount}명
                      </small>
                    </div>
                    <span className={`world-badge ${isSelected ? "world-badge--success" : "world-badge--muted"}`}>
                      {isSelected ? `선택됨 · ${roundStatusLabels[round.status] ?? round.status}` : (roundStatusLabels[round.status] ?? round.status)}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {current && ["revealed", "archived", "cancelled"].includes(current.status) && (
            <>
              <div className="review-card manitto-history-copy-card">
                <div className="manitto-section-bar">
                  <h3>{current.title}</h3>
                  <span className="world-badge world-badge--muted">{roundStatusLabels[current.status] ?? current.status}</span>
                </div>
                <p className="field-help">
                  주제·참가자·미션·쪽지 설정만 다음 시즌에 복사합니다. 이전 배정과 활동 기록은 복사하지 않아요.
                </p>
                <label>
                  다음 시즌 주제
                  <input
                    value={nextTitle}
                    onChange={(e) => setNextTitle(e.target.value)}
                    maxLength={60}
                    placeholder="예: 2학기 두 번째 마니또"
                  />
                </label>
                <div className="action-row">
                  <button
                    type="button"
                    className="primary-cta"
                    disabled={busy || !nextTitle.trim()}
                    onClick={() => void copySettings()}
                  >
                    설정 복사해 새 시즌 준비
                  </button>
                  <button
                    type="button"
                    className="danger outline"
                    disabled={busy}
                    onClick={() => askAction("delete")}
                  >
                    시즌 삭제
                  </button>
                </div>
              </div>
              {renderReflectionsCard(current)}
            </>
          )}
        </div>
      )}

      {/* ===================== CONFIRM DIALOGS ===================== */}
      {confirmation && (
        <ConfirmDialog
          title={confirmation.title}
          detail={confirmation.detail}
          confirmLabel={confirmation.button}
          busy={busy}
          onCancel={() => setConfirmAction(null)}
          onConfirm={confirmedAction}
        />
      )}

      {pendingSwitch && (
        <ConfirmDialog
          title="저장하지 않은 준비 내용이 있어요"
          detail="입력 중인 시즌 준비 내용을 저장하지 않고 이동할까요?"
          confirmLabel="입력 버리고 이동"
          busy={busy}
          onCancel={() => setPendingSwitch(null)}
          onConfirm={() => {
            const target = pendingSwitch;
            setPendingSwitch(null);
            setDirty(false);
            applyRoundSwitch(target.roundId, target.edit, target.listMode);
          }}
        />
      )}

      {confirmSaveAndStart && (
        <ConfirmDialog
          title="설정을 저장하고 바로 시즌을 시작할까요?"
          detail={`‘${title.trim() || "새 시즌"}’의 참가자 ${participants.length}명을 서버에서 매칭하고 활동을 시작합니다. 시작 뒤에는 같은 시즌을 다시 추첨할 수 없어요.`}
          confirmLabel="저장하고 매칭 시작"
          busy={busy}
          onCancel={() => setConfirmSaveAndStart(false)}
          onConfirm={() => void saveAndStartRound()}
        />
      )}

      {deletingMission && (
        <ConfirmDialog
          title={`‘${deletingMission.text}’ 미션을 삭제할까요?`}
          detail="학급 전용 미션 목록에서 삭제하고, 준비 중인 시즌의 선택 목록에서도 제외합니다."
          confirmLabel="미션 삭제"
          busy={busy}
          onCancel={() => setDeletingMission(null)}
          onConfirm={() => void confirmDeleteCustomMission(deletingMission)}
        />
      )}

      {moderationTarget && (
        <ConfirmDialog
          title="이 쪽지를 학생 화면에서 숨길까요?"
          detail="받은 학생의 화면에서 숨기고 답장을 막습니다. 교사는 안전 기록을 계속 확인할 수 있어요."
          confirmLabel="쪽지 숨기기"
          busy={busy}
          onCancel={() => setModerationTarget(null)}
          onConfirm={() => {
            const id = moderationTarget;
            setModerationTarget(null);
            void hideForClass(id);
          }}
        />
      )}
    </section>
  );
}
