import { ToolkitWorkspace } from "./toolkit-workspace";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "./itch-connection.css";
import { ItchUpdateFixturePanel } from "./itch-update-fixture-panel";
import { ItchGameUpdatesPanel } from "./itch-game-updates";
import { ItchDiscovery } from "./itch-discovery";
import { readDownloadPreferences, saveDownloadPreferences, downloadLanguageOptions, readDownloadLanguage, type DownloadPreferences, type DownloadPlatform } from "./download-preferences";

type OwnedGame = { id: number; title: string; installed: boolean; cover?: string };
type Details = { id: number; title: string; description: string; developer: string; cover?: string; url?: string; platforms: string[]; classification: string };
function GameCover({ title, cover }: { title: string; cover?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [cover]);
  return <div className="itch-connection__game-art">{cover && !failed ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <span aria-hidden="true">{title.slice(0, 2).toUpperCase()}</span>}</div>;
}
export function ItchConnection() {
  const navigate = useNavigate();
  const location = useLocation();
  const cataloguePage = location.pathname === "/itch-catalogue";
  const reopenListing = (location.state as { reopenListing?: unknown } | null)?.reopenListing;
  const [downloadPreferences,setDownloadPreferences] = useState(readDownloadPreferences);
  const [preferencesMessage,setPreferencesMessage] = useState("");
  function changeDownloadPreferences(patch: Partial<DownloadPreferences>) {
    const next = {...downloadPreferences,...patch};
    setDownloadPreferences(next);
    if(patch.concurrency!==undefined)void window.electron.setItchDownloadLimit(next.concurrency).catch(()=>{});
    setPreferencesMessage(saveDownloadPreferences(next) ? "Download preferences saved." : "Could not save preferences. Storage is unavailable.");
  }
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "installed" | "not-installed">("all");
  const [sort, setSort] = useState<"recent" | "az" | "za">("recent");
  const [showSetup, setShowSetup] = useState(false);
  const [busy, setBusy] = useState(true);
  const [checking, setChecking] = useState(false);
  const [setupAttempt, setSetupAttempt] = useState(0);
  const mounted = useRef(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [connected, setConnected] = useState(false);
  const [profiles, setProfiles] = useState<{ id: number; name: string }[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [games, setGames] = useState<OwnedGame[]>([]);
  const [detail, setDetail] = useState<Details | null>(null);
  const [verifiedUrls, setVerifiedUrls] = useState<Record<number, string>>({});
  const [detailError, setDetailError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const installedCount = games.filter(game => game.installed).length;
  const visibleGames = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const result = games.filter(game => game.title.toLocaleLowerCase().includes(query) &&
      (filter === "all" || (filter === "installed" ? game.installed : !game.installed)));
    if (sort !== "recent") result.sort((a, b) => (sort === "az" ? 1 : -1) * a.title.localeCompare(b.title));
    return result;
  }, [games, search, filter, sort]);
  const [operation, setOperation] = useState({ busy: false, phase: "", progress: 0, bps: 0, eta: 0, cancellable: false });
  useEffect(() => {
    let mounted = true;
    const refresh = () => { void window.electron.getItchOperationState().then(state => { if (mounted) setOperation(state); }).catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, 500);
    return () => { mounted = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    mounted.current = true;
    setBusy(true);
    setMessage("Connecting to Butler. On first use, Hydra may download the official package.");
    setOk(true);
    const restore = async () => {
      try {
        const connection = await window.electron.getItchConnectionState();
        if (cancelled) return;
        setConnected(connection.connected);
        if (connection.busy) {
          retry = setTimeout(() => void restore(), 1000);
          return;
        }
        setMessage(connection.message);
        setOk(connection.connected);
        if (connection.connected) {
          const accounts = await window.electron.listItchAccounts();
          if (cancelled) return;
          setProfiles(accounts.profiles);
          const previous = Number(sessionStorage.getItem("itch-selected-profile"));
          const profile = accounts.profiles.find(p => p.id === previous) ??
            (accounts.profiles.length === 1 ? accounts.profiles[0] : undefined);
          if (profile) {
            setSelected(profile.id);
            const result = await window.electron.listOwnedItchGames(profile.id, 0);
            if (cancelled) return;
            setGames(result.games);
            setNextOffset(result.nextOffset);
            setLoaded(result.ok);
            setMessage(result.message);
            setOk(result.ok);
          }
        }
        setBusy(false);
      } catch {
        if (!cancelled) {
          setMessage("Could not restore the itch.io connection. Try selecting Butler again.");
          setOk(false);
          setBusy(false);
        }
      }
    };
    void restore();
    return () => { cancelled = true; mounted.current = false; clearTimeout(retry); };
  }, [setupAttempt]);

  async function openDetails(game: OwnedGame) {
    if (selected === null || busy || operation.busy) return;
    setDetailId(game.id); setDetail(null); setDetailError(""); setBusy(true);
    try {
      const result = await window.electron.getOwnedItchDetails(selected, game.id);
      if (result.ok && result.details) {
        setDetail(result.details);
        const url = result.details.url;
        if (url) setVerifiedUrls(previous => ({ ...previous, [game.id]: url }));
      }
      else setDetailError(result.message);
    } catch { setDetailError("Could not load details."); }
    finally { setBusy(false); }
  }

  async function gameAction(action: "install" | "play" | "update" | "uninstall", gameId: number) {
    if (selected === null || busy || operation.busy) return;
    setMessage("");
    setBusy(true);
    try {
      const result = await window.electron.runItchOperation(action, selected, gameId);
      if (!mounted.current) return;
      if (result.ok && action !== "play") await loadLibrary(selected, 0);
      setMessage(result.message);
      setOk(result.ok);
    } catch { setMessage("Game operation failed."); setOk(false); }
    finally { setBusy(false); }
  }

  function clearLibrary() {
    setVerifiedUrls({});
    setDetail(null); setDetailId(null); setDetailError("");
    setSelected(null);
    setGames([]);
    setNextOffset(null);
    setLoaded(false);
  }

  async function loadLibrary(id: number, offset: number) {
    setBusy(true);
    if (offset === 0) { clearLibrary(); setSelected(id); sessionStorage.setItem("itch-selected-profile", String(id)); }
    try {
      const result = await window.electron.listOwnedItchGames(id, offset);
      setMessage(result.message);
      setOk(result.ok);
      if (result.ok) {
        setGames(previous => Array.from(new Map([...(offset ? previous : []), ...result.games].map(game => [game.id, game])).values()));
        setNextOffset(result.nextOffset);
        setLoaded(true);
      }
    } catch { setMessage("Library request failed."); setOk(false); }
    finally { setBusy(false); }
  }
  async function refresh() {
    const result = await window.electron.listItchAccounts();
    setProfiles(result.profiles);
    if (selected !== null && !result.profiles.some(profile => profile.id === selected)) { clearLibrary(); sessionStorage.removeItem("itch-selected-profile"); }
    return result;
  }
  async function action(fn: () => Promise<{ message: string }>) {
    setBusy(true);
    try { const result = await fn(); setMessage(result.message); if ("ok" in result) setOk(result.ok === true); }
    catch { setMessage("Account operation failed."); setOk(false); }
    finally { setBusy(false); }
  }

  async function check() {
    setBusy(true);
    setChecking(true);
    setMessage("");
    setOk(false);
    try {
      const result = await window.electron.checkItchButlerConnection();
      setOk(result.ok);
      if (result.ok) {
        setConnected(true);
        const accounts = await refresh();
        if (accounts.profiles.length === 1) await loadLibrary(accounts.profiles[0].id, 0);
        else setMessage(result.message);
      } else setMessage(result.message);
    } catch {
      setMessage("Connection check failed.");
    } finally {
      setChecking(false);
      setBusy(false);
    }
  }

  if (!cataloguePage && new URLSearchParams(location.search).get("toolkit")==="1") return <ToolkitWorkspace/>;

  if (cataloguePage) return (
    <div className="itch-connection itch-connection--catalogue">
      <ItchDiscovery reopenListing={typeof reopenListing === "string" ? reopenListing : undefined} profileId={selected} profileName={profiles.find(profile => profile.id === selected)?.name ?? ""} accountBusy={busy} operation={operation} openConnection={() => navigate("/itch-connection")} verifiedGames={games.flatMap(game => verifiedUrls[game.id] ? [{ url: verifiedUrls[game.id], installed: game.installed }] : [])} openPage={(url,listing) => navigate("/browser", { state: { url, listing, returnTo: "/itch-catalogue" } })} />
    </div>
  );

  return (
    <div className="itch-connection">
      <header className="itch-connection__header">
        <div>
          <span className="itch-connection__eyebrow">ITCH.IO INTEGRATION</span>
          <h1>itch.io</h1>
          <p>Connect your itch.io account and manage your owned games in Hydra.</p>
        </div>
        <button type="button" className="hydra-custom-button" onClick={() => navigate("/itch-catalogue")}>Browse catalogue</button>
      </header>
      <div className="itch-connection__library">
      <section className="itch-connection__panel"><div className="itch-connection__row"><div><h2>Gallery Unlock &amp; Cheat Code Tool</h2><p>Scan installed games and manage independent save copies.</p></div><button type="button" className="hydra-custom-button" onClick={()=>navigate("/itch-connection?toolkit=1")}>Open toolkit</button></div></section>
      <ItchUpdateFixturePanel/>
      <ItchGameUpdatesPanel/>
      <section className="itch-connection__panel" aria-label="Download preferences">
        <h2>Download preferences</h2>
        <div className="itch-connection__filters">
          <label>Preferred download platform <select aria-label="Preferred download platform" value={downloadPreferences.platform} onChange={event=>changeDownloadPreferences({platform:event.target.value as DownloadPlatform})}>
            <option value="windows">Windows PC (ZIP/RAR/7z, install)</option><option value="android">Android (APK, save only)</option><option value="macos">macOS (ZIP/DMG, save only)</option><option value="linux">Linux (archive/AppImage, save only)</option>
          </select></label>
        </div>
        <div className="itch-connection__filters">
          <label>Preferred game language <select aria-label="Preferred game language" value={downloadPreferences.language} onChange={event=>changeDownloadPreferences({language:readDownloadLanguage(event.target.value)})}>
            {downloadLanguageOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <p>Original / unlabelled skips clearly marked translations. Specific languages require an explicit matching label; Hydra never guesses an unlabelled game's language.</p>
        <label>Simultaneous background downloads <select aria-label="Simultaneous background downloads" value={downloadPreferences.concurrency} onChange={event=>changeDownloadPreferences({concurrency:Number(event.target.value)})}>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}{n===3?" (default)":""}</option>)}</select></label>
        <p>Each background download is saved in its own folder under Downloads / Hydra itch downloads. Installations run one at a time. Reducing the limit does not cancel existing transfers.</p>
        <label><input type="checkbox" checked={downloadPreferences.background} onChange={event=>changeDownloadPreferences({background:event.target.checked})}/> Start eligible downloads in the background</label>
        <label><input type="checkbox" checked={downloadPreferences.preferLatest} onChange={event=>changeDownloadPreferences({preferLatest:event.target.checked})}/> Prefer the highest clearly identified stable version</label>
        <p>Hydra selects only the chosen platform. If versions or file choices are ambiguous, or itch.io requires payment, claim or sign-in, continue on the official page. Non-Windows files are saved, not installed or launched.</p>
        {preferencesMessage && <p role="status">{preferencesMessage}</p>}
      </section>
      <section className="itch-connection__panel" aria-label="Account and connection">
        <div className="itch-connection__row">
          <div>
            <h2>Your account</h2>
            <p>{connected ? "Butler connected" : busy ? "Connecting to Butler…" : "Butler not connected"}</p>
          </div>
          <span className={"itch-connection__status" + (connected ? " is-connected" : "")}>{connected ? "Connected" : "Not connected"}</span>
          <button type="button" className="itch-connection__secondary" aria-expanded={showSetup || !connected} onClick={() => setShowSetup(previous => !previous)}>Connection settings</button>
        </div>
        {(showSetup || !connected) && <div className="itch-connection__setup">
          <p>Hydra automatically prepares the official Butler service on supported Windows PCs. Manual selection is available if setup fails.</p>
          {!connected && <button disabled={busy || operation.busy} onClick={() => setSetupAttempt(previous => previous + 1)}>{busy && !checking ? "Preparing Butler…" : "Retry automatic setup"}</button>}
          <button type="button" disabled={busy || operation.busy} onClick={check}>{checking ? "Checking connection…" : connected ? "Change Butler executable" : "Select Butler and test connection"}</button>
        </div>}
        {connected && <>
          <p>Sign in through the official itch.io website. Account credentials remain local to Butler.</p>
          <div className="itch-connection__actions">
            <button disabled={busy || operation.busy} onClick={() => void action(window.electron.beginItchLogin)}>Sign in with itch.io</button>
            <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => void action(refresh)}>Refresh accounts</button>
          </div>
          {profiles.map(profile => <div className="itch-connection__account" key={profile.id}>
            <div><strong>{profile.name}</strong>{selected === profile.id && <span className="itch-connection__tag">Selected</span>}</div>
            <div className="itch-connection__actions">
              <button disabled={busy || operation.busy} onClick={() => void loadLibrary(profile.id, 0)}>View owned games</button>
              <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => {
                if (window.confirm("Remove this saved account?")) void action(async () => {
                  const result = await window.electron.forgetItchAccount(profile.id);
                  if (result.ok) { clearLibrary(); sessionStorage.removeItem("itch-selected-profile"); await refresh(); }
                  return result;
                });
              }}>Forget account</button>
            </div>
          </div>)}
        </>}
        {message && <p role="status" className={"itch-connection__message" + (ok ? "" : " is-error")}>{message}</p>}
      </section>
      {operation.busy && <section className="itch-connection__panel" role="status">
        <h2>{operation.phase}</h2>
        <progress max={1} value={operation.progress} />
        <p>{Math.round(operation.progress * 100)}% · {(operation.bps / 1048576).toFixed(2)} MiB/s {operation.eta > 0 ? " · " + Math.ceil(operation.eta) + "s remaining" : ""}</p>
        {operation.cancellable && <button onClick={() => void window.electron.cancelItchOperation().then(result => setMessage(result.message)).catch(() => setMessage("Could not cancel."))}>Cancel installation</button>}
      </section>}
      <section className="itch-connection__library">
        <div className="itch-connection__row">
          <div>
            <h2>My itch.io library</h2>
            <p>{loaded ? games.length + " games loaded · " + installedCount + " installed" : "Select your signed-in account to view your games."}</p>
          </div>
          {selected !== null && <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => void loadLibrary(selected, 0)}>Refresh library</button>}
        </div>
        {selected !== null && <>
          <div className="itch-connection__filters">
            <input type="search" aria-label="Search loaded games" placeholder="Search loaded games…" value={search} onChange={event => setSearch(event.target.value)} />
            <select aria-label="Installation status" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
              <option value="all">All games</option><option value="installed">Installed</option><option value="not-installed">Not installed</option>
            </select>
            <select aria-label="Sort games" value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
              <option value="recent">Library order</option><option value="az">Title A–Z</option><option value="za">Title Z–A</option>
            </select>
          </div>
          {loaded && visibleGames.length === 0 && <p>{games.length ? "No loaded games match your filters." : "No owned games returned."}</p>}
          {detailId !== null && <section className="itch-connection__panel" aria-label="Game details">
            <div className="itch-connection__row"><h2>{detail?.title || games.find(game => game.id === detailId)?.title || "Game details"}</h2><button disabled={busy} className="itch-connection__secondary" onClick={() => { setDetailId(null); setDetail(null); setDetailError(""); }}>Close details</button></div>
            {detailError && <p role="alert">{detailError}</p>}
            {!detail && !detailError && <p>Loading details…</p>}
            {detail && <div className="itch-connection__detail-layout">
              {detail.cover && <div className="itch-connection__detail-cover"><GameCover title={detail.title} cover={detail.cover} /></div>}
              <div className="itch-connection__detail-info">
              <p>{detail.developer ? "By " + detail.developer : "Developer not provided"}</p>
              <p>{detail.description || "No short description provided."}</p>
              <div className="itch-connection__actions">{detail.platforms.map(platform => <span className="itch-connection__tag" key={platform}>{platform === "osx" ? "macOS" : platform === "windows" ? "Windows" : "Linux"}</span>)}</div>
              {detail.url && <button onClick={() => navigate("/browser", { state: { url: detail.url, returnTo: "/itch-connection" } })}>View official game page</button>}
              </div>
            </div>}
          </section>}
          <div className="itch-connection__grid">
            {visibleGames.map(game => <article className="itch-connection__game" key={game.id}>
              <GameCover title={game.title} cover={game.cover} />
              <div className="itch-connection__game-content">
                <span className={"itch-connection__tag" + (game.installed ? " is-installed" : "")}>{game.installed ? "Installed" : "Owned"}</span>
                <h3>{game.title}</h3>
                <div className="itch-connection__actions">
                  <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => void openDetails(game)}>Details</button>
                  {game.installed ? <>
                    <button disabled={busy || operation.busy} onClick={() => void gameAction("play", game.id)}>Play</button>
                    <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => void gameAction("update", game.id)}>Check &amp; update</button>
                    <button className="itch-connection__secondary" disabled={busy || operation.busy} onClick={() => void gameAction("uninstall", game.id)}>Uninstall</button>
                  </> : <button disabled={busy || operation.busy} onClick={() => void gameAction("install", game.id)}>Install</button>}
                </div>
              </div>
            </article>)}
          </div>
          {nextOffset !== null && <div className="itch-connection__more">
            <p>Search, filters and sorting apply to loaded games. Load more to see additional library entries.</p>
            <button disabled={busy || operation.busy} onClick={() => void loadLibrary(selected, nextOffset)}>Load more</button>
          </div>}
        </>}
      </section>
      </div>
      <p className="itch-connection__footnote">Native catalogue uses official itch.io feeds. Purchase or claim games through their official listings; installations use your authorised Butler library. One operation at a time.</p>
    </div>
  );
}
