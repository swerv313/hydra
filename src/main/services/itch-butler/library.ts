export const LIBRARY_PAGE_SIZE = 50;

export function validLibraryRequest(profileId: unknown, offset: unknown): boolean {
  return typeof profileId === "number" && Number.isSafeInteger(profileId) && profileId > 0 &&
    typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000;
}

/** Only return the minimal owned-library fields, never download keys or account credentials. */
export function parseOwnedPage(value: unknown, offset: number) {
  if (!value || typeof value !== "object") throw new Error("Invalid library response");
  const response = value as { records?: unknown; stale?: unknown };
  if (response.records === null) return { games: [], nextOffset: null, stale: response.stale === true };
  if (!Array.isArray(response.records) || response.records.length > LIBRARY_PAGE_SIZE) throw new Error("Invalid library records");
  const seen = new Set<number>();
  const games = response.records.flatMap(record => {
    if (!record || typeof record !== "object") return [];
    const r = record as { id?: unknown; title?: unknown; owned?: unknown; installedAt?: unknown };
    if (r.owned !== true || typeof r.id !== "number" || !Number.isSafeInteger(r.id) || r.id <= 0 ||
        typeof r.title !== "string" || !r.title.trim() || seen.has(r.id)) return [];
    seen.add(r.id);
    return [{ id: r.id, title: r.title.slice(0, 300), installed: typeof r.installedAt === "string" && Boolean(r.installedAt) && r.installedAt !== "0001-01-01T00:00:00Z" }];
  });
  return { games, nextOffset: response.records.length === LIBRARY_PAGE_SIZE ? offset + response.records.length : null, stale: response.stale === true };
}
