import { useState, useEffect, useCallback } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { RenpyToolkit } from "./renpy-toolkit";
import "./itch-connection.css";

function SaveCopies({objectId}:{objectId:string}){
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [copy,setCopy]=useState<{name:string;bytes:number;sha256:string}|null>(null);
  const [detected,setDetected]=useState<Awaited<ReturnType<typeof window.electron.detectRenpySaves>>|null>(null);
  const [location,setLocation]=useState<"local"|"appdata"|null>(null);
  type History=Awaited<ReturnType<typeof window.electron.getRenpyProfileHistory>>;
  const [history,setHistory]=useState<History|null>(null);
  const [compatibility,setCompatibility]=useState<Awaited<ReturnType<typeof window.electron.scanRenpyGalleryCompatibility>>|null>(null);
  const comparison = compatibility?.comparison;
  async function scanCompatibility(){
    if(busy)return;
    setBusy(true);setCompatibility(null);
    try{setCompatibility(await window.electron.scanRenpyGalleryCompatibility(objectId));}
    catch{setCompatibility({ok:false,message:"Could not check gallery compatibility."});}
    finally{setBusy(false);}
  }
  async function capture(origin:"local"|"appdata"){
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await window.electron.captureRenpyGalleryProfile(objectId,origin);setMessage(result.message);await refresh();}
    catch{setMessage("Could not capture persistent progress.");}
    finally{setBusy(false);}
  }
  const [inspectId,setInspectId]=useState("");
  const [compareId,setCompareId]=useState("");
  const [analysis,setAnalysis]=useState<Awaited<ReturnType<typeof window.electron.inspectRenpyProfile>>|null>(null);
  const available=history?.profiles?.filter(item=>item.persistent&&item.status!=="needs-attention")??[];
  const canInspect=available.some(item=>item.id===inspectId);
  const canCompare=available.some(item=>item.id===compareId)&&compareId!==inspectId;
  async function inspect(){
    if(busy||!canInspect)return;
    setBusy(true);setAnalysis(null);setMessage("");
    try{
      const result=await window.electron.inspectRenpyProfile(objectId,inspectId,canCompare?compareId:undefined);
      setAnalysis(result);
    }catch{setAnalysis({ok:false,message:"Could not inspect the selected profile."});}
    finally{setBusy(false);}
  }
  const refresh=useCallback(async()=>{
    try{setHistory(await window.electron.getRenpyProfileHistory(objectId));}
    catch{setHistory({ok:false,message:"Could not load saved profiles."});}
  },[objectId]);
  useEffect(()=>{void refresh();},[refresh]);
  async function detect(){
    if(busy)return;
    setBusy(true);setMessage("");setLocation(null);setDetected(null);
    try{
      const result=await window.electron.detectRenpySaves(objectId);
      setDetected(result);setMessage(result.message);
    }catch{setMessage("Could not locate standard save folders.");}
    finally{setBusy(false);}
  }
  async function backup(target:"local"|"appdata"|"all"|null=location){
    if(busy||!target)return;
    setBusy(true);setMessage("");
    try{
      const result=await window.electron.backupRenpyProfile(objectId,target);
      await refresh();
      setMessage(result.message);
    }catch{setMessage("Could not create a verified save profile.");}
    finally{setBusy(false);}
  }
  async function run(action:"import"|"open"){
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      if(action==="import"){
        const result=await window.electron.importRenpySave(objectId);
        if(result.copy)setCopy(result.copy);
        await refresh();
        setMessage(result.message);
      }else{
        const result=await window.electron.openRenpyProfiles(objectId);setMessage(result.message);
      }
    }catch{setMessage("Could not complete the requested operation.");}
    finally{setBusy(false);}
  }
  async function manage(profileId:string,action:"open"|"verify"|"export"|"trash"){
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await window.electron.manageRenpyProfile(objectId,profileId,action);setMessage(result.message);await refresh();}
    catch{setMessage("Could not complete the profile action.");}
    finally{setBusy(false);}
  }
  async function restore(profileId:string){
    if(busy)return;
    setBusy(true);setMessage("");setAnalysis(null);setCompatibility(null);
    try{const result=await window.electron.restoreRenpyProfile(objectId,profileId);setMessage(result.message);await refresh();}
    catch{setMessage("Restore could not complete. Check saved profiles for a safety backup before retrying.");}
    finally{setBusy(false);}
  }
  const label=(origin:string)=>origin==="local"?"Game folder":origin==="appdata"?"Windows AppData":origin==="manual"?"Manual import":"Earlier backup — location not recorded";
  return <section className="itch-connection__panel" aria-label="Save profiles">
    <h2>3. Gallery Manager — save profiles</h2>
    <section className="itch-connection__panel" aria-label="Gallery profile workflow">
      <h3>Gallery progression profiles</h3>
      <p>Capture gallery progress already earned or enabled using a game's own supported features, and activate the captured persistent profile later. This also captures global persistent settings. Story save slots are left untouched.</p>
      <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void scanCompatibility()}>Scan gallery compatibility</button>
      {compatibility&&<div role="status">
        <p>{compatibility.message}</p>
        {compatibility.possibleBuiltIn&&<p>A possible in-game gallery unlock feature was found. Use the game's own menu if available; the scan does not establish access or behaviour.</p>}
        {comparison && <div className="itch-connection__panel">
          <strong>Game folder and Windows AppData</strong>
          {comparison.identical ? <p>Both persistent files were identical at scan time.</p> : <>
            <p>The persistent files differ.</p>
            {comparison.compared === 0
              ? <p>No gallery fields could be compared reliably.</p>
              : <p>{comparison.differences.length} of {comparison.compared} comparable gallery candidates differ.</p>}
            {comparison.differences.length > 0 && <ul>
              {comparison.differences.map(name => <li key={name}>{name}</li>)}
            </ul>}
            <small>Back up both locations before switching profiles. The game may merge them.</small>
          </>}
          <small>File comparison cannot establish which scenes are unlocked.</small>
        </div>}
        {compatibility.locations?.map(loc=><div key={loc.id} className="itch-connection__panel">
          <strong>{label(loc.id)}</strong>
          <p>{loc.readable?"Recognised persistent state":"Format not fully resolved"} · {loc.matchedFields} candidate stored field(s)</p>
          <small>{loc.reason}</small>
          <button type="button" className="hydra-custom-button" disabled={busy||(loc.id==="appdata"&&!!compatibility.uncertain)} onClick={()=>void capture(loc.id)}>Capture current gallery profile</button>
        </div>)}
        {compatibility.uncertain&&<small>AppData capture requires an unambiguous save location.</small>}
      </div>}
      <small>Automatic generation of newly unlocked real-game profiles is not supported. Signed or custom game data is never edited by this workflow. If a game merges multiple save locations, activating one profile may not determine the final gallery state.</small>
    </section>
    <p>Locate standard save folders and create a separate verified copy of the recognised save and persistent files. Close the game first.</p>
    <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void detect()}>{busy?"Working…":"Locate game saves"}</button>
    {detected?.locations?.map(loc=><label key={loc.id} className="itch-connection__panel"><span><input type="radio" name={"save-location-"+objectId} checked={location===loc.id} disabled={busy||!loc.files} onChange={()=>setLocation(loc.id)}/> {loc.id==="local"?"Game folder saves":"Windows AppData saves"}</span><p style={{overflowWrap:"anywhere"}}>{loc.folder}</p><small>{loc.files} recognised file(s) · {(loc.bytes/1048576).toFixed(2)} MiB · {loc.persistent?"Persistent file found":"No persistent file found"}</small></label>)}
    {detected?.uncertain&&<small>Save configuration is incomplete or ambiguous. Confirm the correct game folder before copying. Custom locations may require manual import.</small>}
    {detected?.locations?.length? <button type="button" className="hydra-custom-button" disabled={busy||!location} onClick={()=>void backup()}>Create verified save profile</button>:null}
    {(detected?.locations?.filter(x=>x.files>0).length??0)>1&&<button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void backup("all")}>Back up all detected save locations</button>}
    <div className="itch-connection__row"><h3>Saved profiles ({history?.profiles?.length??0})</h3><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void refresh()}>Refresh profiles</button></div>
    {!history&&<p>Loading saved profiles…</p>}
    {history&&!history.ok&&<p role="status">{history.message}</p>}
    {!!history?.skipped&&<p role="status">{history.skipped} folder(s) could not be safely listed. No files were removed.</p>}
    {history?.ok&&!history.profiles?.length&&<p>No saved profiles yet.</p>}
    {history?.profiles?.map(item=><div className="itch-connection__panel" key={item.id}>
      <strong>{item.purpose==="persistent-only"?"Captured persistent profile — ":""}{label(item.origin)}</strong>
      <p>{item.files} file(s) · {(item.bytes/1048576).toFixed(2)} MiB · {item.persistent?"Persistent file included":"No persistent file"}</p>
      <small>{new Date(item.createdAt).toLocaleString()} · {item.id}</small>
      <small>{item.status==="recorded"?"Checksum manifest recorded — select Verify to recheck":item.status==="legacy-import"?"Legacy import — original checksum unavailable":"Needs attention — missing or inconsistent manifest"}</small>
      <div className="itch-connection__actions">
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void manage(item.id,"open")}>Open copy</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy||item.status==="needs-attention"} onClick={()=>void manage(item.id,"verify")}>Verify</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy||item.status==="needs-attention"} onClick={()=>void manage(item.id,"export")}>Export copy</button>
        {(item.origin==="local"||item.origin==="appdata")&&item.status==="recorded"&&<button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void restore(item.id)}>{item.purpose==="persistent-only"?"Activate profile":"Restore profile"}</button>}
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void manage(item.id,"trash")}>Remove backup</button>
      </div>
    </div>)}
    <small>Restore is available for verified, labelled backups. Matching live files are replaced after a safety copy; extra files and other save locations are retained. Older unlabelled backups can still be opened or exported manually.</small>
    <h3>Manual save import</h3>
    <p>Import a .save file or persistent file while the game is closed. Hydra stores a verified independent copy in its own data folder. It does not deserialize or edit the file, overwrite your original, or activate a different profile.</p>
    <div className="itch-connection__actions">
      <button className="hydra-custom-button" type="button" disabled={busy} onClick={()=>void run("import")}>Import save / persistent file</button>
      <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={busy} onClick={()=>void run("open")}>Open saved copies folder</button>
    </div>
    {copy&&<div className="itch-connection__panel"><strong>Latest imported original copy</strong><p>{copy.name} · {(copy.bytes/1024).toFixed(1)} KiB</p><small>SHA-256 verified on import</small></div>}
    {message&&<p role="status">{message}</p>}
    <section className="itch-connection__panel" aria-label="Persistent data analysis">
      <h3>Gallery profile analysis (experimental)</h3>
      <p>Select an existing backup containing persistent data. Hydra checks the file format and looks for string references matching gallery-related fields in readable game scripts. No Python objects are loaded and no values are changed.</p>
      <div className="itch-connection__filters">
        <label>Profile <select aria-label="Profile to inspect" disabled={busy} value={canInspect?inspectId:""} onChange={e=>{setInspectId(e.target.value);setAnalysis(null);if(e.target.value===compareId)setCompareId("");}}>
          <option value="">Choose saved profile</option>
          {available.map(item=><option key={item.id} value={item.id}>{label(item.origin)} · {item.id} · {item.files} files</option>)}
        </select></label>
        <label>Compare with (optional) <select aria-label="Comparison profile" disabled={busy} value={canCompare?compareId:""} onChange={e=>{setCompareId(e.target.value);setAnalysis(null);}}>
          <option value="">No comparison</option>
          {available.filter(item=>item.id!==inspectId).map(item=><option key={item.id} value={item.id}>{label(item.origin)} · {item.id}</option>)}
        </select></label>
      </div>
      <button type="button" className="hydra-custom-button" disabled={busy||!canInspect} onClick={()=>void inspect()}>{busy?"Working…":"Analyse persistent data"}</button>
      {analysis&&<p role="status">{analysis.message}</p>}
      {analysis?.inspection&&<div className="itch-connection__panel">
        <strong>Persistent analysis · {analysis.profileId}</strong>
        <p>Format: {analysis.inspection.format==="zlib-pickle"?"Ren’Py compressed pickle (recognised tokens)":analysis.inspection.format==="raw-pickle"?"Raw binary pickle (recognised tokens)":"Unrecognised or unsupported"}</p>
        <p>Container: {analysis.inspection.container} · Stage: {analysis.inspection.stage} · Protocol: {analysis.inspection.protocol??"No explicit marker"} · Decoded bytes: {analysis.inspection.decodedBytes.toLocaleString()}</p>
        <p>{analysis.inspection.diagnostic}</p>
        {!analysis.fields?.length&&<small>No eligible gallery field references found in readable source. This is separate from file format recognition.</small>}
        {analysis.inspection.trailingData&&<p>Additional data detected after the compressed stream. It may contain a save-token signature. Hydra will not alter or bypass it.</p>}
        <p>{analysis.inspection.matchedFields.length} of {analysis.inspection.fieldCount} candidate field name(s) found as string tokens. This is not an unlocked scene count or proof of stored values.</p>
        {analysis.comparison&&<div>
          <strong>Comparison · {analysis.comparison.id}</strong>
          <p>{analysis.comparison.identical?"Persistent files are byte-for-byte identical.":"Persistent files differ. The reason and active game state are not established."}</p>
          <p>Comparison stage: {analysis.comparison.other.stage} · {analysis.comparison.other.diagnostic}</p>
          <p>{analysis.comparison.other.matchedFields.length} of {analysis.comparison.other.fieldCount} candidate field name(s) found in the comparison copy.</p>
        </div>}
        {analysis.inspection.state&&<div className="itch-connection__panel">
          <strong>Stored field inspection</strong>
          <p>Structure: {analysis.inspection.state.structure==="persistent-state"?"Ren’Py Persistent state":analysis.inspection.state.structure==="plain-dictionary"?"Plain dictionary":"Unresolved structure"}</p>
          <small>{analysis.inspection.state.diagnostic}</small>
          {!analysis.inspection.state.fields.length&&<p>No selected fields could be resolved as root-state entries.</p>}
          {analysis.inspection.state.fields.map(field=>{
            const other=analysis.comparison?.other.state?.fields.find(x=>x.name===field.name);
            const comparable=field.value!==undefined&&other?.value!==undefined&&field.kind===other.kind;
            return <div key={field.name} style={{border:"1px solid #555",padding:10,borderRadius:6,overflowWrap:"anywhere"}}>
              <strong>{field.name}</strong>
              <p>Stored type: {field.kind} · Literal value: {field.value!==undefined?String(field.value):field.kind==="none"?"None":"Not displayed or unresolved"}</p>
              {analysis.comparison&&<small>{comparable?"Comparison literal: "+String(other?.value)+(field.value===other?.value?" (same)":" (different)"):"Comparison value unavailable or not directly comparable"}</small>}
            </div>;
          })}
          <small>A stored literal is not evidence of a valid unlock operation. No values or signatures are modified.</small>
        </div>}
        {!!analysis.fields?.length&&<details><summary>Gallery field evidence</summary>
          <div style={{display:"flex",flexDirection:"column",gap:6,maxHeight:240,overflowY:"auto"}}>
            {analysis.fields.map(field=><small key={field.name}>{field.name} · {analysis.inspection?.matchedFields.includes(field.name)?"Matching token found":"No matching token found"} · {field.file}:{field.line}</small>)}
          </div>
        </details>}
        <small>No values have been edited. Signed, custom or unrecognised formats may require a developer-supported import or progression feature.</small>
      </div>}
    </section>
    <h3>Gallery-unlocked profile</h3>
    <p>Not available yet. Persistent analysis and comparison are read-only. Generating and activating a modified profile requires a compatible, verified editing method.</p>
  </section>;
}

function ProfileGenerationTest(){
  const [enabled,setEnabled]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<Awaited<ReturnType<typeof window.electron.runRenpyProfileFixture>>|null>(null);
  const [exportMessage,setExportMessage]=useState("");
  async function exportDemo(){
    if(busy)return;
    setBusy(true);setExportMessage("");
    try{const response=await window.electron.exportRenpyPlayableFixture();setExportMessage(response.message);}
    catch{setExportMessage("Could not export the playable test project.");}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    let active=true;
    void window.electron.renpyProfileFixtureStatus().then(status=>{if(active)setEnabled(status.enabled);}).catch(()=>{});
    return ()=>{active=false;};
  },[]);
  async function run(){
    if(busy)return;
    setBusy(true);setResult(null);
    try{setResult(await window.electron.runRenpyProfileFixture());}
    catch{setResult({ok:false,message:"Could not run the synthetic profile test."});}
    finally{setBusy(false);}
  }
  if(!enabled)return null;
  return <section className="itch-connection__panel" aria-label="Gallery profile generation test">
    <h2>Gallery profile generation test (test build only)</h2>
    <p>Runs the save-profile workflow on an isolated synthetic three-entry gallery. Creates and verifies an original profile, generates a separate fixture profile, checks story progression, exports and reopens the copy, and rejects a corrupted test export. No selected game, live save, or existing backup is used. This is a data-level test, not a playable Ren’Py game or a real-game unlock.</p>
    <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void run()}>{busy?"Running test…":"Run profile generation test"}</button>
    <h3>Playable Ren’Py demo</h3>
    <p>Export a separate, three-colour gallery test project with original and unlocked JSON profiles. Open it with the official Ren’Py 8 SDK (not bundled). The game imports these profiles using its own supported menu and saves its own persistent data. It never accesses existing games or saves.</p>
    <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void exportDemo()}>Export playable test project</button>
    {exportMessage&&<p role="status" style={{overflowWrap:"anywhere"}}>{exportMessage}</p>}
    {result&&<div className="itch-connection__panel" role="status">
      <strong>{result.message}</strong>
      {result.checks&&<>
        <p>{result.checks.filter(x=>x.pass).length}/{result.checks.length} checks passed</p>
        <p>Synthetic gallery: {result.before}/3 before → {result.after}/3 after · Story chapter: {result.chapterBefore} → {result.chapterAfter}</p>
        {result.checks.map(check=><div key={check.label}><strong style={{color:check.pass?"#7fcf8d":"#ff9696"}}>{check.pass?"PASS":"FAIL"}</strong> · {check.label}</div>)}
      </>}
    </div>}
  </section>;
}

export function RenpyWorkspace(){
  const navigate=useNavigate(),location=useLocation();
  const {library}=useLibrary();
  const games=library.filter(g=>g.shop==="custom"&&!g.isDeleted&&!!g.executablePath&&!!g.itchListing&&!g.itchUpdateFixture).sort((a,b)=>a.title.localeCompare(b.title));
  const initial=new URLSearchParams(location.search).get("game")??"";
  const [chosen,setChosen]=useState(initial);
  const selected=games.find(g=>g.objectId===chosen);
  return <div className="itch-connection">
    <header className="itch-connection__header"><div><span className="itch-connection__eyebrow">ITCH.IO CONNECTION / TOOLS</span><h1>Gallery Unlock &amp; Cheat Code Tool</h1><p>Ren’Py Toolkit · Experimental local tools</p></div>
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate("/itch-connection")}>Back to itch.io Connection</button>
    </header>
    <section className="itch-connection__panel" aria-label="Choose game">
      <h2>1. Choose your game</h2>
      <div className="itch-connection__filters"><select aria-label="Installed game" value={selected?.objectId??""} onChange={e=>setChosen(e.target.value)}>
        <option value="">Select an installed itch.io game</option>
        {games.map(game=><option key={game.objectId} value={game.objectId}>{game.title}</option>)}
      </select></div>
      {!games.length&&<p>No installed itch.io games are available. Install a game first.</p>}
      {selected&&<p>Selected: {selected.title}. Ren’Py compatibility is checked when scanning.</p>}
    </section>
    <details className="itch-connection__panel"><summary>Developer tests (optional)</summary><ProfileGenerationTest/></details>
    {selected&&<div key={selected.objectId} style={{display:"flex",flexDirection:"column",gap:16}}>
      <section className="itch-connection__panel"><h2>2. Find cheat codes and gallery features</h2><RenpyToolkit objectId={selected.objectId} standalone/></section>
      <SaveCopies objectId={selected.objectId}/>
    </div>}
  </div>;
}
