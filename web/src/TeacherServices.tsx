import { useEffect, useRef, useState } from "react";
import { call } from "./firebase";
import { CheckboxRow } from "./DesignSystem";
import { WorldButton, WorldPixelIcon, type WorldIconName } from "./WorldPage";

type Choices = { allowedServices?: string[]; selectedServices: string[]; serviceVersion: number };

type ServiceMeta = {
  title: string;
  description: string;
  icon: WorldIconName;
};

const SERVICE_META: Record<string, ServiceMeta> = {
  manitto: {
    title: "우리 반 마니또",
    description: "비밀친구 매칭, 배려 미션, 익명 응원 쪽지와 시즌 회고를 운영해요.",
    icon: "sprout",
  },
  mail: {
    title: "비밀 우체통",
    description: "학생이 선생님께 비공개 편지나 사건 신고를 안전하게 보낼 수 있어요.",
    icon: "envelope",
  },
  mailbox: {
    title: "비밀 우체통",
    description: "학생이 선생님께 비공개 편지나 사건 신고를 안전하게 보낼 수 있어요.",
    icon: "envelope",
  },
  board: {
    title: "학급 게시판",
    description: "우리 반 공지사항과 안내 글을 학생 화면에 게시해요.",
    icon: "bulletin",
  },
  balance: {
    title: "자리바꾸기",
    description: "현재 학급 명단으로 자리바꾸기 활동을 함께 진행해요.",
    icon: "desk",
  },
  tasks: {
    title: "오늘 할 일",
    description: "학급 과제와 오늘 마칠 일을 학생에게 안내해요.",
    icon: "clipboard",
  },
};

const PREVIEW_DEFAULT_SERVICES: Choices = {
  allowedServices: ["manitto", "mail", "board", "balance", "tasks"],
  selectedServices: ["manitto", "mail", "board", "balance", "tasks"],
  serviceVersion: 1,
};

export function TeacherServices({
  classId,
  previewMode = false,
  onDirtyChange,
}: {
  classId: string;
  previewMode?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [data, setData] = useState<Choices | undefined>(previewMode ? PREVIEW_DEFAULT_SERVICES : undefined);
  const [selection, setSelection] = useState<string[]>(previewMode ? PREVIEW_DEFAULT_SERVICES.selectedServices : []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  async function refresh(save?: Choices) {
    if (previewMode) {
      if (save) {
        const next: Choices = {
          allowedServices: save.allowedServices,
          selectedServices: [...selection],
          serviceVersion: save.serviceVersion + 1,
        };
        setData(next);
        setSelection(next.selectedServices);
        setError("");
        setNotice("미리보기에서 학급 서비스 구성을 반영했어요. (실제 학급에는 저장되지 않아요)");
      } else {
        setData(PREVIEW_DEFAULT_SERVICES);
        setSelection(PREVIEW_DEFAULT_SERVICES.selectedServices);
        setError("");
        setNotice("");
      }
      return;
    }

    const id = ++sequence.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = save
        ? await call<object, Choices>("setClassServices", {
          classId,
          selectedServices: selection,
          serviceVersion: save.serviceVersion,
        })
        : await call<object, Choices>("getClassAccessInfo", { classId });
      if (sequence.current !== id) return;
      setData(result);
      setSelection(result.selectedServices ?? []);
      if (save) setNotice("사용할 서비스를 저장했어요.");
    } catch (err) {
      if (sequence.current === id) {
        const code = (err as { code?: string }).code;
        setError(
          code === "functions/failed-precondition"
            ? "진행 중인 마니또 시즌을 마친 뒤 마니또를 끌 수 있어요."
            : code === "functions/aborted"
              ? "다른 화면에서 설정이 바뀌었어요. 다시 불러와 주세요."
              : "서비스 설정을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
        );
      }
    } finally {
      if (sequence.current === id) setBusy(false);
    }
  }

  useEffect(() => {
    if (previewMode) {
      setData(PREVIEW_DEFAULT_SERVICES);
      setSelection(PREVIEW_DEFAULT_SERVICES.selectedServices);
      setNotice("");
      setError("");
      setBusy(false);
      return;
    }
    void refresh();
    return () => {
      ++sequence.current;
    };
  }, [classId, previewMode]);

  const changed = Boolean(
    data?.allowedServices?.some((key) => selection.includes(key) !== data.selectedServices.includes(key)),
  );

  useEffect(() => {
    onDirtyChangeRef.current?.(changed);
  }, [changed]);

  useEffect(() => () => {
    onDirtyChangeRef.current?.(false);
  }, []);

  if (data && !data.allowedServices) return null;

  return (
    <section className="panel teacher-services-panel" aria-labelledby="services-title">
      <div className="teacher-services-head">
        <div>
          <h2 id="services-title">학급 서비스 켜기 · 끄기</h2>
          <p className="field-help">승인된 서비스 중 우리 반 마을에 열 항목을 선택하세요. 잠시 꺼 두어도 기존 기록은 그대로 남아요.</p>
        </div>
        {data?.allowedServices?.length ? (
          <span className="world-badge world-badge--active">
            {selection.length} / {data.allowedServices.length}개 켜짐
          </span>
        ) : null}
      </div>

      {data?.allowedServices?.length ? (
        <>
          <div className="teacher-service-toggle-grid">
            {data.allowedServices.map((key) => {
              const meta = SERVICE_META[key] ?? {
                title: key,
                description: "우리 반에서 이용할 수 있는 교실 서비스예요.",
                icon: "clipboard" as WorldIconName,
              };
              const enabled = selection.includes(key);
              return (
                <CheckboxRow
                  key={key}
                  checked={enabled}
                  disabled={busy}
                  onChange={(checked) => {
                    setSelection((old) => (checked ? Array.from(new Set([...old, key])) : old.filter((item) => item !== key)));
                    setNotice("");
                    setError("");
                  }}
                >
                  <span className="teacher-service-toggle-body">
                    <WorldPixelIcon name={meta.icon} size="xs" />
                    <span className="teacher-service-toggle-copy">
                      <span className="teacher-service-toggle-title-row">
                        <strong>{meta.title}</strong>
                        <span className={`world-badge ${enabled ? "world-badge--active" : "world-badge--muted"}`}>
                          {enabled ? "켜짐" : "꺼짐"}
                        </span>
                      </span>
                      <small>{meta.description}</small>
                    </span>
                  </span>
                </CheckboxRow>
              );
            })}
          </div>

          <div className="teacher-services-footer">
            <WorldButton
              variant="primary"
              className="teacher-services-save-btn"
              disabled={busy || !changed}
              onClick={() => void refresh(data)}
            >
              {busy ? "저장 중…" : "서비스 설정 저장"}
            </WorldButton>
            {changed && !busy && (
              <span className="world-badge world-badge--urgent">저장하지 않은 변경 있음</span>
            )}
          </div>
        </>
      ) : data ? (
        <p className="world-state">아직 승인된 서비스가 없어요.</p>
      ) : null}

      {busy && !data && (
        <p className="world-state" role="status">서비스 설정을 불러오는 중이에요…</p>
      )}
      {notice && (
        <div className="world-toast world-toast--notice" role="status">
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="world-toast world-toast--error" role="alert">
          <span>{error}</span>
          <WorldButton variant="secondary" onClick={() => void refresh()}>
            다시 불러오기
          </WorldButton>
        </div>
      )}
    </section>
  );
}
