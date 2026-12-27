import React, { useRef, useState } from "react";
import * as XLSX from "xlsx";
import { WorldButton } from "./WorldPage";

interface StudentRosterImporterProps {
  onRegister: (names: string[]) => Promise<void>;
  busy?: boolean;
  onCancel?: () => void;
}

const EXCLUDE_WORDS = new Set([
  "이름", "성명", "학생", "학생명", "번호", "출석번호", "성별", "남", "여",
  "학번", "비고", "연락처", "학년", "반", "담임", "교사", "초등학교", "명렬표",
  "남학생", "여학생", "합계", "총원", "출석", "결석", "순번",
  "name", "student", "no", "number", "gender", "note",
]);

function cleanNicknameToken(raw: string): string {
  // 제어 문자 제거 및 내부 공백 1칸 정리
  const withoutControls = raw.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (!withoutControls) return "";

  // 선행 번호 접두사 제거: "1. 민준2", "2) 별님 A", "03번 Sunny", "#4 가람", "[5] 나래", "01 김민지"
  let cleaned = withoutControls
    .replace(/^(?:no\.?\s*|#|\[)?\d+\s*(?:[.)·\-:번\]]+)\s*/i, "")
    .replace(/^\d+\s+(?=[가-힣a-zA-Z])/, "")
    .trim();

  // 앞뒤 구분 기호만 정리 (한글·영문·숫자·내부 공백은 보존)
  cleaned = cleaned.replace(/^[-·•*:,;|/]+/, "").replace(/[-·•*:,;|/]+$/, "").replace(/\s+/g, " ").trim();
  return cleaned;
}

function isValidNickname(value: string): boolean {
  if (value.length < 1 || value.length > 20) return false;
  // 순수 숫자·기호만 있는 행(출석번호 열 등)은 제외하고 한글/영문이 하나 이상 포함되어야 함
  if (!/[가-힣a-zA-Z]/.test(value)) return false;
  if (EXCLUDE_WORDS.has(value.toLocaleLowerCase())) return false;
  return true;
}

// 학생 이름·별명 정제 함수 (한글·영문·숫자·내부 공백 보존, 제어문자 및 선행 번호만 제거)
export function extractStudentNames(rawText: string): string[] {
  if (!rawText) return [];

  const chunks = rawText.split(/[\r\n\t,;/|]+/);
  const candidates: string[] = [];

  for (const chunk of chunks) {
    const cleaned = cleanNicknameToken(chunk);
    if (!cleaned) continue;

    // 한 줄에 한글 이름 3명 이상이 공백으로 나열된 경우(예: "김민지 이준호 박서연")만 분리
    const spaceTokens = cleaned.split(" ");
    if (
      spaceTokens.length >= 3
      && spaceTokens.every((token) => /^[가-힣]{2,4}$/.test(token))
    ) {
      for (const token of spaceTokens) {
        if (isValidNickname(token)) candidates.push(token);
      }
      continue;
    }

    if (isValidNickname(cleaned)) {
      candidates.push(cleaned);
    }
  }

  return Array.from(new Set(candidates));
}

// 바이너리 데이터(PDF, HWP 등)에서 한글 이름 패턴만 보수적으로 추출
function extractHangulFromBinary(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);

  let utf8Text = "";
  try {
    utf8Text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    utf8Text = "";
  }

  let utf16Text = "";
  try {
    utf16Text = new TextDecoder("utf-16le", { fatal: false }).decode(bytes);
  } catch {
    utf16Text = "";
  }

  const combined = `${utf8Text}\n${utf16Text}`;
  const matches = combined.match(/[가-힣]{2,4}/g) ?? [];
  const filtered = matches.filter((word) => !EXCLUDE_WORDS.has(word));
  return Array.from(new Set(filtered));
}

export function StudentRosterImporter({ onRegister, busy = false, onCancel }: StudentRosterImporterProps): React.JSX.Element {
  const [mode, setMode] = useState<"file" | "paste">("file");
  const [pasteText, setPasteText] = useState("");
  const [extractedNames, setExtractedNames] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [newNameInput, setNewNameInput] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File) {
    setParseError(null);
    setFileName(file.name);

    try {
      const lowerName = file.name.toLowerCase();

      // 1. 엑셀 파일 (.xlsx, .xls, .csv)
      if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls") || lowerName.endsWith(".csv")) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: "array" });
        const allTexts: string[] = [];

        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) continue;
          const jsonRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
          for (const row of jsonRows) {
            if (Array.isArray(row)) {
              for (const cell of row) {
                if (cell !== null && cell !== undefined) {
                  allTexts.push(String(cell));
                }
              }
            }
          }
        }
        const names = extractStudentNames(allTexts.join("\n"));
        if (names.length === 0) {
          setParseError("엑셀 파일에서 학생 이름을 찾지 못했어요. 텍스트 직접 붙여넣기를 사용해 보세요.");
        } else {
          setExtractedNames(names);
        }
      }
      // 2. 텍스트 파일 (.txt)
      else if (lowerName.endsWith(".txt")) {
        const text = await file.text();
        const names = extractStudentNames(text);
        if (names.length === 0) {
          setParseError("텍스트 파일에서 학생 이름을 찾지 못했어요.");
        } else {
          setExtractedNames(names);
        }
      }
      // 3. PDF, HWP, HWPX 등 문서 파일
      else {
        const buffer = await file.arrayBuffer();
        const names = extractHangulFromBinary(buffer);
        if (names.length === 0) {
          setParseError(`${file.name} 파일에서 이름을 자동으로 추출하기 어려워요. 명단을 복사해 '텍스트 직접 붙여넣기' 탭에 넣어 주세요.`);
        } else {
          setExtractedNames(names);
        }
      }
    } catch {
      setParseError("파일을 읽는 도중 오류가 발생했어요. 텍스트 직접 붙여넣기를 사용해 주세요.");
    }
  }

  function handlePasteParse() {
    setParseError(null);
    if (!pasteText.trim()) {
      setParseError("붙여넣은 명단 텍스트를 입력해 주세요.");
      return;
    }
    const names = extractStudentNames(pasteText);
    if (names.length === 0) {
      setParseError("입력한 내용에서 학생 이름을 찾지 못했어요. 한 줄에 한 명씩 이름이나 별명을 적어 주세요.");
    } else {
      setExtractedNames(names);
    }
  }

  function removeName(indexToRemove: number) {
    setExtractedNames((old) => old.filter((_, idx) => idx !== indexToRemove));
  }

  function addSingleName() {
    const cleaned = cleanNicknameToken(newNameInput);
    if (cleaned.length < 1 || cleaned.length > 20) {
      setParseError("이름이나 별명은 1~20자 사이로 입력해 주세요.");
      return;
    }
    setParseError(null);
    if (!extractedNames.includes(cleaned)) {
      setExtractedNames((old) => [...old, cleaned]);
    }
    setNewNameInput("");
  }

  function openFilePicker() {
    if (busy) return;
    fileInputRef.current?.click();
  }

  return (
    <div className="roster-importer-card sub-panel">
      <div className="roster-importer-header">
        <div className="header-text-group">
          <h3>학생 명단 자동 등록 · 가져오기</h3>
          <p className="field-help">엑셀·TXT·PDF·한글 파일이나 복사한 명단에서 이름과 별명(한글·영문·숫자·공백 포함)을 깔끔하게 정리해요.</p>
        </div>
        {onCancel && (
          <button type="button" className="small outline close-btn" onClick={onCancel} disabled={busy}>
            닫기
          </button>
        )}
      </div>

      <div className="importer-tabs segmented-track" role="tablist" aria-label="명단 가져오기 방식">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "file"}
          className={`tab-btn${mode === "file" ? " is-active active" : ""}`}
          onClick={() => { setMode("file"); setParseError(null); }}
        >
          파일 올리기 (엑셀·PDF·한글·TXT)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "paste"}
          className={`tab-btn${mode === "paste" ? " is-active active" : ""}`}
          onClick={() => { setMode("paste"); setParseError(null); }}
        >
          텍스트 직접 붙여넣기
        </button>
      </div>

      {mode === "file" ? (
        <div
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-disabled={busy || undefined}
          className={`dropzone${isDragging ? " is-dragover" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (busy) return;
            const file = e.dataTransfer.files[0];
            if (file) void handleFile(file);
          }}
          onClick={openFilePicker}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openFilePicker();
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            tabIndex={-1}
            aria-hidden="true"
            accept=".xlsx,.xls,.csv,.pdf,.hwp,.hwpx,.txt"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = "";
            }}
          />
          <div className="dropzone-content">
            <span className="dropzone-icon" aria-hidden="true">📄</span>
            <strong>{fileName ? `선택된 파일: ${fileName}` : "파일을 끌어다 놓거나 Enter·클릭해 선택하세요"}</strong>
            <small>지원 형식: 엑셀(.xlsx, .xls, .csv), PDF(.pdf), 한글(.hwp, .hwpx), 텍스트(.txt)</small>
          </div>
        </div>
      ) : (
        <div className="paste-input-area">
          <label htmlFor="paste-textarea">
            명렬표나 메신저에서 복사한 학생 명단 붙여넣기
            <textarea
              id="paste-textarea"
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={"예시 1 (번호 포함):\n1. 김민지\n2) 민준2\n3번 별님 A\n4. Sunny\n\n예시 2 (쉼표 구분):\n김민지, 민준2, 별님 A, Sunny"}
            />
          </label>
          <div className="paste-actions-row">
            <button type="button" className="outline" onClick={handlePasteParse} disabled={busy || !pasteText.trim()}>
              명단에서 이름 추출하기
            </button>
          </div>
        </div>
      )}

      {parseError && (
        <p className="world-state world-state--error importer-error" role="alert">
          {parseError}
        </p>
      )}

      {extractedNames.length > 0 && (
        <div className="extracted-preview-box">
          <div className="preview-heading">
            <strong>정리된 학생 명단 (총 {extractedNames.length}명)</strong>
            <span className="field-help">제외할 이름은 ✕를 누르고, 빠진 학생은 아래에서 직접 추가하세요.</span>
          </div>

          <div className="name-tags-grid">
            {extractedNames.map((name, idx) => (
              <span key={`${name}_${idx}`} className="student-name-tag">
                <span className="tag-num">{idx + 1}</span>
                <span className="tag-name">{name}</span>
                <button
                  type="button"
                  className="tag-remove"
                  aria-label={`${name} 제거`}
                  onClick={() => removeName(idx)}
                  disabled={busy}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>

          <div className="add-single-name-row">
            <input
              type="text"
              maxLength={20}
              aria-label="빠진 학생 이름 또는 별명 직접 입력"
              placeholder="빠진 이름·별명 입력 (예: 민준2, 별님 A, Sunny)"
              value={newNameInput}
              onChange={(e) => setNewNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addSingleName();
                }
              }}
            />
            <button type="button" className="small outline" onClick={addSingleName} disabled={busy || !newNameInput.trim()}>
              이름 추가
            </button>
          </div>

          <div className="importer-action-footer">
            <WorldButton
              variant="primary"
              className="importer-submit-btn"
              disabled={busy || extractedNames.length === 0}
              onClick={() => void onRegister(extractedNames)}
            >
              {busy ? "학생 등록 및 4자리 카드 발급 중…" : `학생 ${extractedNames.length}명 등록하고 카드 만들기`}
            </WorldButton>
          </div>
        </div>
      )}
    </div>
  );
}
