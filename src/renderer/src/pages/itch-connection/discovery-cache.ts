import { canonicalGameUrl, normalizePrice } from "./discovery-metadata.js";
import { safeUrl, type Entry } from "./discovery-feed.js";

export const CACHE_KEY = "hydra-itch-discovery-v2";
const MAX_SAVED = 5000;
export function readSaved(): Entry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_SAVED).flatMap((item): Entry[] => {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.url !== "string" ||
        typeof item.title !== "string"
      )
        return [];
      const url = safeUrl(item.url);
      if (!url || !item.title.trim()) return [];
      const str = (value: unknown, max: number) =>
        typeof value === "string" ? value.slice(0, max) : "";
      return [
        {
          url,
          title: str(item.title, 300),
          description: str(item.description, 3000),
          creator: new URL(url).hostname.replace(/\.itch\.io$/, ""),
          cover:
            typeof item.cover === "string"
              ? safeUrl(item.cover, true)
              : undefined,
          tags: Array.isArray(item.tags)
            ? item.tags
                .map((tag: unknown) => str(tag, 80))
                .filter(Boolean)
                .slice(0, 20)
            : [],
          screenshots: Array.isArray(item.screenshots)
            ? item.screenshots
                .map((src: unknown) => safeUrl(str(src, 2048), true))
                .filter(Boolean)
                .slice(0, 6)
            : [],
          price: normalizePrice(str(item.price, 40)),
          discount: str(item.discount, 40),
          genre: str(item.genre, 80),
          platforms: Array.isArray(item.platforms)
            ? item.platforms
                .filter((p: unknown): p is string => typeof p === "string")
                .slice(0, 10)
                .map((p: string) => p.slice(0, 40))
            : [],
        },
      ];
    });
  } catch {
    return [];
  }
}
export function mergeSaved(previous: Entry[], batch: Entry[]) {
  const unique = new Map<string, Entry>();
  const cached = new Map(
    previous.map((entry) => [canonicalGameUrl(entry.url), entry])
  );
  for (const entry of [...batch, ...previous]) {
    const key = canonicalGameUrl(entry.url);
    if (!key || unique.has(key)) continue;
    const old = cached.get(key);
    unique.set(
      key,
      old && old !== entry
        ? {
            ...entry,
            price: entry.price || old.price,
            platforms: entry.platforms.length ? entry.platforms : old.platforms,
            genre: entry.genre || old.genre,
            tags: entry.tags.length ? entry.tags : old.tags,
            screenshots: entry.screenshots.length
              ? entry.screenshots
              : old.screenshots,
            description: entry.description || old.description,
            cover: entry.cover ?? old.cover,
          }
        : entry
    );
    if (unique.size >= MAX_SAVED) break;
  }
  return Array.from(unique.values());
}
