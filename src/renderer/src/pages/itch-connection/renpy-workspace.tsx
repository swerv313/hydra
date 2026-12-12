import { useState } from "react";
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
  const [profile,setProfile]=useState<{id:string;files:number;bytes:number}|null>(null);
  async function detect(){
    if(busy)return;
    setBusy(true);setMessage("");setLocation(null);setDetected(null);
    try{
      const result=await window.electron.detectRenpySaves(objectId);
      setDetected(result);setMessage(result.message);
    }catch{setMessage("Could not locate standard save folders.");}
    finally{setBusy(false);}
  }
  async function backup(){
    if(busy||!location)return;
    setBusy(true);setMessage("");
    try{
      const result=await window.electron.backupRenpyProfile(objectId,location);
      if(result.profile)setProfile(result.profile);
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
        setMessage(result.message);
      }else{
        const result=await window.electron.openRenpyProfiles(objectId);setMessage(result.message);
      }
    }catch{setMessage("Could not complete the requested operation.");}
    finally{setBusy(false);}
  }
  return <section className="itch-connection__panel" aria-label="Save profiles">
    <h2>3. Gallery Manager — save profiles</h2>
    <p>Locate standard save folders and create a separate verified copy of the recognised save and persistent files. Close the game first.</p>
    <button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void detect()}>{busy?"Working…":"Locate game saves"}</button>
    {detected?.locations?.map(loc=><label key={loc.id} className="itch-connection__panel"><span><input type="radio" name={"save-location-"+objectId} checked={location===loc.id} disabled={busy||!loc.files} onChange={()=>setLocation(loc.id)}/> {loc.id==="local"?"Game folder saves":"Windows AppData saves"}</span><p style={{overflowWrap:"anywhere"}}>{loc.folder}</p><small>{loc.files} recognised file(s) · {(loc.bytes/1048576).toFixed(2)} MiB · {loc.persistent?"Persistent file found":"No persistent file found"}</small></label>)}
    {detected?.uncertain&&<small>Save configuration is incomplete or ambiguous. Confirm the correct game folder before copying. Custom locations may require manual import.</small>}
    {detected?.locations?.length? <button type="button" className="hydra-custom-button" disabled={busy||!location} onClick={()=>void backup()}>Create verified save profile</button>:null}
    {profile&&<div className="itch-connection__panel"><strong>Verified original profile created</strong><p>{profile.files} files · {(profile.bytes/1048576).toFixed(2)} MiB</p><small>{profile.id} · Original game data unchanged</small></div>}
    <h3>Manual save import</h3>
    <p>Import a .save file or persistent file while the game is closed. Hydra stores a verified independent copy in its own data folder. It does not deserialize or edit the file, overwrite your original, or activate a different profile.</p>
    <div className="itch-connection__actions">
      <button className="hydra-custom-button" type="button" disabled={busy} onClick={()=>void run("import")}>Import save / persistent file</button>
      <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={busy} onClick={()=>void run("open")}>Open saved copies folder</button>
    </div>
    {copy&&<div className="itch-connection__panel"><strong>Latest imported original copy</strong><p>{copy.name} · {(copy.bytes/1024).toFixed(1)} KiB</p><small>SHA-256 verified on import</small></div>}
    {message&&<p role="status">{message}</p>}
    <h3>Gallery-unlocked profile</h3>
    <p>Not available yet. This version detects potential gallery features and prepares original save copies. Generating a modified profile, compatibility warnings and switching profiles will be added when the editing engine is ready.</p>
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
    {selected&&<div key={selected.objectId} style={{display:"flex",flexDirection:"column",gap:16}}>
      <section className="itch-connection__panel"><h2>2. Find cheat codes and gallery features</h2><RenpyToolkit objectId={selected.objectId} standalone/></section>
      <SaveCopies objectId={selected.objectId}/>
    </div>}
  </div>;
}
