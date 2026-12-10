import { ItchUpdateButton } from "./itch-game-updates";
import { useEffect, useRef, useState } from "react";
import { readDownloadPreferences } from "./download-preferences";
import { useNavigate } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { useItchBrowserDownloads } from "../downloads/itch-browser-downloads";
import { catalogueInstallState, canRequestCatalogueInstall } from "./catalogue-install-state";

type Operation = { busy: boolean; phase: string; progress: number; bps: number; eta: number; cancellable: boolean };
type Props = {
  profileId: number | null;
  profileName: string;
  title: string;
  url: string;
  listing: import("@types").ItchListingMetadata;
  accountBusy: boolean;
  operation: Operation;
  openConnection: () => void;
};

export function CatalogueOwnership({ profileId, profileName, title, url, listing, accountBusy, operation, openConnection }: Props) {
  const navigate = useNavigate();
  const { library, updateLibrary } = useLibrary();
  const downloads = useItchBrowserDownloads();
  const installState = catalogueInstallState(library,downloads,url);
  const [importing, setImporting] = useState(false);
  const [starting,setStarting] = useState(false);
  const [manualFallback,setManualFallback] = useState(false);
  const mounted = useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const preferences = readDownloadPreferences();
  function openInstallPage(manualOnly = false) {
    navigate("/browser",{state:{url:listing.url,listing,startInstall:true,manualOnly,downloadPlatform:preferences.platform,preferLatest:preferences.preferLatest,downloadLanguage:preferences.language,returnTo:"/itch-catalogue"}});
  }
  async function importZip() {
    if (locked.current) return;
    locked.current = true; setImporting(true); setMessage("Preparing archive installation…");
    try {
      const result = await window.electron.importItchListingZip(listing);
      if (!result.ok) { setMessage(result.message); return; }
      await updateLibrary();
      navigate(buildGameDetailsPath({shop:"custom",objectId:result.objectId,title:result.title}));
    } catch { setMessage("Could not register the game. Extracted files were kept; use Add custom game to select the executable."); }
    finally { setImporting(false); locked.current = false; }
  }
  const [game, setGame] = useState<{ id: number; installed: boolean; owned: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const locked = useRef(false);
  const disabled = starting || working || importing || accountBusy || operation.busy || installState.busy;
  const primaryDisabled = starting || working || importing || operation.busy || !canRequestCatalogueInstall(installState,preferences.background);
  const [advanced,setAdvanced] = useState(false);
  const primaryLabel = starting ? "Preparing download…" : installState.kind === "queued" ? "Queued · View downloads" : installState.kind === "downloading" ? (installState.job?.phase==="paused"?"Paused · View downloads":installState.job?.phase==="interrupted"?"Interrupted · View downloads":"Downloading…") : installState.kind === "installing" || importing ? "Installing…" : installState.kind === "ready" ? "Install downloaded archive" : installState.kind === "play" || game?.installed ? "Play" : preferences.background && installState.queueBusy ? "Add to download queue" : preferences.platform==="windows" ? "Install" : "Download";
  async function primaryAction() {
    if (locked.current || primaryDisabled) return;
    if (installState.kind === "queued" || installState.kind === "downloading" || installState.kind === "installing") { navigate("/downloads"); return; }
    if (installState.kind === "ready" && installState.job) {
      locked.current = true; setImporting(true); setMessage("");
      try {
        const result = await window.electron.installDownloadedItchZip(installState.job.id);
        if (!result.ok) {setMessage(result.message);return;}
        await updateLibrary();
        navigate(buildGameDetailsPath({shop:"custom",objectId:result.objectId,title:result.title}));
      } catch {setMessage("Could not install this archive. Check Downloads for details.");}
      finally {setImporting(false);locked.current=false;}
      return;
    }
    if (installState.kind === "play" && installState.game?.executablePath) {
      locked.current = true; setWorking(true); setMessage("");
      try {
        const local = installState.game;
        const running = await window.electron.getGamesRunning();
        if (running.some(item=>item.id===local.id)) { setMessage("This game is already running."); return; }
        await window.electron.openGame("custom",local.objectId,local.executablePath!,local.launchOptions);
      } catch { setMessage("Could not launch this game. Check its executable in Game details."); }
      finally { setWorking(false); locked.current = false; }
      return;
    }
    if (game?.installed && profileId !== null) { await run("play"); return; }
    if (!preferences.background) {openInstallPage();return;}
    locked.current=true;setStarting(true);setMessage("");setManualFallback(false);
    try {
      const result = await window.electron.startBackgroundItchDownload(listing,preferences.platform,preferences.preferLatest,preferences.language,preferences.concurrency);
      if (!mounted.current) return;
      setMessage(result.message);
      if (result.ok) navigate("/downloads");
      else setManualFallback(result.fallback);
    } catch {if(mounted.current){setMessage("Unable to prepare the background download. Open the official listing.");setManualFallback(true);}}
    finally {locked.current=false;if(mounted.current)setStarting(false);}
  }
  async function verify() {
    if (profileId === null || disabled || locked.current) return;
    locked.current = true;
    setWorking(true);
    setMessage("Checking availability on itch.io…");
    setGame(null);
    try {
      const result = await window.electron.lookupCatalogueOwnership(profileId, title, url);
      setGame(result.ok ? result.game : null);
      setMessage(result.game && result.ok ? (result.game.owned ? "Ownership verified." : "Free game verified.") : result.message);
    } catch { setMessage("Availability check failed. Try again."); }
    finally { setWorking(false); locked.current = false; }
  }
  async function run(action: "install" | "play") {
    if (profileId === null || !game || disabled || locked.current) return;
    locked.current = true;
    setWorking(true);
    setMessage(action === "install" ? "Preparing installation…" : "Preparing game launch…");
    try {
      const result = await window.electron.runItchOperation(action, profileId, game.id);
      setMessage(result.message);
      if (result.ok && action === "install") {
        const verified = await window.electron.lookupCatalogueOwnership(profileId, title, url);
        setGame(verified.ok ? verified.game : null);
        if (!verified.game?.installed) setMessage(result.message + " Refresh availability to confirm the installation.");
      }
    } catch { setMessage("Operation failed. Check your account and Butler."); }
    finally { setWorking(false); locked.current = false; }
  }
  return <section className="itch-connection__panel" aria-label="Catalogue installation">
    <h2>Install and play</h2>
    <div className="itch-connection__actions">
      <button type="button" className="hydra-custom-button" disabled={primaryDisabled} onClick={()=>void primaryAction()}>{primaryLabel}</button>
      {installState.kind==="play"&&installState.game&&<ItchUpdateButton game={installState.game}/>}
      {installState.game && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>navigate(buildGameDetailsPath(installState.game!))}>Game details</button>}
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-expanded={advanced} onClick={()=>setAdvanced(value=>!value)}>{advanced ? "Hide installation options" : "Installation options"}</button>
    </div>
    {installState.job && <p role="status">{installState.job.message}</p>}
    {installState.kind === "install" && !game?.installed && <p>Preferred platform: {preferences.platform}. {preferences.background ? "Eligible downloads start without opening the browser. Archives are saved under Downloads / Hydra itch downloads." : "Hydra opens the official listing."} {preferences.platform==="windows" ? "Windows ZIP, RAR and 7z archives can be installed automatically." : "Files are saved for use on the selected platform."}</p>}
    {installState.kind === "install" && installState.queueBusy && <p role="status">{!preferences.background ? "Enable background downloads in itch.io Connection to queue another game." : installState.queueFull ? "The queue is full. Cancel a waiting game or wait for the next download to start." : "This game can download in parallel when a slot is available. Installations run one at a time."}</p>}
    {installState.kind === "ready" && <p>The archive is ready. Confirm installation to continue.</p>}
    {installState.kind === "play" && <span className="itch-connection__tag is-installed">Installed</span>}
    {advanced && <>
    {profileId === null ? <>
      <p>{accountBusy ? "Restoring your account…" : "Sign in to use the optional Butler installation route."}</p>
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={openConnection}>Manage itch.io connection</button>
    </> : <>
      <p>Account: {profileName || "itch.io"}</p>
      <div className="itch-connection__actions">
        {game && <button type="button" className="hydra-custom-button" disabled={disabled} onClick={()=>void run(game.installed ? "play" : "install")}>{game.installed ? "Play with Butler" : "Install with Butler"}</button>}
        <button type="button" className={"hydra-custom-button" + (game ? " hydra-custom-button--secondary" : "")} disabled={disabled} onClick={()=>void verify()}>{game ? "Refresh availability" : "Check availability"}</button>
      </div>
      {game && <span className="itch-connection__tag is-installed">{game.installed ? "Installed" : game.owned ? "Owned" : "Free download"}</span>}
      {operation.busy && working && <>
        <p>{operation.phase}</p>
        <progress max={1} value={operation.progress}/>
        <p>{Math.round(operation.progress * 100)}% · {(operation.bps / 1048576).toFixed(2)} MiB/s</p>
        {operation.cancellable && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>void window.electron.cancelItchOperation().then(result=>setMessage(result.message)).catch(()=>setMessage("Could not cancel."))}>Cancel installation</button>}
      </>}
    </>}
    {!installState.game&&<div className="itch-connection__actions"><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={importing || working || operation.busy || installState.queueBusy} onClick={()=>void importZip()}>{importing ? "Installing archive…" : "Install downloaded archive"}</button></div>}
    <p>For files you have legitimately downloaded, the Windows archive installer can extract and register the game without Butler.</p>
    <p>Free public downloads do not require ownership. Paid or restricted games must be purchased or claimed on their official listing.</p>
    </>}
    {message && <p role="status">{message}</p>}
    {preferences.background && !manualFallback && installState.kind === "install" && !installState.queueBusy && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={starting||working||importing||operation.busy} onClick={()=>openInstallPage(true)}>Choose file on official listing</button>}
    {manualFallback && installState.kind === "install" && <div className="itch-connection__actions">
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={starting||installState.busy} onClick={()=>openInstallPage(true)}>Choose file on official listing</button>
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={starting||installState.busy} onClick={()=>openInstallPage()}>Retry automatic download in browser</button>
    </div>}
  </section>;
}
