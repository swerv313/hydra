import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { canonicalGameUrl, genres } from "./discovery-metadata";

import { loadSavedCatalogue, mergeSaved, persistSavedCatalogue } from "./discovery-cache";
import { parseFeed, type Entry } from "./discovery-feed";

type VerifiedGame = { url: string; installed: boolean };
type CatalogueSession = {
  feed: string; query: string; genre: string; platform: string; price: string;
  entries: Entry[]; savedMode: boolean; autoLoad: boolean; sort: "feed" | "az" | "za";
  count: number; page: number; hasMore: boolean; request: string; scrollTop: number; gridWidth: number;
};
// Public listing data only. Retain the last browsing session while Hydra is open.
let catalogueSession: CatalogueSession | undefined;
let lastSavedEntries: Entry[] = [];
function Cover({ entry }: { entry: Entry }) {
  const [failed, setFailed] = useState(false);
  return <div className="itch-connection__game-art">{entry.cover && !failed ? <img src={entry.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : entry.title.slice(0, 2).toUpperCase()}</div>;
}
export function ItchDiscovery({ openPage, verifiedGames }: { openPage: (url: string) => void; verifiedGames: VerifiedGame[] }) {
  const initial = useRef(catalogueSession);
  const scrollTop = useRef(initial.current?.scrollTop ?? 0);
  const restoringScroll = useRef(true);
  const [feed, setFeed] = useState(initial.current?.feed ?? "popular");
  const [query, setQuery] = useState(initial.current?.query ?? "");
  const [genre, setGenre] = useState(initial.current?.genre ?? "all");
  const [platform, setPlatform] = useState(initial.current?.platform ?? "all");
  const [price, setPrice] = useState(initial.current?.price ?? "all");
  const [entries, setEntries] = useState<Entry[]>(initial.current?.entries ?? []);
  const [saved, setSaved] = useState<Entry[]>(lastSavedEntries);
  const [savedReady, setSavedReady] = useState(false);
  const [storageReadable, setStorageReadable] = useState(false);
  useLayoutEffect(() => { lastSavedEntries = saved; }, [saved]);
  const [savedMode, setSavedMode] = useState(initial.current?.savedMode ?? false);
  const [autoLoad, setAutoLoad] = useState(initial.current?.autoLoad ?? true);
  const [autoFailed, setAutoFailed] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [gridWidth,setGridWidth] = useState(initial.current?.gridWidth ?? 0);
  const [storageWarning, setStorageWarning] = useState(false);
  useEffect(() => {
    let active = true;
    void loadSavedCatalogue().then(result => {
      if (!active) return;
      setSaved(previous => mergeSaved(result.entries, previous));
      setStorageWarning(result.warning);
      setStorageReadable(!result.warning);
      setSavedReady(true);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!savedReady || !storageReadable) return;
    let active = true;
    void persistSavedCatalogue(saved).then(ok => { if (active) setStorageWarning(!ok); });
    return () => { active = false; };
  }, [saved, savedReady, storageReadable]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(!initial.current);
  const [loadedRequest,setLoadedRequest] = useState(initial.current?.request ?? "");
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [sort, setSort] = useState<"feed" | "az" | "za">(initial.current?.sort ?? "feed");
  const [count, setCount] = useState(initial.current?.count ?? 24);
  const [page, setPage] = useState(initial.current?.page ?? 1);
  const [hasMore, setHasMore] = useState(initial.current?.hasMore ?? false);
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const moreBusy = useRef(false);

  const filters = [platform === "all" ? "" : "platform-" + ({ macOS: "osx", HTML5: "web", Web: "web" }[platform] ?? platform.toLowerCase()), price === "all" || price === "unknown" ? "" : "price-" + price, genre === "all" ? "" : "genre-" + genre.toLowerCase().replace(/ /g, "-")].filter(Boolean);
  const standaloneFeed = feed === "featured" || feed === "new";
  const browseSort = { featured: "popular", new: "most-recent" }[feed] ?? feed;
  const request = standaloneFeed && !filters.length ? feed : ["browse", browseSort, ...filters].join("/");
  useEffect(() => {
    let active = true;
    generation.current++;
    if (initial.current?.request === request && retry === 0) return () => { generation.current++; };
    initial.current = undefined;
    moreBusy.current = false;
    setLoadingMore(false); setHasMore(false); setPage(1); setAutoFailed(false);
    setLoading(true); setLoadedRequest(""); setEntries([]); setMessage(""); setSelected(null);
    void window.electron.getItchDiscovery(request).then(result => {
      if (!active) return;
      if (result.ok) {
        const batch = parseFeed(result.xml, request);
        setEntries(batch); setLoadedRequest(request); setSaved(previous => mergeSaved(previous,batch)); setHasMore(request.startsWith("browse/") && batch.length > 0);
      }
      setMessage(result.message);
    }).catch(() => { if (active) setMessage("Could not read the official RSS feed."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; generation.current++; };
  }, [request, retry]);

  async function loadNextPage() {
    if (loading || moreBusy.current || !hasMore || page >= 100) return;
    const current = generation.current;
    moreBusy.current = true; setLoadingMore(true); setMessage(""); setAutoFailed(false);
    try {
      const result = await window.electron.getItchDiscovery(request + "?" + (page + 1));
      if (current !== generation.current) return;
      if (!result.ok) { setMessage(result.message); setAutoFailed(true); return; }
      const batch = parseFeed(result.xml, request);
      const known = new Set(entries.map(entry => canonicalGameUrl(entry.url)));
      const fresh = batch.filter(entry => { const key = canonicalGameUrl(entry.url); if (!key || known.has(key)) return false; known.add(key); return true; });
      setEntries(previous => [...previous, ...fresh]);
      setSaved(previous => mergeSaved(previous,batch));
      setCount(previous => previous + fresh.length);
      setPage(page + 1);
      setHasMore(fresh.length > 0 && page + 1 < 100);
      if (!fresh.length) setMessage("No additional unique listings were returned.");
      else if (result.message) setMessage(result.message);
    } catch { if (current === generation.current) { setMessage("Could not load the next page. Try again."); setAutoFailed(true); } }
    finally { if (current === generation.current) { moreBusy.current = false; setLoadingMore(false); } }
  }
  const platforms = ["Windows","macOS","Linux","Android","iOS","Web"];
  const owned = useMemo(() => new Map(verifiedGames.map(game => [canonicalGameUrl(game.url), game.installed]).filter(([url]) => Boolean(url)) as [string, boolean][]), [verifiedGames]);
  const source = savedMode ? saved : entries;
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return source.filter(entry => {
      if (price === "free" && entry.price !== "Free") return false;
      if (price === "unknown" && entry.price) return false;
      if (savedMode) {
        if (price === "paid" && !entry.price.startsWith("$")) return false;
        if (price === "on-sale" && !entry.discount) return false;
        if (genre !== "all" && entry.genre !== genre) return false;
        if (platform !== "all" && !entry.platforms.includes(platform) &&
          !(platform === "Web" && entry.platforms.includes("HTML5"))) return false;
      }
      return !needle || [entry.title, entry.description, entry.creator, entry.genre, ...entry.tags]
        .join(" ").toLocaleLowerCase().includes(needle);
    }).sort((a,b) => sort === "feed" ? 0 : (sort === "az" ? 1 : -1) * a.title.localeCompare(b.title));
  }, [source, query, price, sort, savedMode, genre, platform]);
  useEffect(() => {
    if (!autoLoad || savedMode || !hasMore || autoFailed || loading || loadingMore || selected || !sentinel.current || query.trim()) return;
    const target = sentinel.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) { clearTimeout(timer); return; }
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!savedMode && hasMore) void loadNextPage();
      }, 250);
    }, {root:gridRef.current,rootMargin:"0px 0px 1400px 0px"});
    observer.observe(target);
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [autoLoad, autoFailed, loading, loadingMore, selected, query, count, visible.length, savedMode, hasMore, page, request]);
  const shown = autoLoad ? visible.length : Math.min(count,visible.length);
  const columns = Math.max(1, Math.floor((gridWidth + 12) / 202));
  const cardWidth = Math.max(190,(gridWidth - (columns-1)*12)/columns);
  const rowHeight = Math.ceil(cardWidth*250/315)+230;
  useEffect(() => {
    const node = gridRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setGridWidth(node.clientWidth));
    observer.observe(node); setGridWidth(node.clientWidth);
    return () => observer.disconnect();
  }, [selected]);
  const virtualizer = useVirtualizer({
    count: Math.ceil(shown/columns),
    getScrollElement: () => gridRef.current,
    estimateSize: () => rowHeight,
    initialOffset: () => scrollTop.current,
    overscan: 3,
  });
  useEffect(() => { virtualizer.measure(); }, [columns,rowHeight,virtualizer]);
  const viewKey = JSON.stringify([request,query,sort,savedMode,price,retry]);
  const previousViewKey = useRef(viewKey);
  useLayoutEffect(() => {
    if (previousViewKey.current === viewKey) return;
    previousViewKey.current = viewKey;
    scrollTop.current = 0;
    gridRef.current?.scrollTo({top:0});
    setCount(24);
  }, [viewKey]);
  useLayoutEffect(() => {
    if (selected) return;
    const node = gridRef.current;
    if (!node) return;
    restoringScroll.current = true;
    const offset = scrollTop.current;
    const frame = requestAnimationFrame(() => {
      node.scrollTop = offset;
      restoringScroll.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  useLayoutEffect(() => {
    if (loading || loadedRequest !== request) return;
    catalogueSession = { feed, query, genre, platform, price, entries, savedMode, autoLoad, sort, count, page, hasMore, request, scrollTop:scrollTop.current, gridWidth };
  }, [loading,loadedRequest,request,feed,query,genre,platform,price,entries,savedMode,autoLoad,sort,count,page,hasMore,gridWidth]);
  function rememberScroll() {
    if (restoringScroll.current || !gridRef.current) return;
    scrollTop.current = gridRef.current.scrollTop;
    if (catalogueSession?.request === request) catalogueSession.scrollTop = scrollTop.current;
  }
  function openDetails(entry: Entry) {
    rememberScroll();
    setSelected(entry);
  }
  const clearFilters = () => { setQuery(""); setGenre("all"); setPlatform("all"); setPrice("all"); setSort("feed"); };
  const choices = (label: string, value: string, onChange: (value: string) => void, options: { value: string; label: string }[]) =>
    <fieldset className="itch-discovery__filter-group"><legend>{label}</legend>{options.map(option => <button key={option.value} type="button" className={"hydra-custom-button" + (value === option.value ? "" : " hydra-custom-button--secondary")} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</fieldset>;
  if (selected) {
    const installed = owned.get(canonicalGameUrl(selected.url));
    return <section className="itch-connection__library itch-discovery__detail-page">
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => setSelected(null)}>Back to catalogue</button>
      <article className="itch-connection__panel">
        <div className="itch-connection__detail-layout"><Cover key={selected.url} entry={selected}/><div className="itch-connection__detail-info">
          <h1>{selected.title}</h1><p>itch.io creator: {selected.creator}</p>
          <div className="itch-connection__actions">{[selected.price, selected.discount, selected.genre, ...selected.platforms, ...selected.tags].filter(Boolean).map((value,index) => <span key={index} className="itch-connection__tag">{value}</span>)}{installed !== undefined && <span className="itch-connection__tag is-installed">{installed ? "Installed" : "Owned"}</span>}</div>
          <h2>About this game</h2><p>{selected.description || "No description supplied in this feed."}</p>
          {selected.screenshots.length > 0 && <div className="itch-discovery__screenshots">{selected.screenshots.map(src => <img key={src} src={src} alt={selected.title + " listing image"} loading="lazy" referrerPolicy="no-referrer" />)}</div>}
          <p>For purchase or claiming, use the official listing. Owned games can be installed from My library.</p>
          <button type="button" className="hydra-custom-button" onClick={() => openPage(selected.url)}>Open official game page</button>
        </div></div>
      </article>
    </section>;
  }
  return <section className="itch-connection__library itch-discovery__catalogue" aria-label="Native itch.io catalogue">
    <div className="itch-connection__row"><div><h2>itch.io Catalogue</h2><p>Browse official itch.io feeds directly in Hydra.</p></div><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>Refresh</button></div>
    <div className="itch-connection__filters"><input type="search" aria-label="Search loaded catalogue entries" placeholder="Search games, creators or genres…" value={query} onChange={e => setQuery(e.target.value)} /><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={!query.trim()} onClick={() => openPage("https://itch.io/search?" + new URLSearchParams({ q: query.trim() }))}>Search itch.io in browser</button><select aria-label="Sort catalogue" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="feed">Feed order</option><option value="az">Title A–Z</option><option value="za">Title Z–A</option></select></div>
    <div className="itch-connection__actions"><button type="button" className={"hydra-custom-button" + (!savedMode ? "" : " hydra-custom-button--secondary")} onClick={() => setSavedMode(false)}>Marketplace</button><button type="button" className={"hydra-custom-button" + (savedMode ? "" : " hydra-custom-button--secondary")} onClick={() => setSavedMode(true)}>Saved catalogue ({savedReady ? saved.length : "loading…"})</button><label><input type="checkbox" checked={autoLoad} onChange={e => { if (!e.target.checked) setCount(visible.length); setAutoLoad(e.target.checked); }}/> Automatically load more</label></div>
    {storageWarning && <p role="status">Saved catalogue storage is unavailable. Current session results are searchable, but new entries may not survive a restart.</p>}
    {!savedMode && <nav className="itch-connection__actions" aria-label="Catalogue feeds">{([{id:"popular",label:"Popular"},{id:"new-and-popular",label:"New & popular"},{id:"top-rated",label:"Top rated"},{id:"top-sellers",label:"Top sellers"},{id:"most-recent",label:"Most recent"},{id:"new",label:"New uploads"},{id:"featured",label:"Featured"}] as const).map(item => <button key={item.id} type="button" className={"hydra-custom-button" + (feed === item.id ? "" : " hydra-custom-button--secondary")} aria-pressed={feed === item.id} onClick={() => { setFeed(item.id); if (item.id === "featured" || item.id === "new") { setPlatform("all"); setPrice("all"); setGenre("all"); } }}>{item.label}</button>)}</nav>}
    <div className="itch-discovery__layout">
      <aside className="itch-discovery__filters" aria-label="Catalogue filters"><h2>Filters</h2>
        {choices("Platform",platform,setPlatform,[{value:"all",label:"All platforms"},...platforms.map(value => ({value,label:value}))])}
        {choices("Price",price,setPrice,[{value:"all",label:"All prices"},{value:"free",label:"Free"},{value:"paid",label:"Paid"},{value:"on-sale",label:"On sale"},{value:"unknown",label:"Not provided"}])}
        {choices("Genre",genre,setGenre,[{value:"all",label:"All genres"},...genres.map(value => ({value,label:value}))])}
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={clearFilters}>Clear filters</button>
      </aside>
      <div className="itch-discovery__results">
        {savedMode && !savedReady && <p role="status">Restoring saved catalogue…</p>}
        {loading && !savedMode && <p role="status">Loading official feed…</p>}
        {message && <p role="status">{message}</p>}
        {(!loading || savedMode) && <p>{visible.length} of {source.length} {savedMode ? "saved listings · Search covers previously retrieved games, not all of itch.io." : "loaded listings · Page " + page + " · Search covers loaded listings."}</p>}
        {!loading && visible.length === 0 && <p>No loaded listings match. Load another marketplace page if available, or change filters.</p>}
        <div ref={gridRef} onScroll={rememberScroll} className="itch-discovery__virtual-scroll" aria-label="Game results">
          <div style={{height:virtualizer.getTotalSize(),position:"relative"}}>{virtualizer.getVirtualItems().map(row => <div key={row.key} className="itch-discovery__virtual-row" data-index={row.index} ref={virtualizer.measureElement} style={{position:"absolute",top:0,left:0,width:"100%",transform:"translateY(" + row.start + "px)",gridTemplateColumns:"repeat(" + columns + ", minmax(0,1fr))"}}>{visible.slice(row.index*columns,Math.min(shown,(row.index+1)*columns)).map(entry => {
          const installed = owned.get(canonicalGameUrl(entry.url));
          return <article key={entry.url} className="itch-connection__game">
            <button type="button" className="itch-discovery__cover-button" aria-label={"View " + entry.title} onClick={() => openDetails(entry)}><Cover entry={entry} /></button>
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
              <button type="button" className="hydra-custom-button" onClick={() => openDetails(entry)}>View game</button>
            </div></article>;
        })}</div>)}</div>
        <div ref={sentinel} aria-hidden="true" style={{height:1}} />
        </div>
        {!autoLoad && count < visible.length && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => setCount(n => n + 24)}>Show more loaded games ({Math.min(count,visible.length)} of {visible.length})</button>}
        {!savedMode && !loading && hasMore && <button type="button" className="hydra-custom-button" disabled={loadingMore} onClick={() => void loadNextPage()}>{loadingMore ? "Fetching more games…" : "Load next marketplace page"}</button>}
      </div>
    </div>
  </section>;
}
