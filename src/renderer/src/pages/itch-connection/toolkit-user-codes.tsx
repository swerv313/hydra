import { useState } from "react";
import type { SavedToolkitCode, ToolkitCodeRequest } from "../../../../shared/toolkit-codes";

export function ToolkitUserCodes({objectId}:{objectId:string}){
  const [codes,setCodes]=useState<SavedToolkitCode[]|null>(null);
  const [label,setLabel]=useState("");
  const [code,setCode]=useState("");
  const [visible,setVisible]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  async function manage(request:ToolkitCodeRequest){
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      const result=await window.electron.manageToolkitCodes(request);
      if(!result.ok){setMessage(result.message);return;}
      setCodes(result.codes);
      if(request.action==="add"){setLabel("");setCode("");}
      if(request.action==="remove")setVisible(null);
    }catch{setMessage("Could not manage saved codes.");}
    finally{setBusy(false);}
  }
  async function copy(value:string){
    try{await navigator.clipboard.writeText(value);setMessage("Copied. Enter it in the game's own menu.");}
    catch{setMessage("Clipboard unavailable. Reveal the code to copy manually.");}
  }
  return <section className="itch-connection__panel">
    <h2>My game codes</h2>
    <p>Save codes you obtained legitimately for this game. Stored encrypted on this Windows device, separate from scanning and game saves. Hydra does not validate or apply them.</p>
    {codes===null?<button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void manage({objectId,action:"list"})}>Open my codes</button>:<>
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {!codes.length&&<p>No saved codes for this game.</p>}
        {codes.map(item=><div className="itch-connection__panel" key={item.id}>
          <strong>{item.label}</strong>
          <code style={{overflowWrap:"anywhere",userSelect:"text"}}>{visible===item.id?item.code:"••••••••"}</code>
          <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
            <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>setVisible(visible===item.id?null:item.id)}>{visible===item.id?"Hide":"Reveal"}</button>
            <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void copy(item.code)}>Copy code</button>
            <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void manage({objectId,action:"remove",id:item.id})}>Remove</button>
          </div>
        </div>)}
        <label>Label <input value={label} maxLength={80} disabled={busy} onChange={e=>setLabel(e.target.value)} placeholder="e.g. Developer cheat code"/></label>
        <label>Code <input type="password" autoComplete="off" value={code} maxLength={256} disabled={busy} onChange={e=>setCode(e.target.value)}/></label>
        <button type="button" className="hydra-custom-button" disabled={busy||!label.trim()||!code.trim()||codes.length>=20} onClick={()=>void manage({objectId,action:"add",label,code})}>Save code</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>{setCodes(null);setVisible(null);setCode("");setLabel("");setMessage("");}}>Close my codes</button>
      </div>
    </>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
