import { shell } from "electron";
import { accountRequest, isButlerSelected, ownedGamesRequest, withButlerSession, validateProfile } from "./connection";
import { LIBRARY_PAGE_SIZE, validLibraryRequest, parseOwnedPage, parseOwnedDetails } from "./library";
import { CLIENT_ID, createLogin, validateCallback, type PendingLogin } from "./oauth";
let pending: PendingLogin | undefined;
let exchanging = false;
let message = "Select Butler to begin.";

export async function beginItchLogin() {
  if (!CLIENT_ID) return { ok: false, message: "Hydra Custom's OAuth application is not registered yet." };
  if (!isButlerSelected() || exchanging) return { ok: false, message: "Select Butler first and wait for active operations." };
  try {
    const login = createLogin(CLIENT_ID);
    pending = login.pending;
    await shell.openExternal(login.url);
    message = "Approve Hydra Custom in your browser, then refresh accounts.";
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
      if (ownership.owned !== true) throw new Error("Not owned");
      const result = await session.call("Fetch.Game", { gameId, fresh: false });
      return parseOwnedDetails(result, gameId);
    });
    return { ok: true, message: "Game details loaded.", details };
  } catch { return { ok: false, message: "Game details are unavailable. Try again later." }; }
}
