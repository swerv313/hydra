import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "./itch-library-section.css";
import "../../components/hydra-custom-buttons.css";

type Snapshot = Awaited<ReturnType<typeof window.electron.listInstalledItchLibrary>>;
type Game = Snapshot["games"][number];
function Cover({ game }: { game: Game }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [game.cover]);
  return <div className="itch-main-library__cover">{game.cover && !failed ? <img src={game.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : game.title.slice(0, 2).toUpperCase()}</div>;
}
export function useItchInstalledLibrary() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [preferred, setPreferred] = useState<number | null>(() => {
    const value = Number(sessionStorage.getItem("itch-selected-profile"));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let previous: number | undefined;
    let wasBusy = false;
    const poll = () => { void window.electron.getItchOperationState().then(state => {
      if (!active) return;
      if (!state.busy && (wasBusy || (previous !== undefined && previous !== state.libraryRevision))) setRevision(n => n + 1);
      previous = state.libraryRevision;
      wasBusy = state.busy;
    }).catch(() => {}); };
    poll();
    const timer = setInterval(poll, 1500);
    return () => { active = false; clearInterval(timer); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setMessage("");
    void window.electron.listInstalledItchLibrary(preferred).then(result => {
      if (!active) return;
      setSnapshot(result);
      setMessage(result.message);
    }).catch(() => { if (active) { setSnapshot(null); setMessage("Could not load itch.io games."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [preferred, revision]);
  return { snapshot, loading, message, chooseProfile: (id: number) => {
    if (preferred === id) return;
    setSnapshot(null); setPreferred(id); sessionStorage.setItem("itch-selected-profile", String(id));
  }, refresh: () => setRevision(n => n + 1) };
}

export function ItchLibrarySection({ data, search, initialGameId, onBack }: { data: ReturnType<typeof useItchInstalledLibrary>; search: string; initialGameId?: number; onBack?: () => void }) {
  const { snapshot, loading, message, chooseProfile, refresh } = data;
  const [action, setAction] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<{ profileId: number; gameId: number } | null>(() => initialGameId && snapshot?.profileId ? { profileId: snapshot.profileId, gameId: initialGameId } : null);
  const [metadata, setMetadata] = useState<Awaited<ReturnType<typeof window.electron.getOwnedItchDetails>> | null>(null);
  const profileId = selected?.profileId;
  const gameId = selected?.gameId;
  useEffect(() => {
    let active = true;
    setMetadata(null);
    if (profileId && gameId) void window.electron.getOwnedItchDetails(profileId, gameId).then(result => { if (active) setMetadata(result); }).catch(() => { if (active) setMetadata({ ok: false, message: "Could not load game information." }); });
    return () => { active = false; };
  }, [profileId, gameId]);
  const details = metadata?.ok && metadata.details?.id === gameId ? metadata.details : undefined;
  const [activeScreenshot, setActiveScreenshot] = useState(0);
  useEffect(() => setActiveScreenshot(0), [profileId, gameId]);
  const screenshots = details?.screenshots ?? [];
  const banner = details?.banner ?? details?.cover;
  const selectedGame = selected && snapshot?.profileId === selected.profileId ? snapshot.games.find(game => game.id === selected.gameId) : undefined;
  useEffect(() => { if (!loading && selected && !selectedGame) setSelected(null); }, [loading, selected, selectedGame]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const games = (snapshot?.games ?? []).filter(game => game.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).sort((a,b) => a.title.localeCompare(b.title));
  async function run(game: Game, kind: "play" | "update" | "uninstall") {
    if (!snapshot?.profileId || action || loading) return;
    setAction(kind); setStatus("");
    try {
      const result = await window.electron.runItchOperation(kind, snapshot.profileId, game.id);
      if (alive.current) { setStatus(result.message); if (kind !== "play") refresh(); }
    } catch { if (alive.current) setStatus("Game operation failed."); }
    finally { if (alive.current) setAction(null); }
  }
  if (selectedGame) return <section className="itch-main-library" aria-label="itch.io game details">
    <div className="itch-main-library__actions"><button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => { setSelected(null); onBack?.(); }}>Back to games</button></div>
    <article className="itch-main-library__card" style={{ width: "100%" }}>
      <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap", padding: 24, minHeight: 220, background: banner ? `linear-gradient(90deg,rgba(23,21,28,.94),rgba(23,21,28,.76)), url("${encodeURI(banner).replace(/"/g, "%22")}") center / cover` : "linear-gradient(135deg,#30243f,#17151c)" }}>
        <div style={{ width: 240, maxWidth: "100%", flexShrink: 0, borderRadius: 10, overflow: "hidden" }}><Cover game={{ ...selectedGame, cover: details?.cover ?? selectedGame.cover }} /></div>
        <div style={{ flex: "1 1 240px", minWidth: 0 }}>
        <span className="itch-main-library__badge">itch.io · Installed</span>
        <h2 style={{ fontSize: 32, margin: "12px 0", overflowWrap: "anywhere" }}>{selectedGame.title}</h2>
        {details?.developer ? <p>By {details.developer}</p> : details?.creatorHandle ? <p>itch.io creator: {details.creatorHandle}</p> : null}
        <p>Managed by Butler</p>
        <p>Account: {snapshot?.profiles.find(profile => profile.id === snapshot.profileId)?.name ?? "itch.io"}</p>
        <div className="itch-main-library__actions">
          <button type="button" className="hydra-custom-button" disabled={loading || Boolean(action)} onClick={() => void run(selectedGame, "play")}>Play</button>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(selectedGame, "update")}>Check &amp; update</button>
          <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(selectedGame, "uninstall")}>Uninstall</button>
        </div>
        {details?.url && <div style={{ marginTop: 12 }}><button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={() => { if (details.url) void window.electron.openExternal(details.url).catch(() => setStatus("Could not open itch.io.")); }}>View on itch.io</button></div>}
        {action && <p role="status">Butler operation: {action}</p>}
        {status && <p role="status">{status}</p>}
        {loading && <p role="status">Refreshing game details…</p>}
        </div>
      </div>
      <div className="itch-main-library__body" style={{ padding: 24, gap: 16 }}>
        <h2>About this game</h2>
        <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.7, overflowWrap: "anywhere" }}>{!metadata ? "Loading game information…" : details?.description || "No description provided by itch.io."}</p>
        {metadata && !metadata.ok && <p role="status">{metadata.message}</p>}
        {screenshots.length > 0 && <section style={{ width: "100%", display: "grid", gap: 12 }} aria-label="Game screenshots">
          <h2>Screenshots</h2>
          <img key={screenshots[activeScreenshot] ?? screenshots[0]} src={screenshots[activeScreenshot] ?? screenshots[0]} alt={`Game screenshot ${activeScreenshot + 1}`} referrerPolicy="no-referrer" loading="lazy" style={{ width: "100%", maxHeight: 480, objectFit: "contain", background: "#17151c", borderRadius: 10 }} />
          <div className="itch-main-library__actions">{screenshots.map((src, index) => <button key={src} type="button" className={"hydra-custom-button" + (index === activeScreenshot ? "" : " hydra-custom-button--secondary")} aria-label={`Show screenshot ${index + 1}`} aria-pressed={index === activeScreenshot} onClick={() => setActiveScreenshot(index)}>{index + 1}</button>)}</div>
        </section>}
        <h2>Game information</h2>
        {details?.developer ? <p>Developer: {details.developer}</p> : details?.creatorHandle ? <p>itch.io creator account: {details.creatorHandle}</p> : metadata?.ok ? <p>Developer: Not provided</p> : null}
        {details?.genre && <p>Genre: {details.genre}</p>}
        {details?.publishedAt && <p>Published: {new Date(details.publishedAt).toLocaleDateString()}</p>}
        {details?.version && <p>Store version: {details.version}</p>}
        {!!details?.tags?.length && <div className="itch-main-library__actions" aria-label="Game tags">{details.tags.map(tag => <span className="itch-main-library__badge" key={tag}>{tag}</span>)}</div>}
        {!!details?.platforms.length && <p>Platforms: {details.platforms.map(platform => ({ windows: "Windows", linux: "Linux", osx: "macOS" })[platform as "windows" | "linux" | "osx"] ?? platform).join(", ")}</p>}
        {details?.classification && <p>Type: {details.classification}</p>}
        <p>Installation: Installed · itch.io Butler</p>
      </div>
    </article>
  </section>;
  return <section className="itch-main-library" aria-label="Installed itch.io games">
    <div className="itch-main-library__header">
      <div><h2>Installed itch.io games</h2><p>Managed by Butler · {games.length} shown</p></div>
      <div className="itch-main-library__actions">
        <Link className="hydra-custom-button hydra-custom-button--secondary" to="/itch-connection">Manage itch.io</Link>
        <button className="hydra-custom-button" disabled={loading || Boolean(action)} onClick={refresh}>Refresh</button>
      </div>
    </div>
    {!!snapshot?.profiles.length && <div className="itch-main-library__actions">{snapshot.profiles.map(profile =>
      <button key={profile.id} className={"hydra-custom-button" + (profile.id === snapshot.profileId ? "" : " hydra-custom-button--secondary")} disabled={loading || Boolean(action)} aria-pressed={profile.id === snapshot.profileId} onClick={() => chooseProfile(profile.id)}>{profile.name}</button>)}</div>}
    {loading && <p role="status">Loading installed itch.io games…</p>}
    {message && <p role="status">{message}</p>}
    {action && <p role="status">Butler operation: {action}</p>}
    {status && <p role="status">{status}</p>}
    {!loading && snapshot?.ok && snapshot.profileId !== null && games.length === 0 && <p>{search.trim() ? "No installed itch.io games match your search." : "No installed itch.io games found."}</p>}
    <div className="itch-main-library__grid">{games.map(game => <article key={game.id} className="itch-main-library__card">
      <button type="button" aria-label={"View details for " + game.title} disabled={loading || Boolean(action)} style={{ display: "block", width: "100%", padding: 0, border: 0, background: "transparent", cursor: "pointer" }} onClick={() => { if (snapshot?.profileId) { setStatus(""); setSelected({ profileId: snapshot.profileId, gameId: game.id }); } }}><Cover game={game} /></button>
      <div className="itch-main-library__body"><span className="itch-main-library__badge">itch.io · Installed</span><h3>{game.title}</h3>
        <button type="button" className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => { if (snapshot?.profileId) { setStatus(""); setSelected({ profileId: snapshot.profileId, gameId: game.id }); } }}>Game details</button>
        <div className="itch-main-library__actions">
          <button className="hydra-custom-button" disabled={loading || Boolean(action)} onClick={() => void run(game, "play")}>Play</button>
          <button className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(game, "update")}>Check &amp; update</button>
          <button className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(game, "uninstall")}>Uninstall</button>
        </div>
      </div>
    </article>)}</div>
  </section>;
}
