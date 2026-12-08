import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLibrary } from "@renderer/hooks";

import { canonicalGameUrl, genres } from "./discovery-metadata";

import { loadSavedCatalogue, mergeSaved, persistSavedCatalogue } from "./discovery-cache";
import { parseFeed, type Entry } from "./discovery-feed";

import { CatalogueOwnership } from "./catalogue-ownership";
import { bundledTags } from "./bundled-tags";
import { type Tag, slugify, validTag, normalizeTag, mergeTags, readCustomTags, saveCustomTags, parseTagFile, serializeTags, MAX_TAG_FILE_BYTES, MAX_CUSTOM_TAGS } from "./custom-tags";

const TAG_CACHE = "hydra-itch-tags-v1";
function readTagDirectory(): { tags: Tag[]; complete: boolean; time: number } {
  try {
    const value = JSON.parse(localStorage.getItem(TAG_CACHE) ?? "null");
    if (value && Array.isArray(value.tags)) return {tags:value.tags.slice(0,10000).filter((tag: Tag) => tag && typeof tag.slug === "string" && validTag(tag.slug) && typeof tag.label === "string" && tag.label.length <= 100),complete:value.complete === true,time:typeof value.time === "number" ? value.time : 0};
  } catch { /* recover with initial tags */ }
  return {tags:[],complete:false,time:0};
}
function parseTagDirectory(html: string, page: number) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const tags = new Map<string,Tag>();
  let next = false;
  for (const anchor of template.content.querySelectorAll("a[href]")) {
    try {
      const url = new URL(anchor.getAttribute("href") ?? "", "https://itch.io");
      if (url.origin !== "https://itch.io" || url.username || url.password || url.hash) continue;
      if (url.pathname === "/tags" && Number(url.searchParams.get("page")) === page+1) next = true;
      if (url.search) continue;
      const match = /^\/(?:games|game-assets|physical-games|game-mods|tools|comics|soundtracks|books|misc|tag)\/tag-([a-z0-9-]+)$/.exec(url.pathname) ?? /^\/tag-([a-z0-9-]+)$/.exec(url.pathname);
      if (!match || !validTag(match[1])) continue;
      const label = (anchor.textContent ?? "").trim().replace(/\s+/g," ");
      // The URL slug is authoritative, including names that use punctuation or aliases.
      const old = tags.get(match[1]);
      if (!old || (label && label.length <= 100 && slugify(label) === match[1]))
        tags.set(match[1],{slug:match[1],label:label && label.length <= 100 ? label : match[1]});
    } catch { /* ignore malformed directory links */ }
  }
  return {tags:[...tags.values()],next};
}
type VerifiedGame = { url: string; installed: boolean };
type CatalogueSession = {
  feed: string; query: string; genre: string; platform: string; price: string; tags: string[];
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
export function ItchDiscovery({ openPage, verifiedGames, profileId, profileName, accountBusy, operation, openConnection, reopenListing }: { openPage: (url: string, listing?: import("@types").ItchListingMetadata) => void; verifiedGames: VerifiedGame[]; profileId: number | null; profileName: string; accountBusy: boolean; operation: { busy: boolean; phase: string; progress: number; bps: number; eta: number; cancellable: boolean }; openConnection: () => void; reopenListing?: string }) {
  const {library,updateLibrary} = useLibrary();
  useEffect(()=>{void updateLibrary().catch(()=>{});},[updateLibrary]);
  const locallyInstalled = useMemo(()=>new Set(library.filter(game=>game.shop==="custom" && !game.isDeleted && !!game.executablePath && game.itchListing).map(game=>canonicalGameUrl(game.itchListing!.url)).filter(Boolean)),[library]);
  const initial = useRef(catalogueSession);
  const scrollTop = useRef(initial.current?.scrollTop ?? 0);
  const restoringScroll = useRef(true);
  const [feed, setFeed] = useState(initial.current?.feed ?? "popular");
  const [query, setQuery] = useState(initial.current?.query ?? "");
  const [genre, setGenre] = useState(initial.current?.genre ?? "all");
  const [platform, setPlatform] = useState(initial.current?.platform ?? "all");
  const [price, setPrice] = useState(initial.current?.price ?? "all");
  const [tags,setTags] = useState<string[]>(initial.current?.tags ?? []);
  const [directory,setDirectory] = useState(readTagDirectory);
  const [tagSearch,setTagSearch] = useState("");
  const [customTags,setCustomTags] = useState(readCustomTags);
  const [manageTags,setManageTags] = useState(false);
  const tagPickerRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function handleOutsidePointer(event: PointerEvent) {
      const picker = tagPickerRef.current;
      if (picker?.open && event.target instanceof Node && !picker.contains(event.target)) {
        picker.open = false;
      }
    }
    function handleEscape(event: KeyboardEvent) {
      const picker = tagPickerRef.current;
      if (event.key === "Escape" && picker?.open) {
        picker.open = false;
        picker.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", handleOutsidePointer, true);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer, true);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);
  const [customLabel,setCustomLabel] = useState("");
  const [customSlug,setCustomSlug] = useState("");
  const [customMessage,setCustomMessage] = useState("");
  const importInput = useRef<HTMLInputElement>(null);
  function updateCustom(next: Tag[]) {
    setCustomTags(next);
    return saveCustomTags(next);
  }
  function addCustom(label: string, explicitSlug?: string, select = false) {
    const tag = normalizeTag({label,slug:explicitSlug?.trim() || slugify(label)});
    if (!tag) { setCustomMessage("Enter a valid tag name and slug."); return; }
    if (customTags.some(old=>old.slug===tag.slug)) { setCustomMessage("This custom tag is already saved."); return; }
    if (customTags.length >= MAX_CUSTOM_TAGS) { setCustomMessage("Custom tag limit reached."); return; }
    const saved = updateCustom(mergeTags(customTags,[tag]));
    setCustomMessage(saved ? "Saved custom tag: " + tag.label : "Tag added for this session; local storage unavailable. Export to keep it.");
    setCustomLabel(""); setCustomSlug(""); setTagSearch("");
    if (select) setTags(old=>old.includes(tag.slug) || old.length>=5 ? old : [...old,tag.slug]);
  }
  async function importCustom(file?: File) {
    if (!file) return;
    try {
      if (file.size > MAX_TAG_FILE_BYTES) throw new Error("Tag file too large.");
      const imported = parseTagFile(await file.text());
      const next = mergeTags(customTags,imported);
      const persisted = updateCustom(next);
      setCustomMessage("Added " + (next.length-customTags.length) + " custom tags; duplicates skipped." + (persisted ? "" : " Local storage unavailable; export to keep them."));
    } catch { setCustomMessage("Invalid tag file. Use a Hydra tag export (JSON, version 1, maximum 2 MB). Existing tags are unchanged."); }
  }
  function exportCustom() {
    const json = serializeTags(customTags);
    if (new TextEncoder().encode(json).length > MAX_TAG_FILE_BYTES) { setCustomMessage("Export exceeds 2 MB. Remove some tags first."); return; }
    const url = URL.createObjectURL(new Blob([json],{type:"application/json"}));
    const anchor = document.createElement("a");
    anchor.href=url; anchor.download="hydra-itch-custom-tags.json";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    setCustomMessage("JSON export requested. If no file appears, use Copy JSON.");
  }
  async function copyCustom() {
    try { await navigator.clipboard.writeText(serializeTags(customTags)); setCustomMessage("Tag JSON copied. Paste it into chat or save as a .json file."); }
    catch { setCustomMessage("Clipboard unavailable. Use Export tags."); }
  }
  const [tagsBusy,setTagsBusy] = useState(false);
  const [tagMessage,setTagMessage] = useState("");
  const tagSync = useRef(false);
  const tagMounted = useRef(false);
  useEffect(() => { tagMounted.current = true; return () => { tagMounted.current = false; }; }, []);
  async function syncTags() {
    if (tagSync.current) return;
    tagSync.current = true; setTagsBusy(true); setTagMessage("");
    const collected = new Map(directory.tags.map(tag => [tag.slug,tag]));
    let complete = false;
    try {
      for (let p=1; p<=50 && tagMounted.current; p++) {
        if (p>1) await new Promise(resolve => setTimeout(resolve,1200));
        if (!tagMounted.current) break;
        const result = await window.electron.getItchDiscovery("tags?" + p);
        if (!result.ok) throw new Error("Directory unavailable");
        const parsed = parseTagDirectory(result.xml,p);
        if (!parsed.tags.length) throw new Error("No tag links returned");
        for (const tag of parsed.tags) collected.set(tag.slug,tag);
        if (!tagMounted.current) break;
        setTagMessage("Imported directory page " + p + " · " + collected.size + " tags");
        setDirectory({tags:[...collected.values()],complete:false,time:0});
        if (!parsed.next) { complete=true; break; }
      }
    } catch { if (tagMounted.current) setTagMessage("Tag directory unavailable or incomplete. Existing tags remain usable; retry to refresh."); }
    finally {
      const updated = {tags:[...collected.values()],complete,time:complete?Date.now():0};
      try { localStorage.setItem(TAG_CACHE,JSON.stringify(updated)); } catch { /* session still works */ }
      tagSync.current=false;
      if (tagMounted.current) { setDirectory(updated); setTagsBusy(false); if (complete) setTagMessage("Public directory imported · " + collected.size + " tags"); }
    }
  }
  function toggleTag(slug: string) { if (!validTag(slug)) return; setTags(old => old.includes(slug) ? old.filter(t=>t!==slug) : old.length<5 ? [...old,slug] : old); }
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
  const restoredListing = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!reopenListing || restoredListing.current === reopenListing || loading) return;
    const identity = canonicalGameUrl(reopenListing);
    if (!identity) return;
    const entry = [...entries,...saved].find(item => canonicalGameUrl(item.url) === identity);
    if (entry) { restoredListing.current = reopenListing; setSelected(entry); }
  }, [reopenListing, entries, saved, loading]);
  const [sort, setSort] = useState<"feed" | "az" | "za">(initial.current?.sort ?? "feed");
  const [count, setCount] = useState(initial.current?.count ?? 24);
  const [page, setPage] = useState(initial.current?.page ?? 1);
  const [hasMore, setHasMore] = useState(initial.current?.hasMore ?? false);
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const moreBusy = useRef(false);

  const filters = [platform === "all" ? "" : "platform-" + ({ macOS: "osx", HTML5: "web", Web: "web" }[platform] ?? platform.toLowerCase()), price === "all" || price === "unknown" ? "" : "price-" + price, genre === "all" ? "" : "genre-" + genre.toLowerCase().replace(/ /g, "-")].filter(Boolean);
  filters.push(...tags.map(tag => "tag-" + tag));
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
  const tagOptions = useMemo(() => {
    const map = new Map(bundledTags.map(tag=>[tag.slug,tag]));
    for (const entry of [...saved,...entries]) for (const label of entry.tags) { const slug=slugify(label); if (validTag(slug)) map.set(slug,{slug,label}); }
    for (const tag of directory.tags) map.set(tag.slug,tag);
    for (const tag of customTags) map.set(tag.slug,tag);
    for (const slug of tags) if (!map.has(slug)) map.set(slug,{slug,label:slug});
    return [...map.values()].sort((a,b)=>a.label.localeCompare(b.label));
  },[directory.tags,customTags,saved,entries,tags]);
  const tagMatches = tagOptions.filter(tag=>tag.label.toLowerCase().includes(tagSearch.trim().toLowerCase()) || (!!slugify(tagSearch) && tag.slug.includes(slugify(tagSearch))));
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return source.filter(entry => {
      if (price === "free" && entry.price !== "Free") return false;
      if (price === "unknown" && entry.price) return false;
      if (savedMode) {
        if (!tags.every(tag => entry.tags.some(label=>slugify(label)===tag))) return false;
        if (price === "paid" && !entry.price.startsWith("$")) return false;
        if (price === "on-sale" && !entry.discount) return false;
        if (genre !== "all" && entry.genre !== genre) return false;
        if (platform !== "all" && !entry.platforms.includes(platform) &&
          !(platform === "Web" && entry.platforms.includes("HTML5"))) return false;
      }
      return !needle || [entry.title, entry.description, entry.creator, entry.genre, ...entry.tags]
        .join(" ").toLocaleLowerCase().includes(needle);
    }).sort((a,b) => sort === "feed" ? 0 : (sort === "az" ? 1 : -1) * a.title.localeCompare(b.title));
  }, [source, query, price, sort, savedMode, genre, platform, tags]);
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
    catalogueSession = { feed, query, genre, platform, price, tags, entries, savedMode, autoLoad, sort, count, page, hasMore, request, scrollTop:scrollTop.current, gridWidth };
  }, [loading,loadedRequest,request,feed,query,genre,platform,price,tags,entries,savedMode,autoLoad,sort,count,page,hasMore,gridWidth]);
  function rememberScroll() {
    if (restoringScroll.current || !gridRef.current) return;
    scrollTop.current = gridRef.current.scrollTop;
    if (catalogueSession?.request === request) catalogueSession.scrollTop = scrollTop.current;
  }
  function openDetails(entry: Entry) {
    rememberScroll();
    setSelected(entry);
  }
  const clearFilters = () => { setQuery(""); setGenre("all"); setPlatform("all"); setPrice("all"); setTags([]); setSort("feed"); };
  const choices = (label: string, value: string, onChange: (value: string) => void, options: { value: string; label: string }[]) =>
    <label className="itch-discovery__dropdown">{label}<select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>{options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
  if (selected) {
    const installed = locallyInstalled.has(canonicalGameUrl(selected.url)) || owned.get(canonicalGameUrl(selected.url));
    return <section className="itch-connection__library itch-discovery__detail-page">
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => setSelected(null)}>Back to catalogue</button>
      <article className="itch-connection__panel">
        <div className="itch-connection__detail-layout"><Cover key={selected.url} entry={selected}/><div className="itch-connection__detail-info">
          <h1>{selected.title}</h1><p>itch.io creator: {selected.creator}</p>
          <div className="itch-connection__actions">{[selected.price, selected.discount, selected.genre, ...selected.platforms, ...selected.tags].filter(Boolean).map((value,index) => <span key={index} className="itch-connection__tag">{value}</span>)}{installed !== undefined && <span className="itch-connection__tag is-installed">{installed ? "Installed" : "Owned"}</span>}</div>
          <h2>About this game</h2><p>{selected.description || "No description supplied in this feed."}</p>
          {selected.screenshots.length > 0 && <div className="itch-discovery__screenshots">{selected.screenshots.map(src => <img key={src} src={src} alt={selected.title + " listing image"} loading="lazy" referrerPolicy="no-referrer" />)}</div>}
          <CatalogueOwnership key={String(profileId) + ":" + selected.url} profileId={profileId} profileName={profileName} title={selected.title} url={selected.url} listing={selected} accountBusy={accountBusy} operation={operation} openConnection={openConnection}/>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => openPage(selected.url,selected)}>Open official game page</button>
        </div></div>
      </article>
    </section>;
  }
  return <section className="itch-connection__library itch-discovery__catalogue" aria-label="Native itch.io catalogue">
    <div className="itch-connection__row"><div><h2>itch.io Catalogue</h2><p>Browse official itch.io feeds directly in Hydra.</p></div><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>Refresh</button></div>
    <div className="itch-connection__filters"><input type="search" aria-label="Search loaded catalogue entries" placeholder="Search games, creators or genres…" value={query} onChange={e => setQuery(e.target.value)} /><button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={!query.trim()} onClick={() => openPage("https://itch.io/search?" + new URLSearchParams({ q: query.trim() }))}>Search itch.io in browser</button><select aria-label="Sort catalogue" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="feed">Feed order</option><option value="az">Title A–Z</option><option value="za">Title Z–A</option></select></div>
    <div className="itch-connection__actions"><button type="button" className={"hydra-custom-button" + (!savedMode ? "" : " hydra-custom-button--secondary")} onClick={() => setSavedMode(false)}>Marketplace</button><button type="button" className={"hydra-custom-button" + (savedMode ? "" : " hydra-custom-button--secondary")} onClick={() => setSavedMode(true)}>Saved catalogue ({savedReady ? saved.length : "loading…"})</button><label><input type="checkbox" checked={autoLoad} onChange={e => { if (!e.target.checked) setCount(visible.length); setAutoLoad(e.target.checked); }}/> Automatically load more</label></div>
    {storageWarning && <p role="status">Saved catalogue storage is unavailable. Current session results are searchable, but new entries may not survive a restart.</p>}
    {!savedMode && <nav className="itch-connection__actions" aria-label="Catalogue feeds">{([{id:"popular",label:"Popular"},{id:"new-and-popular",label:"New & popular"},{id:"top-rated",label:"Top rated"},{id:"top-sellers",label:"Top sellers"},{id:"most-recent",label:"Most recent"},{id:"new",label:"New uploads"},{id:"featured",label:"Featured"}] as const).map(item => <button key={item.id} type="button" className={"hydra-custom-button" + (feed === item.id ? "" : " hydra-custom-button--secondary")} aria-pressed={feed === item.id} onClick={() => { setFeed(item.id); if (item.id === "featured" || item.id === "new") { setPlatform("all"); setPrice("all"); setGenre("all"); setTags([]); } }}>{item.label}</button>)}</nav>}
    <div className="itch-discovery__top-filters" aria-label="Catalogue filters">
      <details ref={tagPickerRef} className="itch-discovery__tag-picker" onToggle={event => { if (event.currentTarget.open && !tagsBusy && (!directory.complete || Date.now()-directory.time>7*86400000) && !tagMessage) void syncTags(); }}>
        <summary className="hydra-custom-button hydra-custom-button--secondary">Tags ({tags.length})</summary>
        <div className="itch-discovery__tag-menu">
          <input type="search" aria-label="Search tags" placeholder="Select a tag…" value={tagSearch} onChange={event=>setTagSearch(event.target.value)}/>
          <div className="itch-discovery__tag-list">{tagMatches.map(tag=><button type="button" key={tag.slug} className={"hydra-custom-button" + (tags.includes(tag.slug) ? "" : " hydra-custom-button--secondary")} disabled={tags.length>=5 && !tags.includes(tag.slug)} aria-pressed={tags.includes(tag.slug)} onClick={()=>toggleTag(tag.slug)}>{tag.label}</button>)}</div>
          {validTag(slugify(tagSearch)) && !tagOptions.some(tag=>tag.slug===slugify(tagSearch)) && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>addCustom(tagSearch,undefined,true)}>Add custom tag: {tagSearch.trim()}</button>}
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" aria-expanded={manageTags} onClick={event=>{setManageTags(old=>!old);const details=event.currentTarget.closest("details");if(details) details.open=false;}}>{manageTags?"Hide custom tags":"Manage custom tags"} ({customTags.length})</button>
          <p role="status">{tagMessage || (directory.complete ? directory.tags.length + " public directory tags imported" : tagOptions.length + " known tags · public directory not fully imported")}</p>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={tagsBusy} onClick={()=>void syncTags()}>{tagsBusy?"Importing tags…":"Refresh public tags"}</button>
        </div>
      </details>
        {choices("Platform",platform,setPlatform,[{value:"all",label:"All platforms"},...platforms.map(value => ({value,label:value}))])}
        {choices("Price",price,setPrice,[{value:"all",label:"All prices"},{value:"free",label:"Free"},{value:"paid",label:"Paid"},{value:"on-sale",label:"On sale"},{value:"unknown",label:"Not provided"}])}
        {choices("Genre",genre,setGenre,[{value:"all",label:"All genres"},...genres.map(value => ({value,label:value}))])}
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={clearFilters}>Clear filters</button>
      </div>
      {manageTags && <section className="itch-discovery__custom-manager" aria-label="Manage custom tags">
        <div className="itch-connection__row"><h2>Manage custom tags</h2><button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>setManageTags(false)}>Close</button></div>
        <p>Custom tags are stored locally. Export only the tag names and slugs to share with the repository.</p>
        <div className="itch-connection__filters">
          <input aria-label="Custom tag name" placeholder="Tag name" value={customLabel} maxLength={100} onChange={event=>setCustomLabel(event.target.value)}/>
          <input aria-label="Optional exact itch.io tag slug" placeholder="Exact slug (optional)" value={customSlug} maxLength={80} onChange={event=>setCustomSlug(event.target.value)}/>
          <button type="button" className="hydra-custom-button" disabled={!customLabel.trim()} onClick={()=>addCustom(customLabel,customSlug)}>Add custom tag</button>
        </div>
        <div className="itch-connection__actions">
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>importInput.current?.click()}>Import tags</button>
          <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={event=>{const file=event.target.files?.[0];event.target.value="";void importCustom(file);}}/>
          <button type="button" className="hydra-custom-button" disabled={!customTags.length} onClick={exportCustom}>Export custom tags</button>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={!customTags.length} onClick={()=>void copyCustom()}>Copy JSON</button>
        </div>
        {customMessage && <p role="status">{customMessage}</p>}
        <div className="itch-discovery__custom-list">{customTags.map(tag=><div className="itch-connection__row" key={tag.slug}><span>{tag.label} · {tag.slug}</span><button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>{const persisted=updateCustom(customTags.filter(old=>old.slug!==tag.slug));setTags(old=>old.filter(slug=>slug!==tag.slug));setCustomMessage(persisted?"Removed custom tag.":"Removed for this session; local storage unavailable.");}}>Remove</button></div>)}</div>
      </section>}
      {!manageTags && customMessage && <p role="status">{customMessage}</p>}
      {tags.length>0 && <div className="itch-connection__actions" aria-label="Selected tags">{tags.map(slug=><button type="button" key={slug} className="hydra-custom-button" onClick={()=>toggleTag(slug)}>{tagOptions.find(tag=>tag.slug===slug)?.label ?? slug} ×</button>)}</div>}
    <div className="itch-discovery__layout">
      <div className="itch-discovery__results">
        {savedMode && !savedReady && <p role="status">Restoring saved catalogue…</p>}
        {loading && !savedMode && <p role="status">Loading official feed…</p>}
        {message && <p role="status">{message}</p>}
        {(!loading || savedMode) && <p>{visible.length} of {source.length} {savedMode ? "saved listings · Search covers previously retrieved games, not all of itch.io." : "loaded listings · Page " + page + " · Search covers loaded listings."}</p>}
        {!loading && visible.length === 0 && <p>No loaded listings match. Load another marketplace page if available, or change filters.</p>}
        <div ref={gridRef} onScroll={rememberScroll} className="itch-discovery__virtual-scroll" aria-label="Game results">
          <div style={{height:virtualizer.getTotalSize(),position:"relative"}}>{virtualizer.getVirtualItems().map(row => <div key={row.key} className="itch-discovery__virtual-row" data-index={row.index} ref={virtualizer.measureElement} style={{position:"absolute",top:0,left:0,width:"100%",transform:"translateY(" + row.start + "px)",gridTemplateColumns:"repeat(" + columns + ", minmax(0,1fr))"}}>{visible.slice(row.index*columns,Math.min(shown,(row.index+1)*columns)).map(entry => {
          const installed = locallyInstalled.has(canonicalGameUrl(entry.url)) || owned.get(canonicalGameUrl(entry.url));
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
