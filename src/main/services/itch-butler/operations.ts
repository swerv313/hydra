import { app, dialog } from "electron";
import { randomUUID } from "node:crypto";
import { join, resolve, isAbsolute } from "node:path";
import { mkdir } from "node:fs/promises";
import { withButlerSession, validateProfile, objectValue, arrayValue, type ButlerSession } from "./connection";
import { parseProgress, validAction } from "./operation-state";
import { isPublicFreeGame } from "./library";

type Action = "install" | "play" | "update" | "uninstall";
type Data = Record<string, unknown>;
type State = { busy: boolean; phase: string; progress: number; bps: number; eta: number; cancellable: boolean; action?: Action; title?: string };
type DownloadResult = { title: string; action: "install" | "update"; ok: boolean; message: string };
let lastDownload: DownloadResult | null = null;
let libraryRevision = 0;
let state: State = { busy: false, phase: "", progress: 0, bps: 0, eta: 0, cancellable: false };
let active: { session: ButlerSession; id: string } | undefined;
export function getItchOperationState() { return { ...state, lastDownload, libraryRevision }; }
const label = (v: unknown, fallback: string) => typeof v === "string" && v.trim() ? v.slice(0, 150) : fallback;
const validId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const validCave = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9-]{36}$/i.test(v);
const cancelled = () => { throw new Error("Cancelled by user"); };

async function confirm(message: string, detail: string, button: string) {
  const result = await dialog.showMessageBox({ type: "question", title: "Hydra Custom — itch.io", message, detail, buttons: ["Cancel", button], defaultId: 0, cancelId: 0, noLink: true });
  return result.response === 1;
}
async function pick(items: Data[], title: string, name: (item: Data) => string): Promise<Data> {
  if (!items.length) throw new Error("No compatible files available");
  if (items.length > 40) throw new Error("Too many choices for this experimental picker");
  const result = await dialog.showMessageBox({ type: "question", title: "Hydra Custom", message: title, buttons: ["Cancel", ...items.map(name)], defaultId: 0, cancelId: 0, noLink: true });
  if (result.response <= 0 || result.response > items.length) throw new Error("Cancelled by user");
  return items[result.response - 1];
}
async function prompt(method: string, params: Data): Promise<Data> {
  if (method === "AcceptLicense") {
    const text = typeof params.text === "string" ? params.text : "";
    if (!text || text.length > 16000) return { accept: false };
    return { accept: await confirm("License agreement", text, "Accept") };
  }
  if (method === "PickManifestAction" || method === "PickUpload") {
    const items = arrayValue(params[method === "PickUpload" ? "uploads" : "actions"]);
    try {
      const selection = await pick(items, "Choose an option", item => label(item.name ?? item.displayName ?? item.filename ?? item.path, "Option " + (items.indexOf(item) + 1)));
      return { index: items.indexOf(selection) };
    } catch { return { index: -1 }; }
  }
  if (method === "PrereqsFailed") return { continue: false };
  // Never auto-approve shell handoffs, web launch, elevation or unknown prompts.
  throw new Error("Unsupported interactive request");
}
function notify(method: string, params: Data) {
  if (method === "Progress") state = { ...state, ...parseProgress(params) };
  else if (method === "TaskStarted") state = { ...state, phase: label(params.type, "Working"), progress: 0 };
  else if (method === "LaunchRunning") state = { ...state, phase: "Game running" };
}
async function ownership(session: ButlerSession, profileId: number, gameId: number) {
  await validateProfile(session, profileId);
  const result = await session.call("Fetch.GameOwnership", { profileId, gameId });
  if (result.owned === true) return true;
  const details = await session.call("Fetch.Game", { gameId, fresh: true });
  if (!isPublicFreeGame(details, gameId)) throw new Error("Game not owned by selected account");
  return false;
}
async function location(session: ButlerSession) {
  const selection = await dialog.showOpenDialog({ title: "Choose a dedicated itch.io games folder", properties: ["openDirectory", "createDirectory"] });
  if (selection.canceled || selection.filePaths.length !== 1) return cancelled();
  const path = selection.filePaths[0];
  if (!isAbsolute(path)) throw new Error("Invalid directory");
  const current = arrayValue((await session.call("Install.Locations.List")).installLocations);
  const existing = current.find(item => typeof item.path === "string" && resolve(item.path).toLowerCase() === resolve(path).toLowerCase());
  const result = existing ?? objectValue((await session.call("Install.Locations.Add", { path })).installLocation);
  if (typeof result.id !== "string" || !result.id) throw new Error("Unable to register install folder");
  return { id: result.id, path };
}
async function getCave(session: ButlerSession, profileId: number, gameId: number) {
  const result = await session.call("Fetch.Caves", { profileId, filters: { gameId }, limit: 40 });
  const caves = arrayValue(result.items).filter(item => validCave(item.id) && objectValue(item.game).id === gameId && objectValue(item.stats).installedAt);
  if (!caves.length) throw new Error("No installed copy found");
  if (caves.length === 1) return caves[0];
  return pick(caves, "Choose installed copy", item => label(objectValue(item.installInfo).installFolder, "Installed copy"));
}
async function perform(session: ButlerSession, params: Data, upload: Data, title: string, detail: string) {
  const plan = objectValue((await session.call("Install.PlanUpload", { uploadId: upload.id })).info);
  if (plan.error || plan.errorCode || objectValue(plan.upload).id !== upload.id) throw new Error("Unable to plan installation");
  const disk = objectValue(plan.diskUsage);
  const bytes = typeof disk.neededFreeSpace === "number" && disk.neededFreeSpace >= 0 ? "Estimated free space required: " + (disk.neededFreeSpace / 1048576).toFixed(0) + " MiB." : "Disk space requirement unknown.";
  if (!await confirm(title, detail + "\n" + bytes + "\nOnly install games you trust. This prototype extracts files without running Windows installers.", "Continue")) return cancelled();
  state = { ...state, phase: "Preparing", progress: 0 };
  const queued = await session.call("Install.Queue", { ...params, upload, ...(plan.build ? { build: plan.build } : {}), queueDownload: false, fastQueue: true, ignoreInstallers: true });
  if (typeof queued.stagingFolder !== "string" || !isAbsolute(queued.stagingFolder)) throw new Error("Invalid staging folder");
  const id = randomUUID();
  active = { session, id };
  state = { ...state, phase: "Installing", cancellable: true };
  try {
    await session.call("Install.Perform", { id, stagingFolder: queued.stagingFolder }, 0);
  } finally { active = undefined; state = { ...state, cancellable: false }; }
}
export async function cancelItchOperation() {
  if (!active) return { ok: false, message: "No cancellable installation." };
  try {
    const result = await active.session.call("Install.Cancel", { id: active.id }, 15000);
    return { ok: result.didCancel === true, message: result.didCancel === true ? "Cancellation requested." : "Nothing to cancel." };
  } catch { return { ok: false, message: "Cancellation failed or the connection closed." }; }
}
export async function runItchOperation(action: Action, profileId: number, gameId: number) {
  if (!validAction(action) || !validId(profileId) || !validId(gameId) || state.busy) return { ok: false, message: "Invalid request or another operation is running." };
  state = { busy: true, phase: "Checking account", progress: 0, bps: 0, eta: 0, cancellable: false, action, title: "itch.io game #" + gameId };
  if (action === "install" || action === "update") lastDownload = null;
  try {
    await withButlerSession(async session => {
      const owned = await ownership(session, profileId, gameId);
      if (action === "install") {
        if (!await confirm(owned ? "Install from your owned library?" : "Install this free game?", owned ? "Butler will look up compatible files using your account. For a game you own in a bundle, itch.io may claim its download key during this lookup. Continue only for games you trust." : "Butler verified a zero minimum price and will only use available uploads authorized by itch.io. Paid or restricted files remain subject to itch.io access checks. Continue only for games you trust.", "Choose files")) return cancelled();
        const files = await session.call("Install.GetUploads", { gameId, profileId });
        const game = objectValue(files.game);
        if (game.id !== gameId || (!owned && !isPublicFreeGame({ game }, gameId))) throw new Error("Game mismatch or price changed");
        state = { ...state, title: label(game.title, state.title ?? "itch.io game") };
        const uploads = arrayValue(files.uploads).filter(item => validId(item.id) && (owned || (item.preorder !== true && (item.storage === "hosted" || item.storage === "build"))));
        const upload = uploads.length === 1 ? uploads[0] : await pick(uploads, "Choose compatible download", item => label(item.displayName ?? item.filename, "Upload " + item.id));
        const dest = await location(session);
        await perform(session, { profileId, game, installLocationId: dest.id, reason: "install" }, upload, "Confirm installation", dest.path);
      } else {
        const cave = await getCave(session, profileId, gameId);
        state = { ...state, title: label(objectValue(cave.game).title, state.title ?? "itch.io game") };
        const caveId = cave.id;
        if (!validCave(caveId)) throw new Error("Invalid installed copy");
        if (action === "play") {
          if (!await confirm("Launch this installed game?", "Only launch software you trust. Native games only; embedded web or shell launch is unsupported.", "Play")) return cancelled();
          const prereqsDir = join(app.getPath("userData"), "itch-butler", "prereqs");
          await mkdir(prereqsDir, { recursive: true });
          state = { ...state, phase: "Launching" };
          await session.call("Launch", { caveId, profileId, prereqsDir, allowedStrategies: ["native"] }, 0);
        } else if (action === "uninstall") {
          if (!await confirm("Uninstall this game?", "Files in this installed copy may be removed permanently, including local saves stored there. Back up anything important first.", "Uninstall")) return cancelled();
          state = { ...state, phase: "Uninstalling" };
          await session.call("Uninstall.Perform", { caveId, hard: false }, 0);
        } else {
          state = { ...state, phase: "Checking for updates" };
          const result = await session.call("CheckUpdate", { caveIds: [caveId] });
          const update = arrayValue(result.updates).find(item => item.caveId === caveId && item.direct === true);
          if (!update) throw new Error("No direct update available");
          const choices = arrayValue(update.choices).filter(item => validId(objectValue(item.upload).id));
          const choice = choices.length === 1 ? choices[0] : await pick(choices, "Choose update", item => label(objectValue(item.upload).displayName ?? objectValue(item.upload).filename, "Update"));
          const upload = objectValue(choice.upload);
          await perform(session, { caveId, profileId, reason: "update", ...(choice.build ? { build: choice.build } : {}) }, upload, "Install update?", "The existing installation will be updated.");
        }
      }
    }, { notify, prompt });
    if (action === "install" || action === "update") lastDownload = { title: state.title ?? "itch.io game", action, ok: true, message: "Operation completed." };
    return { ok: true, message: action === "play" ? "Game exited." : "Operation completed." };
  } catch (error) {
    const safe = error instanceof Error && ["Cancelled by user", "No direct update available", "Game not owned by selected account", "No compatible files available", "No installed copy found", "Too many choices for this experimental picker"].includes(error.message) ? error.message : "Operation failed or was cancelled. Check Butler and your account, then retry.";
    if (action === "install" || action === "update") lastDownload = { title: state.title ?? "itch.io game", action, ok: false, message: safe };
    return { ok: false, message: safe };
  } finally {
    if (action !== "play") libraryRevision++;
    active = undefined;
    state = { busy: false, phase: "", progress: 0, bps: 0, eta: 0, cancellable: false };
  }
}
