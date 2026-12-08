import { randomUUID } from "node:crypto";

// A single download permission may opt into a single installation prompt.
// Neither a failed download nor a reopened browser can trigger a stale prompt.
export class BrowserZipAutoInstall {
  private armed = false;
  private active = false;
  private pending: string | undefined;

  get armedForInstall() { return this.armed; }
  get downloadingForInstall() { return this.active; }
  get pendingId() { return this.pending; }

  arm(autoInstall: boolean) {
    this.armed = autoInstall;
    this.pending = undefined;
  }

  begin() {
    this.active = this.armed;
    this.armed = false;
    this.pending = undefined;
  }

  finish(completedZip: boolean) {
    this.pending = this.active && completedZip ? randomUUID() : undefined;
    this.active = false;
    this.armed = false;
  }

  claim(id?: unknown) {
    if (id !== undefined && (typeof id !== "string" || id !== this.pending)) return false;
    this.pending = undefined;
    return true;
  }

  reset() {
    this.armed = false;
    this.active = false;
    this.pending = undefined;
  }
}
