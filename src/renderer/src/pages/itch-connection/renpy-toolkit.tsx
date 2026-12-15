import { useMemo, useState } from "react";
import { groupGalleryFindings, filterGalleryGroups, describeScanCoverage } from "../../../../shared/renpy-findings";
import type { GalleryFilter, GalleryMechanism, GalleryOrigin } from "../../../../shared/renpy-findings";
import type { RenpySourceReport } from "../../../../shared/renpy-report";

export function RenpyReport({report}:{report:RenpySourceReport}){
  const [message,setMessage]=useState("");
  const [search,setSearch]=useState("");
  const [kind,setKind]=useState<GalleryFilter>("all");
  const [mechanism,setMechanism]=useState<GalleryMechanism>("all");
  const [origin,setOrigin]=useState<GalleryOrigin>("all");
  const groups=useMemo(()=>groupGalleryFindings(report.gallery),[report.gallery]);
  const filtered=useMemo(()=>filterGalleryGroups(groups,search,kind,mechanism,origin),[groups,search,kind,mechanism,origin]);
  const coverage=describeScanCoverage(report);
  const kindLabel={unlock:"Possible unlock feature",gallery:"Gallery",replay:"Replay"};
  const mechanismLabel={menu:"Menu / API",condition:"Custom condition",persistent:"Persistent data",seen:"Seen content"};
  async function copy(code:string){
    try{await navigator.clipboard.writeText(code);setMessage("Candidate code copied. Try it in the game's own cheat or gallery menu.");}
    catch{setMessage("Clipboard unavailable. Select and copy the candidate manually.");}
  }
  return <section aria-label="Ren’Py Toolkit" style={{display:"flex",flexDirection:"column",gap:10,padding:"12px 0"}}>
        {report.compatibility&&<div className="itch-connection__panel">
          <h4>Scan compatibility</h4>
          <strong>{coverage.coverage}</strong>
          <small>{coverage.results}</small>
          <small>{coverage.trace}</small>
          <p>{report.sources}/{report.compatibility.sourceFilesFound} discovered source scripts read · {report.compiledRead}/{report.compiled} discovered compiled scripts inspected</p>
          <p>Standard gallery API: {report.compatibility.standardGalleryFiles} source file(s) · Named gallery/replay/memories screens without a standard API declaration in the same file: {report.compatibility.customScreenFiles} · Replay references: {report.compatibility.replayFiles}</p>
          <p>Mixed standard API and named screen evidence: {report.compatibility.mixedGalleryFiles??0} file(s) · Named gallery/replay/memories labels: {report.compatibility.namedGalleryLabelFiles??0} file(s)</p>
          <p>Compiled gallery evidence: {report.compatibility.compiledGalleryFiles} script(s) · RPC2: {report.compatibility.rpc2Files} · Legacy compressed: {report.compatibility.legacyCompiledFiles}</p>
          {(report.compatibility.limitSkips>0||report.compatibility.readFailures>0||report.compatibility.linkedPaths>0||report.compatibility.traversalLimited)&&<p>Scan limitations: {report.compatibility.limitSkips} limit skips · {report.compatibility.readFailures} read/format failures · {report.compatibility.linkedPaths} linked paths skipped{report.compatibility.traversalLimited?" · Directory entry limit reached":""}</p>}
          <small>Counts are file-level indicators, not scene counts or unlock status. A named screen does not establish whether the game uses a custom gallery. Categories may overlap. Restricted source is excluded from source-family classification. Unknown archive contents and unvisited directories are not included in discovered totals. A completed scan is not proof that every feature is supported.</small>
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
            <h4>Gallery and replay findings — unlock menus first</h4>
            <div className="itch-connection__filters">
              <input type="search" aria-label="Search gallery findings" placeholder="Search file or finding…" value={search} onChange={e=>setSearch(e.target.value)}/>
              <select aria-label="Finding type" value={kind} onChange={e=>setKind(e.target.value as GalleryFilter)}>
                <option value="all">All finding types</option><option value="unlock">Possible unlock features</option><option value="gallery">Gallery</option><option value="replay">Replay</option>
              </select>
              <select aria-label="Progression mechanism" value={mechanism} onChange={e=>setMechanism(e.target.value as GalleryMechanism)}>
                <option value="all">All mechanisms</option><option value="menu">Menu / API</option><option value="condition">Custom condition</option><option value="persistent">Persistent data</option><option value="seen">Seen content</option>
              </select>
              <select aria-label="Evidence origin" value={origin} onChange={e=>setOrigin(e.target.value as GalleryOrigin)}>
                <option value="all">All origins</option><option value="source">Source evidence</option><option value="compiled">Compiled evidence</option><option value="both">Both origins</option>
              </select>
              <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>{setSearch("");setKind("all");setMechanism("all");setOrigin("all");}}>Clear filters</button>
            </div>
            <small role="status">Showing {filtered.length}/{groups.length} groups from {report.gallery.length} retained references. Matching path stems and evidence categories are grouped; this does not prove script equivalence. Original locations remain below.</small>
            {!filtered.length&&<p>No retained findings match these filters.</p>}
            <div style={{maxHeight:400,overflowY:"auto",display:"flex",flexDirection:"column",gap:8}}>
              {filtered.map(group=><details key={group.key} className="itch-connection__panel">
                <summary style={{overflowWrap:"anywhere"}}>{kindLabel[group.kind]} · {group.mechanism?mechanismLabel[group.mechanism]:"Unclassified"} · {group.fileStem} · {group.source.length>0&&group.compiled.length>0?"Source + compiled":group.source.length>0?"Source":"Compiled"}</summary>
                <small>{group.summary}</small>
                {[...group.source,...group.compiled].map((ref,i)=><small key={i} style={{display:"block",overflowWrap:"anywhere"}}>{ref.file}{ref.line?":"+ref.line:" (compiled expression)"}</small>)}
              </details>)}
            </div>
          </div>
        </details>
        <small>These are heuristic results, not verified working codes. If a developer-provided gallery-unlock code is found, enter it using the game's own menu. Universal gallery unlocking is not supported.</small>
      {message&&<p role="status">{message}</p>}
  </section>;
}
