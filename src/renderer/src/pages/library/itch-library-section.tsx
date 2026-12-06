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

export function ItchLibrarySection({ data, search }: { data: ReturnType<typeof useItchInstalledLibrary>; search: string }) {
  const { snapshot, loading, message, chooseProfile, refresh } = data;
  const [action, setAction] = useState<string | null>(null);
  const [status, setStatus] = useState("");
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
      <Cover game={game} />
      <div className="itch-main-library__body"><span className="itch-main-library__badge">itch.io · Installed</span><h3>{game.title}</h3>
        <div className="itch-main-library__actions">
          <button className="hydra-custom-button" disabled={loading || Boolean(action)} onClick={() => void run(game, "play")}>Play</button>
          <button className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(game, "update")}>Check &amp; update</button>
          <button className="hydra-custom-button hydra-custom-button--secondary" disabled={loading || Boolean(action)} onClick={() => void run(game, "uninstall")}>Uninstall</button>
        </div>
      </div>
    </article>)}</div>
  </section>;
}
