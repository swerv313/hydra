import { randomUUID } from "node:crypto";

export type BrowserDownloadPhase = "downloading" | "interrupted" | "downloaded" | "confirming" | "extracting" | "detecting" | "registering" | "installed" | "cancelled" | "failed";
export type BrowserDownload = {
  id: string; title: string; phase: BrowserDownloadPhase; message: string;
  received: number; total: number; bps: number; eta: number | null;
  zipReady: boolean; objectId?: string; cover?: string; listingUrl?: string;
};

const count = (value: number) => Number.isFinite(value) ? Math.max(0,value) : 0;

export class BrowserDownloadState {
  private entries: BrowserDownload[] = [];
  private sample: { time: number; received: number } | undefined;
  get current() { return this.entries[0]; }
  get snapshot() { return this.entries.map(entry => ({...entry})); }
  begin(title: string, total: number, time = Date.now(), cover?: string, listingUrl?: string) {
    if (this.current) this.current.zipReady = false;
    this.entries.unshift({id:randomUUID(),title:title.trim().slice(0,200) || "itch.io download",phase:"downloading",message:"Choose where to save the download.",received:0,total:count(total),bps:0,eta:null,zipReady:false,cover,listingUrl});
    this.entries.length = Math.min(this.entries.length,20);
    this.sample = {time,received:0};
    return this.current!.id;
  }
  update(id: string, received: number, total: number, interrupted = false, time = Date.now()) {
    const task = this.current;
    if (!task || task.id !== id || !["downloading","interrupted"].includes(task.phase)) return;
    task.received = count(received);
    task.total = count(total);
    task.phase = interrupted ? "interrupted" : "downloading";
    task.message = interrupted ? "Download interrupted." : "Downloading game…";
    const elapsed = this.sample ? (time-this.sample.time)/1000 : 0;
    if (elapsed >= 0.25 || interrupted) {
      const delta = task.received - (this.sample?.received ?? 0);
      task.bps = !interrupted && elapsed > 0 ? count(delta/elapsed) : 0;
      this.sample = {time,received:task.received};
    }
    task.eta = task.total > task.received && task.bps > 0 ? Math.ceil((task.total-task.received)/task.bps) : null;
  }
  setPhase(id: string, phase: BrowserDownloadPhase, message: string, extra: Partial<Pick<BrowserDownload,"title"|"zipReady"|"objectId">> = {}) {
    const task = this.current;
    if (!task || task.id !== id) return;
    Object.assign(task,{phase,message,bps:0,eta:null},extra);
  }
  dismiss(id: string) {
    const task = this.entries.find(entry => entry.id === id);
    if (!task || !["downloaded","installed","failed","cancelled"].includes(task.phase) || task.zipReady) return false;
    this.entries = this.entries.filter(entry => entry.id !== id);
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
