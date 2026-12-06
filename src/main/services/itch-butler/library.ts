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
  return {
    id: gameId,
    title: cleanText(game.title, 300),
    description: cleanText(game.shortText, 2000),
    developer: cleanText(user?.displayName, 200) || cleanText(user?.username, 200),
    cover: safeItchUrl(game.stillCoverUrl, true) ?? safeItchUrl(game.coverUrl, true),
    url: safeItchUrl(game.url),
    platforms: ["windows", "linux", "osx"].filter(p => typeof platforms?.[p] === "string" && ["all", "386", "amd64"].includes(platforms[p] as string)),
    classification: cleanText(game.classification, 80),
  };
}
/** Only return explicitly allowed owned-library metadata. */
export function parseOwnedPage(value: unknown, offset: number) {
  if (!value || typeof value !== "object") throw new Error("Invalid library response");
  const response = value as { records?: unknown; stale?: unknown };
  if (response.records === null) return { games: [], nextOffset: null, stale: response.stale === true };
  if (!Array.isArray(response.records) || response.records.length > LIBRARY_PAGE_SIZE) throw new Error("Invalid library records");
  const seen = new Set<number>();
  const games = response.records.flatMap(record => {
    if (!record || typeof record !== "object") return [];
    const r = record as { id?: unknown; title?: unknown; owned?: unknown; installedAt?: unknown; cover?: unknown };
    if (r.owned !== true || typeof r.id !== "number" || !Number.isSafeInteger(r.id) || r.id <= 0 ||
        typeof r.title !== "string" || !r.title.trim() || seen.has(r.id)) return [];
    seen.add(r.id);
    const cover = safeItchUrl(r.cover, true);
    return [{ id: r.id, title: r.title.slice(0, 300), ...(cover ? { cover } : {}), installed: typeof r.installedAt === "string" && Boolean(r.installedAt) && r.installedAt !== "0001-01-01T00:00:00Z" }];
  });
  return { games, nextOffset: response.records.length === LIBRARY_PAGE_SIZE ? offset + response.records.length : null, stale: response.stale === true };
}
