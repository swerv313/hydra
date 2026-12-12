import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Game } from "@types";
import { useLibrary } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { downloadLanguageOptions, readDownloadPreferences } from "./download-preferences";
import "../../components/hydra-custom-buttons.css";

type UpdateGame=Pick<Game,"objectId"|"shop"|"title"|"itchListing"|"itchInstalledRelease"|"itchGameUpdate"|"itchUpdateFixture"|"itchUpdateCleanup"|"executablePath"|"isDeleted">;
const isInstalled=(game:UpdateGame)=>game.shop==="custom"&&!game.isDeleted&&!!game.executablePath&&!!game.itchListing;
const badgeStyle={background:"#245d38",color:"#fff",borderRadius:4,padding:"3px 6px",fontSize:11,fontWeight:600,whiteSpace:"nowrap" as const};
export function ItchUpdateBadge({game}:{game:UpdateGame}){
  return isInstalled(game)&&game.itchGameUpdate?.status==="available"?<span title={"Update available: "+game.itchGameUpdate.latestVersion} style={badgeStyle}>Update available</span>:null;
}
const statusLabel=(game:UpdateGame)=>!game.itchInstalledRelease?"Installed version unknown":game.itchGameUpdate?.status==="available"?"Update available":game.itchGameUpdate?.status==="current"?"Up to date (public release)":game.itchGameUpdate?.status==="unavailable"?"Check unavailable":game.itchGameUpdate?.status==="unknown"?"No reliable comparison":"Not checked yet";

export function ItchUpdateButton({game}:{game:UpdateGame}){
  const navigate=useNavigate();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  if(!isInstalled(game)||game.itchGameUpdate?.status!=="available"||game.itchUpdateCleanup)return null;
  async function start(){
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      const result=await window.electron.startItchGameUpdate(game.objectId,readDownloadPreferences().concurrency);
      if(result.ok)navigate("/downloads");else setMessage(result.message);
    }catch{setMessage("Could not start the game update.");}
    finally{setBusy(false);}
  }
  return <div style={{display:"flex",flexDirection:"column",gap:4}}>
    <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void start()}>{busy?"Starting update…":"Update game"}</button>
    {message&&<small role="status">{message}</small>}
  </div>;
}

export function ItchGameUpdateDetails({game}:{game:UpdateGame}){
  const navigate=useNavigate();
  const {updateLibrary}=useLibrary();
  const [editing,setEditing]=useState(false);
  const chooseArchive=async()=>{if(busy)return;setBusy(true);setMessage("");try{const result=await window.electron.chooseOriginalItchArchive(game.objectId);setMessage(result.message);if(result.filename)setFilename(result.filename);if(result.ok){setEditing(false);await updateLibrary();}}catch{setMessage("Could not identify the selected archive.");}finally{setBusy(false);}};
  const [filename,setFilename]=useState(game.itchInstalledRelease?.archiveName??"");
  const [version,setVersion]=useState(game.itchInstalledRelease?.version??"");
  const [language,setLanguage]=useState(game.itchInstalledRelease?.language??"original");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const update=game.itchGameUpdate;
  const check=async()=>{
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await window.electron.checkItchGameUpdates(game.objectId);setMessage(result.message);await updateLibrary();}
    catch{setMessage("Game update check failed.");}finally{setBusy(false);}
  };
  const save=async()=>{
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await window.electron.setItchInstalledRelease(game.objectId,filename.trim(),version.trim(),language);setMessage(result.message);if(result.ok){setEditing(false);await updateLibrary();}}
    catch{setMessage("Could not save installed version.");}finally{setBusy(false);}
  };
  if(!isInstalled(game))return null;
  return <section aria-label="Game updates" style={{display:"flex",flexDirection:"column",gap:8,padding:"12px 0"}}>
    <h3>Game updates</h3>
    <div><ItchUpdateBadge game={game}/> {update?.status!=="available"&&statusLabel(game)}</div>
    <p>Installed: {game.itchInstalledRelease?.version??"Unknown"} · {game.itchUpdateFixture?"Latest local test release":"Latest public release"}: {update?.latestVersion??"Unknown"}</p>
    {update?.checkedAt&&<small>Last checked: {new Date(update.checkedAt).toLocaleString()}</small>}
    {update?.message&&<p>{update.message}</p>}
    {game.itchUpdateCleanup&&<p role="status">The new version is installed, but the previous folder could not be safely removed. Previous executable: {game.itchUpdateCleanup.oldExecutable}. Further updates are paused to avoid accumulating copies.</p>}
    {!game.itchInstalledRelease&&<p>Hydra tries to identify the installed version automatically. No manual setup is required to run the check.</p>}
    {game.itchInstalledRelease?.source==="recovered"&&<small>Version recovered from local installation evidence.</small>}
    {update?.notes&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate("/browser",{state:{url:update.notes!.url,returnTo:"/library"}})}>Latest visible devlog: {update.notes.title}</button>}
    <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
      <ItchUpdateButton game={game}/>
      <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void check()}>{busy?"Working…":"Check for game updates"}</button>
      {!game.itchInstalledRelease&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void chooseArchive()}>Select original archive (optional)</button>}
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>{if(!editing){setFilename(game.itchInstalledRelease?.archiveName??filename);setVersion(game.itchInstalledRelease?.version??version);setLanguage(game.itchInstalledRelease?.language??language);}setEditing(old=>!old);}}>{editing?"Hide advanced options":"Advanced version options"}</button>
      {update?.status==="available"&&!game.itchUpdateFixture&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate("/browser",{state:{url:game.itchListing!.url,listing:game.itchListing,returnTo:"/library"}})}>View new release on itch.io</button>}
    </div>
    {editing&&<div style={{display:"flex",flexDirection:"column",gap:8}}>
      <p>Use the filename and version of the archive you actually installed, not the newest version shown on the website. This only records a baseline; it does not change game files.</p>
      <label>Original Windows archive filename <input value={filename} onChange={e=>setFilename(e.target.value)} style={{background:"#222",color:"#fff",border:"1px solid #555",borderRadius:4,padding:6}} placeholder="Game-v1.2.0-win.zip" maxLength={240}/></label>
      <label>Installed version <input value={version} onChange={e=>setVersion(e.target.value)} style={{background:"#222",color:"#fff",border:"1px solid #555",borderRadius:4,padding:6}} placeholder="1.2.0" maxLength={27}/></label>
      <label>Release language <select style={{background:"#222",color:"#fff",border:"1px solid #555",borderRadius:4,padding:6}} value={language} onChange={e=>setLanguage(e.target.value)}>{downloadLanguageOptions.filter(([key])=>key!=="manual").map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <button type="button" className="hydra-custom-button" disabled={busy||!filename.trim()||!version.trim()} onClick={()=>void save()}>Save installed version</button>
    </div>}
    {message&&<p role="status">{message}</p>}
  </section>;
}

export function ItchGameUpdatesPanel(){
  const {library,updateLibrary}=useLibrary();
  const navigate=useNavigate();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [showAll,setShowAll]=useState(false);
  const games=library.filter(isInstalled);
  const available=games.filter(game=>game.itchGameUpdate?.status==="available");
  const rows=showAll?games:available;
  const check=async()=>{
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await window.electron.checkItchGameUpdates();setMessage(result.message);await updateLibrary();}
    catch{setMessage("Game update check failed.");}finally{setBusy(false);}
  };
  return <section className="itch-connection__panel" aria-label="Installed itch.io game updates" style={{display:"flex",flexDirection:"column",gap:8,padding:12}}>
    <h2>itch.io game updates ({available.length})</h2>
    <p>Hydra checks matching public Windows releases every 24 hours while running. Checking does not change game files. Update game downloads and stages a matching release without opening the browser; standard Ren’Py saves are preserved and the previous installation is removed only after verification. Older installations are automatically scanned for local version evidence.</p>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
      <button type="button" className="hydra-custom-button" disabled={busy||!games.length} onClick={()=>void check()}>{busy?"Checking games…":"Check for game updates"}</button>
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>setShowAll(old=>!old)}>{showAll?"Show available updates":"Show all tracked games"} ({games.length})</button>
    </div>
    {message&&<p role="status">{message}</p>}
    {!rows.length&&<p>{games.length?"No confirmed updates. Show all tracked games to see unknown or unchecked versions.":"No installed archive games are linked to itch.io yet."}</p>}
    <div style={{display:"flex",flexDirection:"column",gap:8,maxHeight:300,overflowY:"auto"}}>
      {rows.map(game=><div key={game.objectId} style={{display:"flex",alignItems:"center",gap:12,justifyContent:"space-between",flexWrap:"wrap",borderTop:"1px solid #7774",paddingTop:8}}>
        <div><strong>{game.title}</strong><p>{statusLabel(game)} · Installed: {game.itchInstalledRelease?.version??"Unknown"} · Latest: {game.itchGameUpdate?.latestVersion??"Unknown"}</p></div>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><ItchUpdateButton game={game}/><button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate(buildGameDetailsPath(game))}>Game details</button></div>
      </div>)}
    </div>
  </section>;
}
