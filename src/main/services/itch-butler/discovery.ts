// Fixed, documented public RSS feeds. No account credentials or arbitrary URLs.
const FEEDS = {
  featured: "https://itch.io/feed/featured.xml",
  free: "https://itch.io/games/price-free.xml",
  new: "https://itch.io/feed/new.xml",
} as const;
type Feed = string;
const sorts = ["popular", "new-and-popular", "top-rated", "top-sellers", "most-recent"];
const platforms = ["windows", "osx", "linux", "android", "ios", "web"];
const genres = ["action","adventure","card-game","educational","fighting","interactive-fiction","platformer","puzzle","racing","rhythm","role-playing","simulation","sports","strategy","survival","visual-novel","other"];
const prices = ["free", "paid", "on-sale"];
export function resolveDiscoveryUrl(feed: unknown): string | undefined {
  if (typeof feed === "string" && Object.prototype.hasOwnProperty.call(FEEDS, feed)) return FEEDS[feed as keyof typeof FEEDS];
  if (typeof feed !== "string" || feed.length > 600) return;
  const [selector, pageText = "1", ...extra] = feed.split("?");
  if (extra.length || !/^[1-9][0-9]{0,2}$/.test(pageText) || Number(pageText) > 100) return;
  const page = Number(pageText);
  // Public directory only; no search endpoints, arbitrary paths or credentials.
  if (selector === "tags") return page <= 50 ? "https://itch.io/tags" + (page > 1 ? "?page=" + page : "") : undefined;
  const parts = selector.split("/");
  if (parts.shift() !== "browse") return;
  const sort = parts.shift();
  if (!sort || !sorts.includes(sort)) return;
  const seen = new Set<string>();
  const filters: string[] = [];
  let tagCount = 0;
  for (const part of parts) {
    if (/^tag-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part) && part.length <= 84) {
      if (seen.has(part) || ++tagCount > 5) return;
      seen.add(part); filters.push(part); continue;
    }
    const match = /^(platform|genre|price)-([a-z-]+)$/.exec(part);
    if (!match || seen.has(match[1])) return;
    const allowed = match[1] === "platform" ? platforms : match[1] === "genre" ? genres : prices;
    if (!allowed.includes(match[2])) return;
    seen.add(match[1]); filters.push(match[1] === "price" ? (match[2] === "paid" ? "store" : match[2] === "on-sale" ? "on-sale" : "price-free") : part);
  }
  filters.sort((a,b) => Number(a.startsWith("platform-")) - Number(b.startsWith("platform-")));
  return "https://itch.io/games" + [sort === "popular" ? "" : sort === "most-recent" ? "newest" : sort, ...filters].filter(Boolean).map(part => "/" + part).join("") + ".xml" + (page > 1 ? "?page=" + page : "");
}
const cache = new Map<Feed, { xml: string; time: number }>();
const pending = new Map<Feed, Promise<string>>();
const LIMIT = 2 * 1024 * 1024;

// Browse routes may canonicalise filter order or the legacy price-free slug.
function listingIdentity(url: URL) {
  return url.pathname.replace(/\.xml$/, "")
    .split("/").map(part => part === "price-free" ? "free" : part).sort().join("/") + url.search;
}
async function requestFeed(feed: string, signal: AbortSignal) {
  const original = new URL(feed);
  if (original.pathname === "/tags") return fetch(original, { redirect: "error", signal, headers: { Accept: "text/html" } });
  let current = original;
  let triedFreeAlias = false;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(current, { redirect: "manual", signal, headers: { Accept: "application/rss+xml, application/xml, text/xml" } });
    if (response.status === 404 && !triedFreeAlias && /\/price-free(?=\/|\.xml$)/.test(current.pathname)) {
      await response.body?.cancel();
      triedFreeAlias = true;
      current = new URL(current);
      current.pathname = current.pathname.replace(/\/price-free(?=\/|\.xml$)/, "/free");
      continue;
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location) break;
    const next = new URL(location, current);
    if (next.origin !== original.origin || next.username || next.password || next.hash ||
      !next.pathname.startsWith("/games/") || !next.pathname.endsWith(".xml") ||
      listingIdentity(next) !== listingIdentity(original)) break;
    current = next;
  }
  throw new Error("Invalid feed redirect");
}
async function fetchFeed(feed: Feed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await requestFeed(feed, controller.signal);
    if (!response.ok || !response.body) throw new Error("Feed unavailable");
    if (Number(response.headers.get("content-length") ?? 0) > LIMIT) throw new Error("Feed too large");
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.byteLength;
        if (size > LIMIT) throw new Error("Feed too large");
        chunks.push(Buffer.from(item.value));
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const xml = Buffer.concat(chunks).toString("utf8");
    if (new URL(feed).pathname === "/tags") {
      if (!/<html(?:\s|>)/i.test(xml)) throw new Error("Invalid tag directory");
    } else if (!/<rss(?:\s|>)/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid RSS");
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(feed, { xml, time: Date.now() });
    return xml;
  } finally { clearTimeout(timer); }
}
export async function getItchDiscovery(feed: unknown) {
  const key = resolveDiscoveryUrl(feed);
  if (!key) return { ok: false, message: "Invalid discovery feed.", xml: "" };
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < (new URL(key).pathname === "/tags" ? 86400000 : 600000)) return { ok: true, message: "", xml: cached.xml };
  try {
    let request = pending.get(key);
    if (!request) {
      if (pending.size >= 3) return { ok: false, message: "Discovery is busy. Try again shortly.", xml: "" };
      request = fetchFeed(key).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return { ok: true, message: "", xml: await request };
  } catch {
    return cached && new URL(key).pathname !== "/tags" ? { ok: true, message: "Showing previously loaded results.", xml: cached.xml } : { ok: false, message: "The official feed is unavailable. Try again or open the marketplace.", xml: "" };
  }
}
