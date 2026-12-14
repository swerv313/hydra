import { useState } from "react";
import type { RenpySourceReport } from "../../../../shared/renpy-report";

export function RenpyReport({report}:{report:RenpySourceReport}){
  const [message,setMessage]=useState("");
  async function copy(code:string){
    try{await navigator.clipboard.writeText(code);setMessage("Candidate code copied. Try it in the game's own cheat or gallery menu.");}
    catch{setMessage("Clipboard unavailable. Select and copy the candidate manually.");}
  }
  return <section aria-label="Ren’Py Toolkit" style={{display:"flex",flexDirection:"column",gap:10,padding:"12px 0"}}>
        {report.compatibility&&<div className="itch-connection__panel">
          <h4>Scan compatibility</h4>
          <strong>{report.partial?"Partial coverage":report.resultsLimited||report.traceLimited?"Analysis limits reached":"Scan completed within inspection limits"}</strong>
          <p>{report.sources}/{report.compatibility.sourceFilesFound} discovered source scripts read · {report.compiledRead}/{report.compiled} discovered compiled scripts inspected</p>
          <p>Standard gallery evidence: {report.compatibility.standardGalleryFiles} source file(s) · Custom gallery or memories screens: {report.compatibility.customScreenFiles} · Replay references: {report.compatibility.replayFiles}</p>
          <p>Compiled gallery evidence: {report.compatibility.compiledGalleryFiles} script(s) · RPC2: {report.compatibility.rpc2Files} · Legacy compressed: {report.compatibility.legacyCompiledFiles}</p>
          {(report.compatibility.limitSkips>0||report.compatibility.readFailures>0||report.compatibility.linkedPaths>0||report.compatibility.traversalLimited)&&<p>Scan limitations: {report.compatibility.limitSkips} limit skips · {report.compatibility.readFailures} read/format failures · {report.compatibility.linkedPaths} linked paths skipped{report.compatibility.traversalLimited?" · Directory entry limit reached":""}</p>}
          <small>Counts are file-level indicators, not scene counts or unlock status. Restricted source is excluded from source-family classification. Unknown archive contents and unvisited directories are not included in discovered totals. A completed scan is not proof that every feature is supported.</small>
        </div>}
        <div className="itch-connection__panel">
          <h4>Gallery analysis</h4>
          <strong>{report.gallery.length?"Gallery/replay features detected":"No matching gallery features detected"}</strong>
          {report.gallery.some(r=>r.kind==="unlock")&&<p>Possible existing unlock feature found. Its effect and availability have not been verified.</p>}
          {report.gallery.some(r=>r.mechanism==="persistent")&&<p>Persistent data appears involved in gallery progression.</p>}
          {report.gallery.some(r=>r.mechanism==="seen")&&<p>Previously seen content or standard gallery unlock calls appear relevant.</p>}
          {report.gallery.some(r=>r.mechanism==="condition")&&<p>Custom gallery conditions detected. These require game-specific verification.</p>}
          <small>Scene counts and current unlock status are not known. Save files are unchanged.</small>
          {report.galleryDiagnostics&&<div className="itch-connection__panel">
            <h4>Gallery menu diagnostics</h4>
            <p>{report.galleryDiagnostics.menuScopes} source file(s) with possible unlock-menu evidence · {report.galleryDiagnostics.inputScopes} with input evidence · {report.galleryDiagnostics.actionScopes} with action evidence</p>
            {!!report.galleryDiagnostics.excludedScopes&&<div className="itch-connection__panel">
              <strong>Access-control warning placement</strong>
              <p>{report.galleryDiagnostics.menuIndicatorFiles} file(s): indicators within a possible gallery menu</p>
              <p>{report.galleryDiagnostics.outsideIndicatorFiles} file(s): indicators outside identified gallery menus</p>
              <p>{report.galleryDiagnostics.uncertainIndicatorFiles} file(s): placement uncertain</p>
              <small>These are static indicators, not proof of a paid or unrestricted feature. All {report.galleryDiagnostics.excludedScopes} flagged file(s) remain excluded from code tracing. Use an official code or developer documentation for restricted or ambiguous features.</small>
            </div>}
            {!!report.galleryDiagnostics.unsupportedScopes&&<small>{report.galleryDiagnostics.unsupportedScopes} file(s) skipped by conservative multiline-string handling.</small>}
            {!report.galleryTrace.length&&<p>No supported cross-file menu links resolved. The menu may use unsupported screen structures, or the relevant source may have been excluded.</p>}
            <small>Counts describe file-level indicators, not verified menus or code availability.</small>
          </div>}
          {!!report.galleryTrace?.length&&<details open><summary>Gallery menu trace ({report.galleryTrace.length})</summary>
            <div style={{display:"flex",flexDirection:"column",gap:6,maxHeight:240,overflowY:"auto"}}>
              {report.galleryTrace.map((edge,i)=><small key={i} style={{overflowWrap:"anywhere"}}>{edge.entry} → {edge.target} · {edge.status} · {edge.file}:{edge.line}</small>)}
            </div>
          </details>}
          {report.traceLimited&&<small>Cross-file trace reached its inspection limits.</small>}
          <small>Static menu links, direct input checks and literal definitions can be traced across readable scripts. Dynamic or protected checks are not resolved; compiled scripts remain expression-only.</small>
        </div>
        <h4>Potential cheat and gallery codes ({report.cheats.length})</h4>
        {!report.cheats.length&&<p>No matching literal codes found. This does not mean the game has no codes.</p>}
        {report.cheats.map((hit,i)=><div key={i} style={{border:"1px solid #555",borderRadius:6,padding:10,display:"flex",flexDirection:"column",gap:6}}>
          <strong>{hit.purpose==="gallery"?"Possible gallery-unlock code":"Possible game cheat code"}</strong>
          <p>{hit.effect??"Effect not determined from the available script."}</p>
          <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}>
            <code style={{userSelect:"text",overflowWrap:"anywhere"}}>{hit.code}</code>
            <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>void copy(hit.code)}>Copy code</button>
          </div>
          {hit.entry&&<small>Possible entry point: {hit.entry}. Look for the corresponding menu in-game.</small>}
          <details><summary>Source evidence</summary><small style={{overflowWrap:"anywhere"}}>{hit.file}{hit.line?":"+hit.line:" (compiled)"} · {hit.reason}</small></details>
        </div>)}
        <details><summary>Advanced analysis</summary>
          <div style={{display:"flex",flexDirection:"column",gap:8,paddingTop:8}}>
            <p>{report.sources} source file(s) read · {report.compiledRead}/{report.compiled} compiled script(s) inspected · {report.archivesRead}/{report.archives} archive index(es) read</p>
            {(report.partial||report.compiledRead<report.compiled||report.archivesRead<report.archives)&&<small>Some files could not be read within supported formats or scan limits.</small>}
            {report.resultsLimited&&<small>Results capped at 100 per category. This does not indicate a file read failure or a scene count.</small>}
            <small>Compiled analysis reads embedded expressions, not full decompiled code. Translations are skipped.</small>
            {!!report.compiledExcluded&&<small>{report.compiledExcluded} compiled script(s) withheld from code discovery due to possible access-control indicators.</small>}
            <h4>Gallery and replay references — unlock menus first ({report.gallery.length})</h4>
            <div style={{maxHeight:240,overflowY:"auto",display:"flex",flexDirection:"column",gap:6}}>
              {report.gallery.map((ref,i)=><small key={i} style={{overflowWrap:"anywhere"}}>{ref.summary??ref.kind} · {ref.file}{ref.line?":"+ref.line:" (compiled)"}</small>)}
            </div>
          </div>
        </details>
        <small>These are heuristic results, not verified working codes. If a developer-provided gallery-unlock code is found, enter it using the game's own menu. Universal gallery unlocking is not supported.</small>
      {message&&<p role="status">{message}</p>}
  </section>;
}
