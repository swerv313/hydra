export const LIBRARY_PAGE_SIZE = 50;

export function validLibraryRequest(profileId: unknown, offset: unknown): boolean {
  return typeof profileId === "number" && Number.isSafeInteger(profileId) && profileId > 0 &&
    typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000;
}

export function safeItchUrl(value: unknown, image = false): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return;
    const host = url.hostname.toLowerCase();
    if (image ? host !== "img.itch.zone" : !(host === "itch.io" || host.endsWith(".itch.io"))) return;
    if (!image && (url.search || url.hash)) return;
    return url.href;
  } catch { return; }
}
const cleanText = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
export function parseOwnedDetails(value: unknown, gameId: number) {
  if (!value || typeof value !== "object") throw new Error("Invalid game details");
  const g = (value as { game?: unknown }).game;
  if (!g || typeof g !== "object") throw new Error("Game details unavailable");
  const game = g as Record<string, unknown>;
  if (game.id !== gameId) throw new Error("Game identity mismatch");
  const user = game.user as Record<string, unknown> | undefined;
  const platforms = game.platforms as Record<string, unknown> | undefined;
  const url = safeItchUrl(game.url);
  const creator = url ? new URL(url).hostname.match(/^([a-z0-9-]+)\.itch\.io$/i)?.[1] : undefined;
  const listText = (value: unknown) => Array.isArray(value) ? [...new Set(value.slice(0, 40).map(item => cleanText(item, 100)).filter(Boolean))] : [];
  const screenshots = Array.isArray(game.screenshots) ? [...new Set(game.screenshots.slice(0, 20).flatMap(item => {
    const candidate = typeof item === "object" && item !== null ? (item as Record<string, unknown>).url : item;
    const image = safeItchUrl(candidate, true);
    return image ? [image] : [];
  }))] : [];
  const summary = cleanText(game.shortText, 2000);
  const fullDescription = cleanText(game.description, 16000);
  const published = cleanText(game.publishedAt, 64);
  return {
    id: gameId,
    title: cleanText(game.title, 300),
    description: fullDescription || summary,
    developer: cleanText(user?.displayName, 200) || cleanText(user?.username, 200),
    creatorHandle: creator || "",
    screenshots,
    tags: listText(game.tags),
    genre: cleanText(game.genre, 100),
    publishedAt: published && Number.isFinite(Date.parse(published)) && !published.startsWith("0001-") ? published : "",
    version: cleanText(game.version, 100),
    banner: safeItchUrl(game.bannerUrl, true),
    cover: safeItchUrl(game.stillCoverUrl, true) ?? safeItchUrl(game.coverUrl, true),
    url: safeItchUrl(game.url),
    platforms: ["windows", "linux", "osx"].filter(p => typeof platforms?.[p] === "string" && ["all", "386", "amd64"].includes(platforms[p] as string)),
    classification: cleanText(game.classification, 80),
  };
}
/** Only return explicitly allowed owned-library metadata. */
export function parseOwnedPage(value: unknown, offset: number, installedOnly = false) {
  if (!value || typeof value !== "object") throw new Error("Invalid library response");
  const response = value as { records?: unknown; stale?: unknown };
  if (response.records === null) return { games: [], nextOffset: null, stale: response.stale === true };
  if (!Array.isArray(response.records) || response.records.length > LIBRARY_PAGE_SIZE) throw new Error("Invalid library records");
  const seen = new Set<number>();
  const games = response.records.flatMap(record => {
    if (!record || typeof record !== "object") return [];
    const r = record as { id?: unknown; title?: unknown; owned?: unknown; installedAt?: unknown; cover?: unknown };
    const installed = typeof r.installedAt === "string" && Boolean(r.installedAt) && r.installedAt !== "0001-01-01T00:00:00Z";
    if ((installedOnly ? !installed : r.owned !== true) || typeof r.id !== "number" || !Number.isSafeInteger(r.id) || r.id <= 0 ||
        typeof r.title !== "string" || !r.title.trim() || seen.has(r.id)) return [];
    seen.add(r.id);
    const cover = safeItchUrl(r.cover, true);
    return [{ id: r.id, title: r.title.slice(0, 300), ...(cover ? { cover } : {}), installed }];
  });
  return { games, nextOffset: response.records.length === LIBRARY_PAGE_SIZE ? offset + response.records.length : null, stale: response.stale === true };
}


/** Canonical public game page only. Never match on title alone or accept download links. */
export function catalogueGameIdentity(value: unknown): string | undefined {
  const safe = safeItchUrl(value);
  if (!safe) return;
  const url = new URL(safe);
  if (!/^[a-z0-9-]+\.itch\.io$/i.test(url.hostname) || !/^\/[a-z0-9][a-z0-9-]*\/?$/i.test(url.pathname)) return;
  return url.origin + url.pathname.replace(/\/$/, "");
}
export function matchCatalogueOwnedGame(value: unknown, gameId: number, expectedUrl: string) {
  const identity = catalogueGameIdentity(expectedUrl);
  if (!identity) return false;
  try { return catalogueGameIdentity(parseOwnedDetails(value, gameId).url) === identity; }
  catch { return false; }
}


/** itch.io's official client reads this public game-page metadata to locate a game. */
export function parseCatalogueGameId(html: string): number | undefined {
  const ids = new Set<number>();
  // The ID is only a hint: Butler must confirm the canonical URL and ID.
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\bname\s*=\s*(?:"itch:path"|'itch:path'|itch:path(?=\s|>))/i.test(tag)) continue;
    const value = /\bcontent\s*=\s*(?:"games\/(\d+)"|'games\/(\d+)'|games\/(\d+)(?=\s|>))/i.exec(tag);
    const id = Number(value?.[1] ?? value?.[2] ?? value?.[3]);
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  }
  return ids.size === 1 ? Array.from(ids)[0] : undefined;
}

/** Fresh Butler Game metadata uses omitempty for a zero minimum price. */
export function isPublicFreeGame(value: unknown, gameId: number, expectedUrl?: string): boolean {
  if (!value || typeof value !== "object") return false;
  const result = value as { stale?: unknown; game?: Record<string, unknown> };
  const game = result.game;
  if (result.stale === true || !game || game.id !== gameId ||
      typeof game.title !== "string" || !game.title.trim() || !catalogueGameIdentity(game.url) ||
      game.classification !== "game" || game.type !== "default") return false;
  if (expectedUrl && catalogueGameIdentity(game.url) !== catalogueGameIdentity(expectedUrl)) return false;
  return game.minPrice === undefined || game.minPrice === 0;
}
