import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import "../hydra-custom-buttons.css";
import "./beta-welcome.css";

const seenKey="hydra-beta-welcome-v1";
const isBeta=(version:string)=>/^4\.4\.2-beta\.\d+(?:-staging)?$/.test(version);
export function BetaWelcome({version}:{version:string}){
  const navigate=useNavigate();
  const [expanded,setExpanded]=useState(false);
  const [message,setMessage]=useState("");
  const beta=isBeta(version);
  useEffect(()=>{
    if(!beta)return;
    try{setExpanded(localStorage.getItem(seenKey)!=="seen");}catch{setExpanded(true);}
  },[beta]);
  if(!beta)return null;
  const close=()=>{setExpanded(false);try{localStorage.setItem(seenKey,"seen");}catch{}};
  const reportBody="Hydra Beta version: "+version+"\nWindows version: [fill in]\n\nSteps to reproduce:\n1. \n2. \n\nExpected result:\n\nActual result:\n\nOptional redacted screenshot:\n\nDo not include account tokens, passwords, private saves, logs containing personal paths or private details.";
  async function copyReport(){
    try{await navigator.clipboard.writeText(reportBody);setMessage("Report template copied. Review it before sharing privately or posting.");}
    catch{setMessage("Clipboard unavailable. Select and copy the template below.");setExpanded(true);}
  }
  async function report(){
    try{
      await window.electron.openExternal("https://github.com/swerv313/hydra/issues/new?title="+encodeURIComponent("[Beta "+version+"] ")+"&body="+encodeURIComponent(reportBody));
      setMessage("Review the report in your browser before submitting. GitHub issues may be public.");
    }catch{setMessage("Could not open GitHub. Copy the report template and send it to the beta maintainer.");setExpanded(true);}
  }
  return <aside className="hydra-beta-welcome" aria-label="Hydra Beta">
    <div className="hydra-beta-welcome__bar">
      <div><strong>Hydra Beta</strong><small>v{version} · Experimental fork</small></div>
      <div className="hydra-beta-welcome__actions">
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-expanded={expanded} onClick={()=>{if(expanded)close();else setExpanded(true);}}>{expanded?"Hide welcome":"Beta help"}</button>
        <button type="button" className="hydra-custom-button" onClick={()=>void report()}>Report a bug</button>
      </div>
    </div>
    {expanded&&<section className="hydra-beta-welcome__body">
      <h2>Welcome to Hydra Beta</h2>
      <p>Try the itch.io catalogue, manage your Library and download eligible Windows games using your own account. Beta has separate local settings, Library and update feed; it does not import your stable or development data.</p>
      <p>Start with a small game you are authorised to download. Game updates are experimental: back up saves independently before updating a real game. Some release formats, save layouts and accounts may not be supported.</p>
      <p>This is an unsigned Windows beta of an independent Hydra fork, not an official upstream build. Report bugs with reproduction steps and redacted screenshots; never submit credentials or private saves.</p>
      <div className="hydra-beta-welcome__actions">
        <button type="button" className="hydra-custom-button" onClick={()=>{close();navigate("/itch-catalogue");}}>Browse itch.io games</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>{close();navigate("/itch-connection");}}>Connect itch.io account</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>void copyReport()}>Copy bug report template</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={close}>Continue to Hydra</button>
      </div>
      <details><summary>Bug report template (no logs or account details)</summary><pre>{reportBody}</pre></details>
    </section>}
    {message&&<small role="status">{message}</small>}
  </aside>;
}
