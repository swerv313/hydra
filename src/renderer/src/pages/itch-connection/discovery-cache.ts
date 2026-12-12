import { canonicalGameUrl, normalizePrice } from "./discovery-metadata.js";
import { safeUrl, type Entry } from "./discovery-feed.js";

export const CACHE_KEY = "hydra-itch-discovery-v2";
const MAX_SAVED = 5000;
export function sanitizeSaved(raw: unknown): Entry[] {
  try {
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
            tags: [...new Set([...entry.tags, ...old.tags])].slice(0, 20),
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

export function readSaved(): Entry[] {
  try { return sanitizeSaved(JSON.parse(localStorage.getItem(CACHE_KEY) || "[]")); }
  catch { return []; }
}

const DB_NAME = "hydra-itch-catalogue";
const STORE = "catalogue";
const SNAPSHOT = "saved";
let storageQueue: Promise<unknown> = Promise.resolve();

function openCatalogue(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("Catalogue storage blocked")); };
  });
}
async function readSnapshot(): Promise<unknown> {
  const db = await openCatalogue();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(SNAPSHOT);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
async function writeSnapshot(entries: Entry[]) {
  const db = await openCatalogue();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(entries, SNAPSHOT);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
// Serialize reads and writes across route remounts. Do not delete the legacy
// cache until the replacement transaction has actually committed.
export function loadSavedCatalogue() {
  const task = storageQueue.then(async () => {
    const legacy = readSaved();
    try {
      const raw = await readSnapshot();
      return { entries: mergeSaved(legacy, sanitizeSaved(raw)), warning: false };
    } catch {
      return { entries: legacy, warning: true };
    }
  });
  storageQueue = task.catch(() => {});
  return task;
}
export function persistSavedCatalogue(entries: Entry[]) {
  const task = storageQueue.then(async () => {
    try {
      await writeSnapshot(entries.slice(0, MAX_SAVED));
      try { localStorage.removeItem(CACHE_KEY); } catch { /* migration remains recoverable */ }
      return true;
    } catch {
      // Do not overwrite the last good database or legacy cache on failure.
      return false;
    }
  });
  storageQueue = task.catch(() => {});
  return task;
}
