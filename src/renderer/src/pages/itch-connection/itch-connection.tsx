import { useEffect, useRef, useState } from "react";
import "./itch-connection.css";

export function ItchConnection() {
  const [busy, setBusy] = useState(true);
  const [checking, setChecking] = useState(false);
  const [setupAttempt, setSetupAttempt] = useState(0);
  const mounted = useRef(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [connected, setConnected] = useState(false);
  const [profiles, setProfiles] = useState<{ id: number; name: string }[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [games, setGames] = useState<{ id: number; title: string; installed: boolean }[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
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

  return (
    <div className="itch-connection" style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 }}>
      <h1>itch.io connection</h1>
      <p>Experimental connection diagnostic for the official itch.io Butler service.</p>
      <p>Hydra automatically prepares the official Butler service on supported Windows PCs. If automatic setup fails, retry or select an official executable manually.</p>
      {!connected && <button disabled={busy || operation.busy} onClick={() => setSetupAttempt(previous => previous + 1)}>{busy && !checking ? "Preparing Butler…" : "Retry automatic setup"}</button>}
      <button type="button" disabled={busy || operation.busy} onClick={check}
        >
        {checking ? "Checking connection…" : connected ? "Change Butler executable" : "Select Butler and test connection"}
      </button>
      {message && <p role="status" style={{ color: ok ? "#86d8a0" : "#ffb6b6" }}>{message}</p>}
      {connected && <>
        <h2>Your itch.io account</h2>
        <p>Sign in using your own account in the official itch.io website. Account credentials are stored locally by Butler.</p>
        <button disabled={busy || operation.busy} onClick={() => void action(window.electron.beginItchLogin)}>Sign in with itch.io</button>
        <button disabled={busy || operation.busy} onClick={() => void action(refresh)}>Refresh accounts</button>
        {profiles.map(profile => <div key={profile.id}>{profile.name} <button disabled={busy || operation.busy} onClick={() => void loadLibrary(profile.id, 0)}>View owned games</button> <button disabled={busy || operation.busy} onClick={() => {
          if (window.confirm("Remove this saved account?")) void action(async () => {
            const result = await window.electron.forgetItchAccount(profile.id);
            if (result.ok) { clearLibrary(); sessionStorage.removeItem("itch-selected-profile"); await refresh(); }
            return result;
          });
        }}>Forget account</button></div>)}
      </>}
        {operation.busy && <div role="status">
          <p>{operation.phase}</p>
          <progress max={1} value={operation.progress} style={{ width: "100%" }} />
          <p>{Math.round(operation.progress * 100)}% · {(operation.bps / 1048576).toFixed(2)} MiB/s {operation.eta > 0 ? " · " + Math.ceil(operation.eta) + "s remaining" : ""}</p>
          {operation.cancellable && <button onClick={() => void window.electron.cancelItchOperation().then(result => setMessage(result.message)).catch(() => setMessage("Could not cancel."))}>Cancel installation</button>}
        </div>}
      {selected !== null && <section>
        <h2>Owned library</h2>
        {loaded && <p>{games.length} owned games loaded.</p>}
        {loaded && games.length === 0 && <p>No owned games returned.</p>}
        <ul style={{ display: "flex", flexDirection: "column", gap: 12 }}>{games.map(game => <li key={game.id}>
          <p>{game.title}{game.installed ? " — Installed" : ""}</p>
          {game.installed ? <>
            <button disabled={busy || operation.busy} onClick={() => void gameAction("play", game.id)}>Play</button>{" "}
            <button disabled={busy || operation.busy} onClick={() => void gameAction("update", game.id)}>Check &amp; update</button>{" "}
            <button disabled={busy || operation.busy} onClick={() => void gameAction("uninstall", game.id)}>Uninstall</button>
          </> : <button disabled={busy || operation.busy} onClick={() => void gameAction("install", game.id)}>Install</button>}
        </li>)}</ul>
        {nextOffset !== null && <button disabled={busy || operation.busy} onClick={() => void loadLibrary(selected, nextOffset)}>Load more</button>}
      </section>}
      <p>Experimental native-game lifecycle. Sign-in, install, launch, update and uninstall still require real Windows testing. One operation at a time. No automatic execution or license approval.</p>
    </div>
  );
}
