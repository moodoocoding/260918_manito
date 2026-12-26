import {useEffect, useRef, useState} from "react";
import {call} from "./firebase";

type Choices = {allowedServices?:string[]; selectedServices:string[]; serviceVersion:number};
const names:Record<string,string> = {
  manitto:"마니또", mail:"비밀 우체통", board:"학급 게시판", balance:"자리바꾸기", tasks:"오늘 할 일",
};

export function TeacherServices({classId}:{classId:string}) {
  const [data,setData] = useState<Choices>();
  const [selection,setSelection] = useState<string[]>([]);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const sequence = useRef(0);

  async function refresh(save?:Choices) {
    const id = ++sequence.current;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = save
        ? await call<object,Choices>("setClassServices",{classId,selectedServices:selection,serviceVersion:save.serviceVersion})
        : await call<object,Choices>("getClassAccessInfo",{classId});
      if (sequence.current !== id) return;
      setData(result);
      setSelection(result.selectedServices ?? []);
      if (save) setNotice("사용할 서비스를 저장했어요.");
    } catch (err) {
      if (sequence.current === id) {
        const code = (err as {code?:string}).code;
        setError(code === "functions/failed-precondition" ? "시즌을 마친 뒤 마니또를 끌 수 있어요." :
          code === "functions/aborted" ? "설정이 바뀌었어요. 다시 불러와 주세요." :
          "서비스 설정을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      }
    } finally {
      if (sequence.current === id) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    return () => { ++sequence.current; };
  },[classId]);
  if (data && !data.allowedServices) return null;
  const changed = data?.allowedServices?.some(key => selection.includes(key) !== data.selectedServices.includes(key));
  return <section className="panel" aria-labelledby="services-title">
    <h2 id="services-title">사용할 서비스</h2>
    {data?.allowedServices?.length ? <>
      <p>승인된 서비스 중 우리 반에서 쓸 항목을 골라 주세요. 꺼도 기록은 남아요.</p>
      {data.allowedServices.map(key => <label key={key} style={{display:"flex",alignItems:"center",gap:10,minHeight:44}}>
        <input type="checkbox" style={{width:20,height:20,margin:0}} checked={selection.includes(key)} disabled={busy}
          onChange={e=>{setSelection(e.target.checked ? [...selection,key] : selection.filter(item=>item!==key));
            setNotice("");setError("");}}/>{names[key]}
      </label>)}
      <button disabled={busy || !changed} onClick={()=>void refresh(data)}>서비스 저장</button>
    </> : data && <p>아직 승인된 서비스가 없어요.</p>}
    <div role="status">{busy ? (data ? "저장 중…" : "불러오는 중…") : notice}</div>
    {error && <><p role="alert">{error}</p><button className="outline" onClick={()=>void refresh()}>설정 다시 불러오기</button></>}
  </section>;
}
