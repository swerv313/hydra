import { useEffect, useState } from "react";
import "../../components/hydra-custom-buttons.css";

const fields=[
  ["Application name","Hydra Beta"],
  ["Homepage URL","https://github.com/swerv313/hydra"],
  ["Application description","An independent open-source Hydra Launcher beta with itch.io catalogue integration, game library management, downloads, installation and game updates."],
  ["Authorization callback URL","hydracustombeta://itch-oauth-callback"],
] as const;

export function ItchOAuthSetupGuide(){
  const [beta,setBeta]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [message,setMessage]=useState("");
  useEffect(()=>{
    let active=true;
    void window.electron.getVersion().then(version=>{if(active)setBeta(/^4\.4\.2-beta\.\d+(?:-staging)?$/.test(version));}).catch(()=>{});
    return ()=>{active=false;};
  },[]);
  if(!beta)return null;
  async function copy(label:string,value:string){
    try{await navigator.clipboard.writeText(value);setMessage(label+" copied.");}
    catch{setMessage("Clipboard unavailable. Select and copy the field manually.");}
  }
  async function openSettings(){
    try{await window.electron.openExternal("https://itch.io/user/settings");}
    catch{setMessage("Open https://itch.io/user/settings in your browser.");}
  }
  return <div style={{display:"flex",flexDirection:"column",gap:10}}>
    <button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-expanded={expanded} onClick={()=>{setExpanded(!expanded);setMessage("");}}>{expanded?"Hide OAuth setup guide":"View OAuth setup guide"}</button>
    {expanded&&<section className="itch-connection__panel" aria-label="Advanced OAuth setup guide" style={{display:"flex",flexDirection:"column",gap:10}}>
      <h3>Advanced connection settings — OAuth setup</h3>
      <p>For the Hydra Beta maintainer only. Normal users do not need to create an OAuth application. Once the beta's public Client ID and callback are configured in the launcher, use Sign in with itch.io with your own account.</p>
      <ol style={{paddingLeft:22,lineHeight:1.6}}>
        <li>Open your itch.io account settings.</li>
        <li>Find OAuth applications and choose to register a new application. Keep the existing test/stable OAuth application unchanged.</li>
        <li>Enter the following values.</li>
      </ol>
      <button type="button" className="hydra-custom-button" onClick={()=>void openSettings()}>Open itch.io account settings</button>
      {fields.map(([label,value])=><div key={label} style={{display:"flex",flexDirection:"column",gap:4}}>
        <strong>{label}</strong>
        <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8}}>
          <code style={{flex:"1 1 250px",whiteSpace:"pre-wrap",overflowWrap:"anywhere",userSelect:"text",padding:8}}>{value}</code>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-label={"Copy "+label} onClick={()=>void copy(label,value)}>Copy</button>
        </div>
      </div>)}
      <ol start={4} style={{paddingLeft:22,lineHeight:1.6}}>
        <li>Click Register application.</li>
        <li>Give only the public Client ID to the Hydra Beta maintainer for integration. Do not share any secret, API key, authorization code or token.</li>
        <li>Install the beta build containing the registered Client ID, then sign in and verify the browser returns to Hydra Beta.</li>
      </ol>
      <p>Registering an application does not change the current launcher configuration by itself. This guide does not collect or save credentials.</p>
      {message&&<p role="status">{message}</p>}
    </section>}
  </div>;
}
