import { useEffect, useMemo, useState } from "react";

import { splitFeedTitle, canonicalGameUrl } from "./discovery-metadata";

type Entry = ReturnType<typeof splitFeedTitle> & { url: string; description: string; cover?: string };
type VerifiedGame = { url: string; installed: boolean };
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
    entries.push({ ...splitFeedTitle(title), url, description, cover });
  }
  return entries;
}
function Cover({ entry }: { entry: Entry }) {
  const [failed, setFailed] = useState(false);
  return <div className="itch-connection__game-art">{entry.cover && !failed ? <img src={entry.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : entry.title.slice(0, 2).toUpperCase()}</div>;
}
export function ItchDiscovery({ openPage, verifiedGames }: { openPage: (url: string) => void; verifiedGames: VerifiedGame[] }) {
  const [feed, setFeed] = useState<"featured" | "free" | "new">("featured");
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [price, setPrice] = useState("all");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setEntries([]); setMessage("");
    setGenre("all"); setPlatform("all"); setPrice("all");
    void window.electron.getItchDiscovery(feed).then(result => {
      if (!active) return;
      if (result.ok) setEntries(parseFeed(result.xml));
      setMessage(result.message);
    }).catch(() => { if (active) setMessage("Could not read the official RSS feed."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [feed, retry]);
  const genres = Array.from(new Set(entries.map(entry => entry.genre).filter(Boolean))).sort();
  const platforms = Array.from(new Set(entries.flatMap(entry => entry.platforms))).sort();
  const owned = useMemo(() => new Map(verifiedGames.map(game => [canonicalGameUrl(game.url), game.installed]).filter(([url]) => Boolean(url)) as [string, boolean][]), [verifiedGames]);
  const visible = useMemo(() => entries.filter(entry =>
    (entry.title + " " + entry.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
    (genre === "all" || entry.genre === genre) &&
    (platform === "all" || entry.platforms.includes(platform)) &&
    (price === "all" || (price === "free" ? entry.price === "Free" : price === "paid" ? entry.price.startsWith("$") : !entry.price))
  ), [entries, query, genre, platform, price]);
  return <section className="itch-connection__library">
    <div className="itch-connection__row"><div><h2>Discover games</h2><p>Recent entries from official itch.io feeds, not a complete marketplace index.</p></div><button className="itch-connection__secondary" onClick={() => openPage("https://itch.io/games")}>Full marketplace</button></div>
    <div className="itch-connection__filters">
      <select aria-label="Discovery feed" value={feed} onChange={e => setFeed(e.target.value as typeof feed)}><option value="featured">Featured</option><option value="free">Free games</option><option value="new">New releases</option></select>
      <input type="search" aria-label="Search feed entries" placeholder="Search this feed…" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="Genre" value={genre} onChange={e => setGenre(e.target.value)}><option value="all">All genres</option>{genres.map(value => <option key={value} value={value}>{value}</option>)}</select>
      <select aria-label="Platform" value={platform} onChange={e => setPlatform(e.target.value)}><option value="all">All platforms</option>{platforms.map(value => <option key={value} value={value}>{value}</option>)}</select>
      <select aria-label="Price" value={price} onChange={e => setPrice(e.target.value)}><option value="all">All prices</option><option value="free">Free</option><option value="paid">Paid</option><option value="unknown">Price not provided</option></select>
      <button className="itch-connection__secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>Refresh</button>
    </div>
    {loading && <p role="status">Loading official feed…</p>}
    {message && <p role="status">{message}</p>}
    {!loading && <p>{visible.length} of {entries.length} feed entries. Ownership badges appear only for matching verified owned-game details from this session.</p>}
    {!loading && entries.length > 0 && visible.length === 0 && <p>No feed entries match these filters.</p>}
    <div className="itch-connection__grid itch-discovery__grid">{visible.map(entry => {
      const installed = owned.get(canonicalGameUrl(entry.url));
      return <article key={entry.url} className="itch-connection__game"><Cover entry={entry} /><div className="itch-connection__game-content">
        <h3>{entry.title}</h3>
        <div className="itch-connection__actions">
          {entry.price && <span className="itch-connection__tag">{entry.price}</span>}
          {entry.discount && <span className="itch-connection__tag">{entry.discount}</span>}
          {installed !== undefined && <span className="itch-connection__tag is-installed">{installed ? "Installed" : "Owned"}</span>}
          {entry.genre && <span className="itch-connection__tag">{entry.genre}</span>}
        </div>
        <div className="itch-connection__actions">{entry.platforms.map(value => <span key={value} className="itch-connection__tag">{value}</span>)}</div>
        {entry.description && <p className="itch-discovery__description">{entry.description}</p>}
        <button onClick={() => openPage(entry.url)}>View on itch.io</button>
      </div></article>;
    })}</div>
  </section>;
}
