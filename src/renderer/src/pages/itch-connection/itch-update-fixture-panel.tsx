import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { ItchUpdateButton } from "./itch-game-updates";

type Status=Awaited<ReturnType<typeof window.electron.getItchUpdateFixture>>;
export function ItchUpdateFixturePanel(){
  const [status,setStatus]=useState<Status|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const {library,updateLibrary}=useLibrary();
  const navigate=useNavigate();
  const game=library.find(item=>item.objectId===status?.objectId&&item.shop==="custom"&&!item.isDeleted);
  const refresh=async()=>{setStatus(await window.electron.getItchUpdateFixture());};
  useEffect(()=>{
    let alive=true;
    const read=()=>void window.electron.getItchUpdateFixture().then(value=>{if(alive)setStatus(value);}).catch(()=>{});
    read();
    const unsubscribe=window.electron.onItchGameUpdatesChanged(read);
    return ()=>{alive=false;unsubscribe();};
  },[]);
  if(!status?.enabled)return null;
  async function action(run:()=>Promise<{ok:boolean;message:string}>){
    if(busy)return;
    setBusy(true);setMessage("");
    try{const result=await run();setMessage(result.message);await refresh();await updateLibrary();}
    catch{setMessage("Fixture action failed.");}finally{setBusy(false);}
  }
  return <section className="itch-connection__panel" aria-label="Update testing mode" style={{display:"flex",flexDirection:"column",gap:10}}>
    <h2>Update testing mode (test build only)</h2>
    <p>Creates a small local synthetic game with sample save and persistent files. The normal update button uses an isolated mock itch.io page, real archive download, extraction and replacement. No actual game or network service is required. The fixture is not playable.</p>
    {!status.exists?<button type="button" className="hydra-custom-button" disabled={busy} onClick={()=>void action(()=>window.electron.createItchUpdateFixture())}>Create test game (v1.0.0)</button>:<>
      <p><strong>Installed:</strong> {status.installed??"Unknown"} · <strong>Published:</strong> {status.latest??"Unknown"} · {status.mode==="corrupt"?"Corrupt archive test":"Valid release"}</p>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
        <button type="button" className="hydra-custom-button" disabled={busy||!status.objectId} onClick={()=>void action(()=>window.electron.checkItchGameUpdates(status.objectId))}>Check for test update</button>
        {game&&<ItchUpdateButton game={game}/>}
        {game&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate(buildGameDetailsPath(game))}>Game details</button>}
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void action(()=>window.electron.publishItchUpdateFixture("normal"))}>Publish next valid release</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void action(()=>window.electron.publishItchUpdateFixture("corrupt"))}>Publish corrupt release (failure test)</button>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void action(async()=>({ok:true,message:"Read current fixture files and Library record."}))}>Verify saves and storage</button>
        {!!status.archives&&<button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={busy} onClick={()=>void action(()=>window.electron.clearItchUpdateFixtureDownloads())}>Clear retained test downloads</button>}
      </div>
      <p>To test cancellation, cancel the update in Downloads while the local archive streams. To test failure, publish a corrupt release, check for updates and click Update game. After a failure, skip the retained archive before publishing a valid release; any retained archive is reported below.</p>
      {status.error&&<p role="alert">{status.error}</p>}
      {status.checks&&<div style={{display:"flex",flexDirection:"column",gap:6}}>
        <h3>Current verification report</h3>
        <p>{status.checks.filter(item=>item.pass).length}/{status.checks.length} checks passed · {status.installations} installation folder(s) · {status.archives} retained archive/download file(s)</p>
        {status.checks.map(item=><div key={item.label}><strong style={{color:item.pass?"#7fcf8d":"#ff9696"}}>{item.pass?"PASS":"FAIL"}</strong> · {item.label}</div>)}
        <small>These checks inspect the fixture's current files. Verify again after the update finishes; the initial report is only a baseline.</small>
      </div>}
    </>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
