import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";

export type BrowserDownloadPhase = "queued" | "starting" | "downloading" | "paused" | "interrupted" | "downloaded" | "confirming" | "extracting" | "detecting" | "registering" | "installed" | "cancelled" | "failed";
export type BrowserDownload = {
  id: string; title: string; phase: BrowserDownloadPhase; message: string;
  received: number; total: number; bps: number; eta: number | null;
  extracted?: number; expandedTotal?: number;
  background?: boolean; canResume?: boolean; isUpdate?: boolean;
  zipReady: boolean; objectId?: string; cover?: string; listingUrl?: string;
};

const count = (value: number) => Number.isFinite(value) ? Math.max(0,value) : 0;

const HISTORY_LIMIT = 20;
const HISTORY_BYTES = 512 * 1024;
const HISTORY_PROGRESS_INTERVAL = 5000;
const terminalPhases = ["downloaded","installed","cancelled","failed"] as const;
const livePhases = ["queued","starting","downloading","paused","interrupted","confirming","extracting","detecting","registering"] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanText = (value: unknown, limit: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,limit) : "";
function historyUrl(value: unknown, cover = false): string | undefined {
  if (typeof value !== "string" || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return undefined;
    if (cover) return url.hostname === "img.itch.zone" ? url.href : undefined;
    if (!/^[a-z0-9-]+\.itch\.io$/i.test(url.hostname) || !/^\/[a-z0-9][a-z0-9-]*\/?$/i.test(url.pathname)) return undefined;
    return url.origin + url.pathname.replace(/\/$/,"");
  } catch { return undefined; }
}
function historyCount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function historyEntry(value: unknown, restore: boolean): BrowserDownload | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const data = value as Record<string,unknown>;
  if (typeof data.id !== "string" || !uuid.test(data.id)) return undefined;
  if (typeof data.phase !== "string" || ![...terminalPhases,...livePhases].some(phase=>phase===data.phase)) return undefined;
  let phase = data.phase as BrowserDownloadPhase;
  let message = cleanText(data.message,1000);
  if (restore && livePhases.some(value=>value===phase)) {
    message = phase === "queued" || phase === "starting" ? "Queued download interrupted by Hydra closing. Start it again from the catalogue." : phase === "downloading" || phase === "paused" || phase === "interrupted"
      ? "Download interrupted by Hydra closing. Start a new download from the catalogue."
      : "Installation interrupted by Hydra closing. If you kept the archive, select it again with Install downloaded archive in the catalogue.";
    if(data.isUpdate===true)message="Game update interrupted by Hydra closing. Check Game details and retry Update game; do not import the archive as a new installation.";
    phase = "failed";
  } else if (restore && (phase === "downloaded" || phase === "failed" || phase === "cancelled") && data.zipReady === true) {
    message = (message ? message+" " : "") + (data.isUpdate===true?"Check Game details and retry Update game. Do not import this update archive as a new game.":"To install the saved archive after restarting, select it again under Installation options in the catalogue.");
  }
  return {
    id:data.id,title:cleanText(data.title,200)||"itch.io download",phase,
    message:message||"Saved download history.",
    received:historyCount(data.received),total:historyCount(data.total),bps:0,eta:null,isUpdate:data.isUpdate===true,
    // Never restore an executable installation permission or path from disk.
    zipReady:!restore && data.zipReady === true,
    objectId:phase==="installed" && typeof data.objectId==="string" && uuid.test(data.objectId) ? data.objectId : undefined,
    cover:historyUrl(data.cover,true),listingUrl:historyUrl(data.listingUrl),
  };
}
function readHistory(file: string): BrowserDownload[] {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > HISTORY_BYTES) return [];
    const data = JSON.parse(readFileSync(file,"utf8")) as {version?:unknown;entries?:unknown};
    if (data?.version !== 1 || !Array.isArray(data.entries)) return [];
    const result: BrowserDownload[] = [];
    const ids = new Set<string>();
    for (const value of data.entries.slice(0,HISTORY_LIMIT)) {
      const entry = historyEntry(value,true);
      if (!entry || ids.has(entry.id)) continue;
      ids.add(entry.id);
      result.push(entry);
    }
    return result;
  } catch { return []; }
}

export class BrowserDownloadState {
  private entries: BrowserDownload[] = [];
  private samples = new Map<string,{time:number;received:number}>();
  private historyFile: string | undefined;
  private lastSaved = 0;
  constructor(historyFile?: string) {
    this.historyFile = historyFile;
    if (historyFile) this.entries = readHistory(historyFile);
  }
  private persist(force: boolean) {
    const file = this.historyFile;
    const now = Date.now();
    if (!file || (!force && now-this.lastSaved < HISTORY_PROGRESS_INTERVAL)) return;
    this.lastSaved = now;
    const temp = file+"."+randomUUID()+".tmp";
    try {
      const entries = this.entries.slice(0,HISTORY_LIMIT).map(entry=>historyEntry(entry,false)).filter(Boolean);
      writeFileSync(temp,JSON.stringify({version:1,entries}),{flag:"wx",mode:0o600});
      renameSync(temp,file);
    } catch { /* A history storage failure must not interrupt a live download. */ }
    finally { try {unlinkSync(temp);} catch { /* Atomic rename already removed it. */ } }
  }
  get current() { return this.entries.find(entry=>entry.phase !== "queued" && entry.phase !== "starting"); }
  get(id: string | undefined) { return id ? this.entries.find(entry=>entry.id===id) : undefined; }
  get snapshot() { return this.entries.map(entry => ({...entry})); }
  enqueue(title: string, cover?: string, listingUrl?: string, background = false, isUpdate = false) {
    if (this.entries.filter(entry=>entry.phase==="queued"||(!background&&entry.phase==="starting")).length >= 5) return undefined;
    const id = randomUUID();
    const entry: BrowserDownload = {id,title:title.trim().slice(0,200)||"itch.io download",phase:"queued",background,isUpdate,message:"Waiting for an available download slot.",received:0,total:0,bps:0,eta:null,zipReady:false,cover,listingUrl};
    // Preserve the existing active job as current. Pending entries cannot be evicted by history trimming.
    const lastWaiting = this.entries.reduce((last,job,index)=>job.phase==="queued"||job.phase==="starting"?index:last,-1);
    this.entries.splice(Math.max(this.current ? this.entries.indexOf(this.current)+1 : 0,lastWaiting+1),0,entry);
    this.trim();
    this.persist(true);
    return id;
  }
  setQueuedPhase(id: string, phase: "queued"|"starting"|"cancelled"|"failed", message: string) {
    const entry = this.entries.find(job=>job.id===id);
    if (!entry || (entry.phase!=="queued" && entry.phase!=="starting")) return false;
    entry.phase = phase;
    entry.message = message;
    // Terminal queue failures must not replace the current active job.
    if (phase === "cancelled" || phase === "failed") {
      this.entries = this.entries.filter(job=>job!==entry);
      this.entries.push(entry);
    }
    this.persist(true);
    return true;
  }
  private trim() {
    while (this.entries.length > HISTORY_LIMIT) {
      let index = this.entries.length-1;
      while(index>=0 && (livePhases.some(phase=>phase===this.entries[index].phase) || this.entries[index].zipReady || this.entries[index]===this.current)) index--;
      if(index<0) break;
      this.samples.delete(this.entries[index].id);
      this.entries.splice(index,1);
    }
  }
  begin(title: string, total: number, time = Date.now(), cover?: string, listingUrl?: string, queuedId?: string, background = false) {
    const pending = this.entries.find(entry=>entry.id===queuedId&&entry.phase==="starting");
    if (pending) this.entries = this.entries.filter(entry=>entry!==pending);
    this.entries.unshift({id:pending?.id ?? randomUUID(),title:title.trim().slice(0,200) || "itch.io download",phase:"downloading",background,isUpdate:pending?.isUpdate,message:background?"Downloading game…":"Choose where to save the download.",received:0,total:count(total),bps:0,eta:null,zipReady:false,cover,listingUrl});
    this.trim();
    this.samples.set(this.current!.id,{time,received:0});
    this.persist(true);
    return this.current!.id;
  }
  update(id: string, received: number, total: number, interrupted = false, time = Date.now()) {
    const task = this.get(id);
    if (!task || !["downloading","interrupted"].includes(task.phase)) return;
    const changedPhase = (task.phase === "interrupted") !== interrupted;
    task.received = count(received);
    task.total = count(total);
    task.phase = interrupted ? "interrupted" : "downloading";
    task.message = interrupted ? "Download interrupted." : "Downloading game…";
    const sample = this.samples.get(id);
    const elapsed = sample ? (time-sample.time)/1000 : 0;
    if (elapsed >= 0.25 || interrupted) {
      const delta = task.received - (sample?.received ?? 0);
      task.bps = !interrupted && elapsed > 0 ? count(delta/elapsed) : 0;
      this.samples.set(id,{time,received:task.received});
    }
    task.eta = task.total > task.received && task.bps > 0 ? Math.ceil((task.total-task.received)/task.bps) : null;
    this.persist(changedPhase);
  }
  setPhase(id: string, phase: BrowserDownloadPhase, message: string, extra: Partial<Pick<BrowserDownload,"title"|"zipReady"|"objectId">> = {}) {
    const task = this.get(id);
    if (!task) return;
    if (phase === "extracting" && task.phase !== "extracting") {
      task.extracted = 0; task.expandedTotal = 0;
      this.samples.delete(id);
    }
    if (phase !== "extracting") { delete task.extracted; delete task.expandedTotal; }
    Object.assign(task,{phase,message,bps:0,eta:null},extra);
    if (phase !== "downloading" && phase !== "extracting") this.samples.delete(id);
    this.persist(true);
  }
  updateExtraction(id: string, written: number, total: number, time = Date.now()) {
    const task = this.get(id);
    if (!task || task.phase !== "extracting" || task.message.startsWith("Cancelling") || !Number.isSafeInteger(written) || !Number.isSafeInteger(total) || written < (task.extracted ?? 0) || written < 0 || total < written || total > 100 * 1024**3 || (task.expandedTotal && task.expandedTotal !== total)) return;
    task.extracted = written; task.expandedTotal = total;
    const sample = this.samples.get(id) ?? {time,received:written};
    if (!this.samples.has(id)) this.samples.set(id,sample);
    const elapsed = (time-sample.time)/1000;
    if (elapsed >= 0.25) {
      task.bps = count((written-sample.received)/elapsed);
      this.samples.set(id,{time,received:written});
    }
    task.eta = total > written && task.bps > 0 ? Math.ceil((total-written)/task.bps) : null;
  }
  setTransferPaused(id: string, paused: boolean, canResume: boolean, time = Date.now()) {
    const task = this.get(id);
    if (!task || !["downloading","paused","interrupted"].includes(task.phase)) return;
    task.canResume = canResume;
    task.phase = paused ? "paused" : "downloading";
    task.message = paused ? "Download paused." : "Downloading game…";
    task.bps=0; task.eta=null;
    this.samples.set(id,{time,received:task.received});
    this.persist(true);
  }
  setCanResume(id: string, value: boolean) { const task=this.get(id); if(task)task.canResume=value; }
  dismiss(id: string) {
    const task = this.entries.find(entry => entry.id === id);
    if (!task || !["downloaded","installed","failed","cancelled"].includes(task.phase) || task.zipReady) return false;
    this.entries = this.entries.filter(entry => entry.id !== id);
    this.samples.delete(id);
    this.persist(true);
    return true;
  }
}

export function matchingDownloadListing(value: unknown, page: string): {title: string; cover?: string} | undefined {
  if (!value || typeof value !== "object") return;
  const item = value as {url?: unknown; title?: unknown; cover?: unknown};
  if (typeof item.url !== "string" || typeof item.title !== "string" || !item.title.trim() || item.url.length > 4096) return;
  try {
    const listing = new URL(item.url);
    const current = new URL(page);
    if (listing.protocol !== "https:" || listing.username || listing.password || listing.port || listing.search || listing.hash || !/^[a-z0-9-]+\.itch\.io$/i.test(listing.hostname) || !/^\/[a-z0-9][a-z0-9-]*\/?$/i.test(listing.pathname)) return;
    const base = listing.pathname.replace(/\/$/,"");
    if (current.origin !== listing.origin || current.username || current.password || !(current.pathname === base || current.pathname === base+"/" || current.pathname === base+"/download" || current.pathname.startsWith(base+"/download/"))) return;
    let cover: string | undefined;
    if (typeof item.cover === "string" && item.cover.length <= 4096) {
      try {
        const image = new URL(item.cover);
        if (image.protocol === "https:" && image.hostname === "img.itch.zone" && !image.username && !image.password && !image.port) cover = image.href;
      } catch { /* A missing or invalid cover is not required for downloads. */ }
    }
    return {title:item.title.trim().slice(0,200),cover};
  } catch { return; }
}

/** A successful start is a real, new download event for the requested listing.
 * A slow response is not a failure until the deadline or permission/view is lost.
 */
export function backgroundDownloadStatus(job: Pick<BrowserDownload,"id"|"listingUrl"> | undefined, previousId: string | undefined, listingUrl: string, requested: boolean, permissionActive: boolean, sameView: boolean, now: number, deadline: number): "received" | "waiting" | "fallback" {
  if (job && job.id !== previousId && job.listingUrl === listingUrl) return "received";
  return requested && permissionActive && sameView && now < deadline ? "waiting" : "fallback";
}
