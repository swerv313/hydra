// Fixed, documented public RSS feeds. No account credentials or arbitrary URLs.
const FEEDS = {
  featured: "https://itch.io/feed/featured.xml",
  free: "https://itch.io/games/price-free.xml",
  new: "https://itch.io/feed/new.xml",
} as const;
type Feed = keyof typeof FEEDS;
const cache = new Map<Feed, { xml: string; time: number }>();
const pending = new Map<Feed, Promise<string>>();
const LIMIT = 2 * 1024 * 1024;

async function fetchFeed(feed: Feed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(FEEDS[feed], { redirect: "error", signal: controller.signal, headers: { Accept: "application/rss+xml, application/xml, text/xml" } });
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
    if (!/<rss(?:\s|>)/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid RSS");
    cache.set(feed, { xml, time: Date.now() });
    return xml;
  } finally { clearTimeout(timer); }
}
export async function getItchDiscovery(feed: unknown) {
  if (typeof feed !== "string" || !Object.prototype.hasOwnProperty.call(FEEDS, feed)) return { ok: false, message: "Invalid discovery feed.", xml: "" };
  const key = feed as Feed;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < 600000) return { ok: true, message: "", xml: cached.xml };
  try {
    let request = pending.get(key);
    if (!request) {
      request = fetchFeed(key).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return { ok: true, message: "", xml: await request };
  } catch {
    return cached ? { ok: true, message: "Showing previously loaded results.", xml: cached.xml } : { ok: false, message: "The official feed is unavailable. Try again or open the marketplace.", xml: "" };
  }
}
