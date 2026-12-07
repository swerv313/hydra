import { useEffect, useMemo, useState } from "react";

import { splitFeedTitle, canonicalGameUrl } from "./discovery-metadata";

type Entry = ReturnType<typeof splitFeedTitle> & { url: string; description: string; cover?: string; creator: string };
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
    entries.push({ ...splitFeedTitle(title), url, description, cover, creator: new URL(url).hostname.replace(/\.itch\.io$/, "") });
  }
  return entries;
}
function Cover({ entry }: { entry: Entry }) {
  const [failed, setFailed] = useState(false);
  return <div className="itch-connection__game-art">{entry.cover && !failed ? <img src={entry.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : entry.title.slice(0, 2).toUpperCase()}</div>;
}
export function ItchDiscovery({ openPage, verifiedGames }: { openPage: (url: string) => void; verifiedGames: VerifiedGame[] }) {
  const [feed, setFeed] = useState("popular");
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [price, setPrice] = useState("all");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [sort, setSort] = useState<"feed" | "az" | "za">("feed");
  const [count, setCount] = useState(24);
  useEffect(() => setCount(24), [query, genre, platform, price, feed, sort]);
  useEffect(() => {
    let active = true;
    setLoading(true); setEntries([]); setMessage(""); setSelected(null);
    const filters = [platform === "all" ? "" : "platform-" + ({ macOS: "osx", HTML5: "web", Web: "web" }[platform] ?? platform.toLowerCase()), price === "all" || price === "unknown" ? "" : "price-" + price, genre === "all" ? "" : "genre-" + genre.toLowerCase().replace(/ /g, "-")].filter(Boolean);
    const request = feed === "featured" && !filters.length ? "featured" : ["browse", feed === "featured" ? "popular" : feed, ...filters].join("/");
    void window.electron.getItchDiscovery(request).then(result => {
      if (!active) return;
      if (result.ok) setEntries(parseFeed(result.xml));
      setMessage(result.message);
    }).catch(() => { if (active) setMessage("Could not read the official RSS feed."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [feed, retry, platform, price, genre]);
  const genres = ["Action","Adventure","Card Game","Educational","Fighting","Interactive Fiction","Platformer","Puzzle","Racing","Rhythm","Role Playing","Simulation","Sports","Strategy","Survival","Visual Novel","Other"];
  const platforms = ["Windows","macOS","Linux","Android","iOS","Web"];
  const owned = useMemo(() => new Map(verifiedGames.map(game => [canonicalGameUrl(game.url), game.installed]).filter(([url]) => Boolean(url)) as [string, boolean][]), [verifiedGames]);
  const visible = useMemo(() => entries.filter(entry =>
    (entry.title + " " + entry.description + " " + entry.creator + " " + entry.genre).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
    (price !== "unknown" || !entry.price)
  ).sort((a,b) => sort === "feed" ? 0 : (sort === "az" ? 1 : -1) * a.title.localeCompare(b.title)), [entries, query, price, sort]);
  const clearFilters = () => { setQuery(""); setGenre("all"); setPlatform("all"); setPrice("all"); setSort("feed"); };
  const choices = (label: string, value: string, onChange: (value: string) => void, options: { value: string; label: string }[]) =>
    <fieldset className="itch-discovery__filter-group"><legend>{label}</legend>{options.map(option => <button key={option.value} type="button" className={"hydra-custom-button" + (value === option.value ? "" : " hydra-custom-button--secondary")} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</fieldset>;
  if (selected) {
    const installed = owned.get(canonicalGameUrl(selected.url));
    return <section className="itch-connection__library">
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => setSelected(null)}>Back to catalogue</button>
      <article className="itch-connection__panel">
        <div className="itch-connection__detail-layout"><Cover key={selected.url} entry={selected}/><div className="itch-connection__detail-info">
          <h1>{selected.title}</h1><p>itch.io creator: {selected.creator}</p>
          <div className="itch-connection__actions">{[selected.price, selected.discount, selected.genre, ...selected.platforms].filter(Boolean).map((value,index) => <span key={index} className="itch-connection__tag">{value}</span>)}{installed !== undefined && <span className="itch-connection__tag is-installed">{installed ? "Installed" : "Owned"}</span>}</div>
          <h2>About this game</h2><p>{selected.description || "No description supplied in this feed."}</p>
          <p>For purchase or claiming, use the official listing. Owned games can be installed from My library.</p>
          <button type="button" className="hydra-custom-button" onClick={() => openPage(selected.url)}>Open official game page</button>
        </div></div>
      </article>
    </section>;
  }
  return <section className="itch-connection__library" aria-label="Native itch.io catalogue">
    <div className="itch-connection__row"><div><h2>itch.io Catalogue</h2><p>Browse official itch.io feeds directly in Hydra.</p></div><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>Refresh</button></div>
    <div className="itch-connection__filters"><input type="search" aria-label="Search loaded catalogue entries" placeholder="Search loaded games, creators or genres…" value={query} onChange={e => setQuery(e.target.value)} /><select aria-label="Sort catalogue" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="feed">Feed order</option><option value="az">Title A–Z</option><option value="za">Title Z–A</option></select></div>
    <nav className="itch-connection__actions" aria-label="Catalogue feeds">{([{id:"popular",label:"Popular"},{id:"new-and-popular",label:"New & popular"},{id:"top-rated",label:"Top rated"},{id:"top-sellers",label:"Top sellers"},{id:"most-recent",label:"Most recent"},{id:"featured",label:"Featured"}] as const).map(item => <button key={item.id} type="button" className={"hydra-custom-button" + (feed === item.id ? "" : " hydra-custom-button--secondary")} aria-pressed={feed === item.id} onClick={() => { setFeed(item.id); if (item.id === "featured") { setPlatform("all"); setPrice("all"); setGenre("all"); } }}>{item.label}</button>)}</nav>
    <div className="itch-discovery__layout">
      <aside className="itch-discovery__filters" aria-label="Catalogue filters"><h2>Filters</h2>
        {choices("Platform",platform,setPlatform,[{value:"all",label:"All platforms"},...platforms.map(value => ({value,label:value}))])}
        {choices("Price",price,setPrice,[{value:"all",label:"All prices"},{value:"free",label:"Free"},{value:"paid",label:"Paid"},{value:"on-sale",label:"On sale"},{value:"unknown",label:"Not provided"}])}
        {choices("Genre",genre,setGenre,[{value:"all",label:"All genres"},...genres.map(value => ({value,label:value}))])}
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={clearFilters}>Clear filters</button>
      </aside>
      <div className="itch-discovery__results">
        {loading && <p role="status">Loading official feed…</p>}
        {message && <p role="status">{message}</p>}
        {!loading && <p>{visible.length} of {entries.length} loaded listings · Filters request matching marketplace feeds; text search is limited to returned listings.</p>}
        {!loading && visible.length === 0 && <p>No listings match. Try another feed or clear your filters.</p>}
        <div className="itch-connection__grid itch-discovery__grid">{visible.slice(0,count).map(entry => {
          const installed = owned.get(canonicalGameUrl(entry.url));
          return <article key={entry.url} className="itch-connection__game">
            <button type="button" className="itch-discovery__cover-button" aria-label={"View " + entry.title} onClick={() => setSelected(entry)}><Cover entry={entry} /></button>
            <div className="itch-connection__game-content">
              <h3 title={entry.title}>{entry.title}</h3><p className="itch-discovery__creator">{entry.creator}</p>
              <div className="itch-connection__actions">
                {entry.price && <span className="itch-connection__tag">{entry.price}</span>}
                {entry.discount && <span className="itch-connection__tag">{entry.discount}</span>}
                {installed !== undefined && <span className="itch-connection__tag is-installed">{installed ? "Installed" : "Owned"}</span>}
                {entry.genre && <span className="itch-connection__tag">{entry.genre}</span>}
              </div>
              <div className="itch-connection__actions">{entry.platforms.map(value => <span key={value} className="itch-connection__tag">{value}</span>)}</div>
              {entry.description && <p className="itch-discovery__description">{entry.description}</p>}
              <button type="button" className="hydra-custom-button" onClick={() => setSelected(entry)}>View game</button>
            </div></article>;
        })}</div>
        {count < visible.length && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => setCount(n => n + 24)}>Load more ({Math.min(count,visible.length)} of {visible.length})</button>}
      </div>
    </div>
  </section>;
}
