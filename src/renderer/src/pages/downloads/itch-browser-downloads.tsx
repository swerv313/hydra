import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useLibrary, useToast } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { formatBytes } from "@shared";
import { DownloadIcon } from "@primer/octicons-react";
import "../../components/hydra-custom-buttons.css";
import "./itch-downloads.css";

type Job = Awaited<ReturnType<typeof window.electron.getItchBrowserDownloads>>[number];
const active = (job: Job) => ["downloading","paused","interrupted"].includes(job.phase);
const waiting = (job: Job) => job.phase === "queued" || job.phase === "starting";
const installing = (job: Job) => ["confirming","extracting","detecting","registering"].includes(job.phase);
const labels: Record<Job["phase"],string> = {
  queued:"Queued",starting:"Preparing download",downloading:"Downloading",paused:"Paused",interrupted:"Interrupted",downloaded:"Downloaded",confirming:"Awaiting confirmation",
  extracting:"Extracting",detecting:"Detecting executable",registering:"Registering game",installed:"Installed",cancelled:"Cancelled",failed:"Failed",
};

export function useItchBrowserDownloads() {
  const [jobs,setJobs] = useState<Job[]>([]);
  const { updateLibrary } = useLibrary();
  const lastInstalled = useRef("");
  useEffect(() => {
    let alive = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await window.electron.getItchBrowserDownloads();
        if (!alive) return;
        setJobs(next);
        const installed = next.filter(job=>job.phase === "installed").map(job=>job.id).join(",");
        if (installed !== lastInstalled.current) {
          lastInstalled.current = installed;
          void updateLibrary().catch(()=>{});
        }
      } catch { /* Keep the last snapshot if the IPC request fails. */ }
      finally { pending = false; }
    };
    void poll();
    const timer = setInterval(()=>void poll(),500);
    return () => { alive=false; clearInterval(timer); };
  },[updateLibrary]);
  return jobs;
}

export function ItchBrowserDownloads({jobs,runningGameIds}: {jobs: Job[];runningGameIds: ReadonlySet<string> | null}) {
  const {library,updateLibrary} = useLibrary();
  const {showErrorToast} = useToast();
  const [working,setWorking] = useState<string | null>(null);
  const lock = useRef(false);
  const busy = jobs.some(installing);
  async function action(id: string, run: ()=>Promise<unknown>) {
    if (lock.current) return;
    lock.current=true;setWorking(id);
    try { await run(); }
    catch(error) { showErrorToast("itch.io download",error instanceof Error ? error.message : "Action failed."); }
    finally { lock.current=false;setWorking(null); }
  }
  if (!jobs.length) return null;
  return <section className="itch-downloads" aria-label="itch.io browser downloads">
    <div className="itch-downloads__header"><h2>itch.io game downloads</h2><Link className="hydra-custom-button hydra-custom-button--secondary" to="/itch-catalogue">Browse itch.io</Link></div>
    <p>Background downloads run in parallel (1–5 slots, configurable in itch.io Connection). Installations run one at a time. Archives are saved under Downloads / Hydra itch downloads. Waiting and active transfers do not automatically resume after closing Hydra.</p>
    {jobs.map(job=>{
      const game = library.find(game=>game.shop==="custom" && game.objectId===job.objectId && !game.isDeleted);
      const isRunning = !!game && runningGameIds?.has(game.id);
      const progress = job.total > 0 ? Math.min(1,job.received/job.total) : undefined;
      return <article key={job.id} className="itch-downloads__card itch-downloads__browser-card">
        <div className="itch-downloads__art">{job.cover ? <img src={job.cover} alt="" loading="lazy" referrerPolicy="no-referrer"/> : <DownloadIcon size={28}/>}</div>
        <div className="itch-downloads__browser-content">
          <span className="itch-downloads__source">itch.io · {job.isUpdate?"Update · ":""}{labels[job.phase]}</span>
          <h3>{game?.title || job.title}</h3>
          <p role="status">{job.phase==="installed" && !game ? "Installation completed. Library entry may have been removed." : job.message}</p>
          {active(job) && <>
            <progress max={1} value={progress} aria-label="Game download progress"/>
            <p>{progress !== undefined ? Math.floor(progress*100)+"% · " : ""}{formatBytes(job.received)}{job.total>0 ? " / "+formatBytes(job.total):""} · {formatBytes(job.bps)}/s{job.eta!==null ? " · "+job.eta+"s remaining":""}</p>
          </>}
          {job.phase === "extracting" && <>
            <progress max={1} value={job.expandedTotal ? Math.min(1,(job.extracted ?? 0)/job.expandedTotal) : undefined} aria-label="Game extraction progress"/>
            {job.expandedTotal ? <p>{Math.floor((job.extracted ?? 0)/job.expandedTotal*100)}% · {formatBytes(job.extracted ?? 0)} / {formatBytes(job.expandedTotal)} · {formatBytes(job.bps)}/s{job.eta!==null ? " · "+job.eta+"s remaining":""}</p> : <p>{job.message.startsWith("Cancelling") ? "Stopping safely…" : "Checking archive and free disk space…"}</p>}
          </>}
          {installing(job) && job.phase !== "extracting" && <progress aria-label={labels[job.phase]}/>}
          <div className="itch-downloads__actions">
            {active(job) && <>
              {!job.background && <Link className="hydra-custom-button hydra-custom-button--secondary" to="/browser" state={{returnTo:"/itch-catalogue"}}>Return to browser</Link>}
              {job.background && job.phase==="downloading" && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null} onClick={()=>void action(job.id,async()=>{if(!await window.electron.pauseItchBrowserDownload(job.id))throw Error("This download could not be paused.");})}>Pause</button>}
              {job.background && (job.phase==="paused"||job.phase==="interrupted") && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null||!job.canResume} onClick={()=>void action(job.id,async()=>{if(!await window.electron.resumeItchBrowserDownload(job.id))throw Error("This download cannot be resumed.");})}>Resume</button>}
              <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null} onClick={()=>void action(job.id,()=>window.electron.cancelItchBrowserDownload(job.id))}>Cancel download</button>
            </>}
            {(job.phase === "queued" || job.phase === "starting") && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null} onClick={()=>void action(job.id,()=>window.electron.cancelItchBrowserDownload(job.id))}>{job.phase==="starting"?"Cancel preparation":"Cancel queued download"}</button>}
            {job.phase === "extracting" && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={job.message.startsWith("Cancelling")} onClick={()=>void window.electron.cancelItchBrowserDownload(job.id).catch(()=>showErrorToast("itch.io download","Could not cancel extraction."))}>Cancel extraction</button>}
            {job.zipReady && <button type="button" className="hydra-custom-button" disabled={busy||working!==null} onClick={()=>void action(job.id,async()=>{const result=await window.electron.installDownloadedItchZip(job.id);if(!result.ok)throw Error(result.message);await updateLibrary();})}>{working===job.id?(job.isUpdate?"Updating…":"Installing…"):(job.isUpdate?"Retry game update":"Install downloaded archive")}</button>}
            {job.zipReady && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null} onClick={()=>void action(job.id,()=>window.electron.cancelItchBrowserDownload(job.id))}>{job.isUpdate?"Keep archive and skip update":"Keep archive and skip installation"}</button>}
            {job.phase==="installed" && game?.executablePath && <>
              <button type="button" className="hydra-custom-button" disabled={working!==null||runningGameIds===null||!!isRunning} onClick={()=>void action(job.id,()=>window.electron.openGame("custom",game.objectId,game.executablePath!,game.launchOptions))}>{isRunning?"Running":"Play"}</button>
              <Link className="hydra-custom-button hydra-custom-button--secondary" to={buildGameDetailsPath(game)}>Game details</Link>
            </>}
            {!active(job)&&!installing(job)&&!waiting(job)&&!job.zipReady && job.phase!=="installed" && job.listingUrl && <Link className="hydra-custom-button hydra-custom-button--secondary" to="/itch-catalogue" state={{reopenListing:job.listingUrl}}>Find in catalogue</Link>}
            {!active(job)&&!installing(job)&&!waiting(job)&&!job.zipReady && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={working!==null} onClick={()=>void action(job.id,()=>window.electron.dismissItchBrowserDownload(job.id))}>Dismiss</button>}
          </div>
        </div>
      </article>;
    })}
  </section>;
}
