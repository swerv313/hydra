import { useEffect, useMemo, useState } from "react";

type Entry = { title: string; url: string; description: string; cover?: string };
function safeUrl(raw: string, image = false) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return;
    if (image ? url.hostname !== "img.itch.zone" : !url.hostname.endsWith(".itch.io")) return;
    if (!image && (url.search || url.hash)) return;
    return url.href;
  } catch { return; }
}
function parseFeed(xml: string): Entry[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid feed");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "rss") throw new Error("Invalid RSS");
  const seen = new Set<string>();
  const entries: Entry[] = [];
  for (const item of Array.from(doc.querySelectorAll("channel > item")).slice(0, 100)) {
    const title = (item.querySelector("title")?.textContent ?? "").trim().slice(0, 300);
    const url = safeUrl((item.querySelector("link")?.textContent ?? "").trim().replace(/^http:\/\//, "https://"));
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    const raw = item.querySelector("description")?.textContent ?? "";
    // Never insert feed HTML into the renderer. Only text and allowlisted URLs.
    const description = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
    const thumbnail = Array.from(item.getElementsByTagNameNS("*", "thumbnail"))[0]?.getAttribute("url");
    const embedded = raw.match(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
    const cover = safeUrl(thumbnail ?? embedded ?? "", true);
    entries.push({ title, url, description, cover });
  }
  return entries;
}
function Cover({ entry }: { entry: Entry }) {
  const [failed, setFailed] = useState(false);
  return <div className="itch-connection__game-art">{entry.cover && !failed ? <img src={entry.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : entry.title.slice(0, 2).toUpperCase()}</div>;
}
export function ItchDiscovery({ openPage }: { openPage: (url: string) => void }) {
  const [feed, setFeed] = useState<"featured" | "free">("featured");
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setEntries([]); setMessage("");
    void window.electron.getItchDiscovery(feed).then(result => {
      if (!active) return;
      if (result.ok) setEntries(parseFeed(result.xml));
      setMessage(result.message);
    }).catch(() => { if (active) setMessage("Could not read the official RSS feed."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [feed, retry]);
  const visible = useMemo(() => entries.filter(entry => (entry.title + " " + entry.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [entries, query]);
  return <section className="itch-connection__library">
    <div className="itch-connection__row"><div><h2>Discover games</h2><p>Recent entries from official itch.io feeds, not a complete marketplace index.</p></div><button className="itch-connection__secondary" onClick={() => openPage("https://itch.io/games")}>Full marketplace</button></div>
    <div className="itch-connection__filters">
      <select aria-label="Discovery feed" value={feed} onChange={e => setFeed(e.target.value as typeof feed)}><option value="featured">Featured</option><option value="free">Free games</option></select>
      <input type="search" aria-label="Search feed entries" placeholder="Search this feed…" value={query} onChange={e => setQuery(e.target.value)} />
      <button className="itch-connection__secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>Refresh</button>
    </div>
    {loading && <p role="status">Loading official feed…</p>}
    {message && <p role="status">{message}</p>}
    {!loading && <p>{visible.length} of {entries.length} feed entries. Ownership is not checked here.</p>}
    <div className="itch-connection__grid">{visible.map(entry => <article key={entry.url} className="itch-connection__game"><Cover entry={entry} /><div className="itch-connection__game-content"><h3>{entry.title}</h3>{entry.description && <p className="itch-discovery__description">{entry.description}</p>}<button onClick={() => openPage(entry.url)}>View on itch.io</button></div></article>)}</div>
  </section>;
}
