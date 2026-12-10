import { app, BrowserWindow, shell, session } from "electron";
import { randomUUID } from "node:crypto";
import { accountRequest, isButlerSelected, ownedGamesRequest, withButlerSession, validateProfile, getButlerConnectionState } from "./connection";
import { LIBRARY_PAGE_SIZE, validLibraryRequest, parseOwnedPage, parseOwnedDetails, catalogueGameIdentity, matchCatalogueOwnedGame, parseCatalogueGameId, isPublicFreeGame } from "./library";
import { CLIENT_ID, createLogin, validateCallback, type PendingLogin } from "./oauth";
let pending: PendingLogin | undefined;
let exchanging = false;
let betaLoginWindow:BrowserWindow|undefined;
let message = "Select Butler to begin.";

// Beta owns a separate OS protocol. Keep the registered itch.io redirect URI
// and intercept it only in the dedicated official sign-in window, rather than
// registering the stable protocol or accepting pasted authorization codes.
async function openBetaLogin(url:string,attempt:PendingLogin){
  const ses=session.fromPartition("hydra-beta-itch-oauth-"+randomUUID());
  ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  const win=new BrowserWindow({width:900,height:760,show:false,title:"Sign in to itch.io — Hydra Beta",webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false}});
  betaLoginWindow=win;
  const contents=win.webContents;
  const isOfficial=(value:string)=>{
    try{const target=new URL(value);return target.protocol==="https:"&&!target.username&&!target.password&&!target.port&&(target.hostname==="itch.io"||target.hostname==="www.itch.io");}catch{return false;}
  };
  const acceptCallback=(value:string)=>{
    if(!/^hydracustom:\/\/itch-oauth-callback(?:[/?#]|$)/i.test(value))return false;
    if(pending===attempt)handleItchCallback(value);
    if(!win.isDestroyed())win.close();
    return true;
  };
  contents.on("will-navigate",(event,target)=>{
    if(/^hydracustom:/i.test(target)){event.preventDefault();acceptCallback(target);}
    else if(!isOfficial(target))event.preventDefault();
  });
  contents.on("will-redirect",(event,target)=>{
    if(/^hydracustom:/i.test(target)){event.preventDefault();acceptCallback(target);}
    else if(!isOfficial(target))event.preventDefault();
  });
  contents.setWindowOpenHandler(({url:target})=>{acceptCallback(target);return {action:"deny"};});
  const rejectDownload=(event:Electron.Event)=>event.preventDefault();
  ses.on("will-download",rejectDownload);
  const expiry=setTimeout(()=>{if(!win.isDestroyed())win.close();},600000);
  win.on("closed",()=>{
    clearTimeout(expiry);
    ses.removeListener("will-download",rejectDownload);
    if(betaLoginWindow===win)betaLoginWindow=undefined;
    if(pending===attempt){pending=undefined;message="Sign-in cancelled or expired. Try again.";}
    void ses.clearStorageData().catch(()=>{});
  });
  try{await contents.loadURL(url);if(!win.isDestroyed())win.show();}
  catch(error){const failed=pending===attempt;if(!win.isDestroyed())win.close();if(failed)throw error;}
}

export async function beginItchLogin() {
  if(betaLoginWindow&&!betaLoginWindow.isDestroyed()){betaLoginWindow.focus();return {ok:true,message:"Finish the existing itch.io sign-in window."};}
  if (!CLIENT_ID) return { ok: false, message: "Hydra Custom's OAuth application is not registered yet." };
  if (!isButlerSelected() || exchanging) return { ok: false, message: "Select Butler first and wait for active operations." };
  try {
    const login = createLogin(CLIENT_ID);
    pending = login.pending;
    if(app.isPackaged&&/^4\\.4\\.2-beta\\.\\d+$/.test(app.getVersion())){
      message="Approve access on the official itch.io page, then refresh accounts.";
      await openBetaLogin(login.url,login.pending);
    }else{
      await shell.openExternal(login.url);
      message = "Approve Hydra Custom in your browser, then refresh accounts.";
    }
    return { ok: true, message };
  } catch {
    pending = undefined;
    return { ok: false, message: "Unable to open sign-in." };
  }
}

export function handleItchCallback(uri: string): boolean {
  if (!/^hydracustom:\/\/itch-oauth-callback(?:[/?#]|$)/i.test(uri)) return false;
  if (!pending || exchanging) return true;
  const attempt = pending;
  pending = undefined;
  let params: ReturnType<typeof validateCallback>;
  try { params = validateCallback(uri, attempt); }
  catch { message = "Sign-in rejected or expired. Try again."; return true; }
  exchanging = true;
  message = "Completing sign-in…";
  void accountRequest("Profile.LoginWithOAuthCode", params)
    .then(() => { message = "Account connected."; })
    .catch(() => { message = "Sign-in failed. Try again."; })
    .finally(() => { exchanging = false; });
  return true;
}

export async function listItchAccounts() {
  if (!isButlerSelected() || exchanging) return { message, profiles: [] };
  try {
    const result = await accountRequest("Profile.List", {}) as { profiles?: unknown[] };
    const profiles = (Array.isArray(result?.profiles) ? result.profiles : []).flatMap(value => {
      const p = value as { id?: unknown; user?: { username?: unknown; displayName?: unknown } };
      if (!p || typeof p.id !== "number" || !Number.isSafeInteger(p.id) || p.id <= 0) return [];
      const name = p.user?.displayName || p.user?.username;
      return [{ id: p.id, name: typeof name === "string" ? name.slice(0, 200) : "itch.io account" }];
    });
    return { message, profiles };
  } catch { return { message: "Could not retrieve accounts.", profiles: [] }; }
}

export async function forgetItchAccount(profileId: number) {
  if (!Number.isSafeInteger(profileId) || profileId <= 0) return { ok: false, message: "Invalid account." };
  try {
    const result = await accountRequest("Profile.Forget", { profileId });
    if (result.success !== true) throw new Error("Profile not removed");
    message = "Account removed.";
    return { ok: true, message };
  } catch { return { ok: false, message: "Could not remove account." }; }
}

export async function listOwnedItchGames(profileId: number, offset: number) {
  const empty = { games: [], nextOffset: null, stale: false };
  if (!validLibraryRequest(profileId, offset) || exchanging || !isButlerSelected()) {
    return { ...empty, ok: false, message: "Select a signed-in account first." };
  }
  try {
    const result = parseOwnedPage(await ownedGamesRequest(profileId, offset, LIBRARY_PAGE_SIZE), offset);
    return { ...result, ok: true, message: result.stale ? "Showing cached library data." : "Owned library loaded." };
  } catch {
    return { ...empty, ok: false, message: "Unable to load your owned games. Check your connection and sign in again if needed." };
  }
}

export async function getOwnedItchDetails(profileId: number, gameId: number) {
  if (!validLibraryRequest(profileId, 0) || !Number.isSafeInteger(gameId) || gameId <= 0 || exchanging || !isButlerSelected()) return { ok: false, message: "Select a signed-in account." };
  try {
    const details = await withButlerSession(async session => {
      await validateProfile(session, profileId);
      const ownership = await session.call("Fetch.GameOwnership", { profileId, gameId });
      const result = await session.call("Fetch.Game", { gameId, fresh: ownership.owned !== true });
      if (ownership.owned !== true) {
        if (!isPublicFreeGame(result, gameId)) throw new Error("Not owned");
        const caves = await session.call("Fetch.Caves", { profileId, filters: { gameId }, limit: 40 });
        if (!Array.isArray(caves.items) || !caves.items.some(item => item && typeof item === "object" && (item as {game?: {id?: unknown}}).game?.id === gameId && (item as {stats?: {installedAt?: unknown}}).stats?.installedAt)) throw new Error("Not installed");
      }
      return parseOwnedDetails(result, gameId);
    });
    return { ok: true, message: "Game details loaded.", details };
  } catch { return { ok: false, message: "Game details are unavailable. Try again later." }; }
}

/** Read the selected account's owned records; never provision from the main library. */
export async function listInstalledItchLibrary(preferredProfile: unknown) {
  const empty = { games: [], profiles: [], profileId: null, partial: false };
  if (exchanging) return { ...empty, ok: false, message: "Account sign-in is in progress." };
  const connection = await getButlerConnectionState(false);
  if (connection.busy) return { ...empty, ok: false, message: "Butler is busy. Refresh after the current operation." };
  if (!connection.connected) return { ...empty, ok: true, message: "Connect itch.io to see installed games." };
  try {
    return await withButlerSession(async session => {
      const raw = await session.call("Profile.List", {});
      const profiles = (Array.isArray(raw.profiles) ? raw.profiles : []).flatMap(value => {
        const p = value as { id?: unknown; user?: { username?: unknown; displayName?: unknown } } | null;
        if (!p || typeof p.id !== "number" || !Number.isSafeInteger(p.id) || p.id <= 0) return [];
        const name = p.user?.displayName || p.user?.username;
        return [{ id: p.id, name: typeof name === "string" ? name.slice(0, 200) : "itch.io account" }];
      });
      const chosen = profiles.find(profile => profile.id === preferredProfile) ?? (profiles.length === 1 ? profiles[0] : undefined);
      if (!chosen) return { ...empty, profiles, ok: true, message: profiles.length ? "Select an itch.io account." : "Sign in to itch.io to see installed games." };
      await validateProfile(session, chosen.id);
      const games = new Map<number, { id: number; title: string; installed: boolean; cover?: string }>();
      let offset: number | null = 0;
      let partial = false;
      for (let page = 0; page < 20 && offset !== null; page++) {
        const result: ReturnType<typeof parseOwnedPage> = parseOwnedPage(await session.call("Fetch.GameRecords", {
          profileId: chosen.id, source: "installed", offset, limit: LIBRARY_PAGE_SIZE, fresh: offset === 0,
        }), offset, true);
        for (const game of result.games) if (game.installed) games.set(game.id, game);
        partial ||= result.stale;
        offset = result.nextOffset;
      }
      partial ||= offset !== null;
      return { ok: true, profiles, profileId: chosen.id, games: Array.from(games.values()), partial,
        message: partial ? "Some library records may be cached or omitted." : "" };
    });
  } catch { return { ...empty, ok: false, message: "Unable to refresh installed itch.io games. Try again." }; }
}


// A bounded, session-only hint cache. All IDs are verified against fresh Butler metadata.
const listingIdHints = new Map<string, number>();
export function rememberCatalogueGameId(url: unknown, id: unknown): boolean {
  const identity = catalogueGameIdentity(url);
  if (!identity || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return false;
  listingIdHints.delete(identity);
  listingIdHints.set(identity, id);
  if (listingIdHints.size > 128) listingIdHints.delete(listingIdHints.keys().next().value!);
  return true;
}

/** Read only a user-selected, canonical public listing. No redirects or credentials. */
async function resolvePublicGameId(identity: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(identity, { redirect: "error", signal: controller.signal, headers: { Accept: "text/html" } });
    const limit = 2 * 1024 * 1024;
    if (!response.ok) throw new Error("Listing HTTP " + response.status);
    if (!response.body || Number(response.headers.get("content-length") ?? 0) > limit) throw new Error("Listing body unavailable or too large");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    let bytes = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        bytes += item.value.byteLength;
        if (bytes > limit) throw new Error("Listing too large");
        html += decoder.decode(item.value, { stream: true });
      }
      html += decoder.decode();
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const id = parseCatalogueGameId(html);
    if (!id) throw new Error("Listing has no valid itch:path game ID");
    return id;
  } finally { clearTimeout(timer); }
}

/** Check owned or publicly free availability using the official Butler API. */
export async function lookupCatalogueOwnership(profileId: number, title: unknown, url: unknown) {
  const empty = { game: null };
  const identity = catalogueGameIdentity(url);
  if (!validLibraryRequest(profileId, 0) || typeof title !== "string" || !title.trim() ||
      title.length > 300 || !identity || exchanging || !isButlerSelected()) {
    return { ...empty, ok: false, message: "Select a signed-in account and a valid game listing." };
  }
  let id = listingIdHints.get(identity);
  let stage = "connecting to Butler";
  let listingFailure = "";
  try { if (!id) id = await resolvePublicGameId(identity); } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    listingFailure = /^(Listing HTTP \d{3}|Listing body unavailable or too large|Listing has no valid itch:path game ID|Listing too large)$/.test(detail) ? detail : "Public listing request failed or timed out";
  }
  try {
    return await withButlerSession(async session => {
      stage = "validating your account";
      await validateProfile(session, profileId);
      if (!id) {
        stage = "searching the owned library for an exact match";
        let offset: number | null = 0;
        let checked = 0;
        const seen = new Set<number>();
        for (let page = 0; page < 4 && offset !== null && !id; page++) {
          const result: ReturnType<typeof parseOwnedPage> = parseOwnedPage(await session.call("Fetch.GameRecords", {
            profileId, source: "owned", search: title.trim(), offset, limit: LIBRARY_PAGE_SIZE, fresh: page === 0,
          }), offset);
          for (const record of result.games) {
            if (seen.has(record.id)) continue;
            seen.add(record.id);
            if (++checked > 40) break;
            if (matchCatalogueOwnedGame(await session.call("Fetch.Game", { gameId: record.id, fresh: false }), record.id, identity)) { id = record.id; break; }
          }
          if (checked > 40) break;
          offset = result.nextOffset;
        }
      }
      if (!id) return { ...empty, ok: false, message: "Could not resolve the game ID: " + (listingFailure || "No matching game record") + ". Open the official listing or try again." };
      stage = "fetching game metadata (ID " + id + ")";
      const details = await session.call("Fetch.Game", { gameId: id, fresh: true });
      if (!matchCatalogueOwnedGame(details, id, identity)) {
        listingIdHints.delete(identity);
        return { ...empty, ok: false, message: "Butler could not verify the canonical game identity (ID " + id + ")." };
      }
      rememberCatalogueGameId(identity, id);
      const free = isPublicFreeGame(details, id, identity);
      let owned = false;
      if (!free) {
        stage = "checking paid-game ownership (ID " + id + ")";
        const ownership = await session.call("Fetch.GameOwnership", { profileId, gameId: id });
        owned = ownership.owned === true;
        if (!owned) return { ...empty, ok: true, message: "This listing is not verified as a free downloadable game and is not owned. Check the official listing." };
      }
      stage = "checking installed copies (ID " + id + ")";
      const caves = await session.call("Fetch.Caves", { profileId, filters: { gameId: id }, limit: 40 });
      const installed = Array.isArray(caves.items) && caves.items.some(item => item && typeof item === "object" && (item as {game?: {id?: unknown}}).game?.id === id && (item as {stats?: {installedAt?: unknown}}).stats?.installedAt);
      return { ok: true, message: "", game: { id, installed, owned } };
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    const safe = /^Butler request failed(?: \(RPC -?\d+\))?(?:: (?:access denied|authentication rejected|not found))?$/.test(detail) || detail === "Butler connection interrupted" ? detail : "";
    return { ...empty, ok: false, message: "Availability check failed while " + stage + (safe ? ". " + safe : "") + (listingFailure ? ". " + listingFailure : "") + ". Check Butler and retry." };
  }
}
