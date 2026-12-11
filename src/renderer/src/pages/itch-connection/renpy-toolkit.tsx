import { useState } from "react";
import "../../components/hydra-custom-buttons.css";

type Result=Awaited<ReturnType<typeof window.electron.scanRenpyToolkit>>;
export function RenpyToolkit({objectId,standalone=false}:{objectId:string;standalone?:boolean}){
  const [expanded,setExpanded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<Result|null>(null);
  const [message,setMessage]=useState("");
  async function scan(){
    if(busy)return;
    setBusy(true);setResult(null);setMessage("");
    try{setResult(await window.electron.scanRenpyToolkit(objectId));}
    catch{setMessage("Could not scan the game.");}
    finally{setBusy(false);}
  }
  async function copy(code:string){
    try{await navigator.clipboard.writeText(code);setMessage("Candidate code copied. Try it in the game's own cheat or gallery menu.");}
    catch{setMessage("Clipboard unavailable. Select and copy the candidate manually.");}
  }
  const report=result?.report;
  return <section aria-label="Ren’Py Toolkit" style={{display:"flex",flexDirection:"column",gap:10,padding:"12px 0"}}>
    {!standalone&&<h3>Ren’Py Toolkit (experimental)</h3>}
    {!standalone&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Hide Ren’Py Toolkit":"Open Ren’Py Toolkit"}</button>}
    {(standalone||expanded)&&<>
      <p>Scan locally installed Ren’Py source and supported packed scripts for existing cheat codes, gallery-unlock codes and gallery or replay features. No game files, saves, or unlock flags are changed. No source is uploaded. Use only developer-provided features; this tool does not bypass purchases or authentication.</p>
      <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void scan()}>{busy?"Scanning game scripts…":"Scan game for codes and gallery"}</button>
      {result&&<p role="status">{result.message}</p>}
      {report&&<>
        <p>{report.sources} source file(s) read · {report.compiledRead}/{report.compiled} compiled script(s) inspected · {report.archivesRead}/{report.archives} archive index(es) read</p>
        {(report.partial||report.compiledRead<report.compiled||report.archivesRead<report.archives)&&<small>Some files could not be read within the supported formats and scan limits.</small>}
        <small>Compiled analysis reads embedded expressions, not full decompiled code. Translations are skipped. No findings does not mean there are no codes.</small>
        <h4>Potential cheat and gallery codes ({report.cheats.length})</h4>
        {!report.cheats.length&&<p>No matching literal codes found in the inspected scripts.</p>}
        {report.cheats.map((hit,i)=><div key={i} style={{border:"1px solid #555",borderRadius:6,padding:10,display:"flex",flexDirection:"column",gap:6}}>
          <strong>{hit.purpose==="gallery"?"Possible gallery-unlock code":"Possible game cheat code"}</strong>
          <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}>
            <code style={{userSelect:"text",overflowWrap:"anywhere"}}>{hit.code}</code>
            <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>void copy(hit.code)}>Copy code</button>
          </div>
          <small style={{overflowWrap:"anywhere"}}>{hit.file}{hit.line?":"+hit.line:" (compiled)"} · {hit.reason}</small>
        </div>)}
        <h4>Gallery and replay references ({report.gallery.length})</h4>
        {!report.gallery.length&&<p>No matching gallery or replay references found.</p>}
        {report.gallery.length>0&&<details><summary>View gallery source references</summary><div style={{maxHeight:240,overflowY:"auto",display:"flex",flexDirection:"column",gap:6,paddingTop:8}}>
          {report.gallery.map((ref,i)=><small key={i} style={{overflowWrap:"anywhere"}}>{ref.kind==="unlock"?"Possible unlock feature":ref.kind==="replay"?"Replay feature":"Gallery feature"} · {ref.file}{ref.line?":"+ref.line:" (compiled)"}</small>)}
        </div></details>}
        <small>These are heuristic results, not verified working codes. If a developer-provided gallery-unlock code is found, enter it using the game's own menu. Universal gallery unlocking is not supported.</small>
      </>}
      {message&&<p role="status">{message}</p>}
    </>}
  </section>;
}
