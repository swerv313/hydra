import { useState } from "react";

export function ItchConnection() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [connected, setConnected] = useState(false);
  const [profiles, setProfiles] = useState<{ id: number; name: string }[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [games, setGames] = useState<{ id: number; title: string; installed: boolean }[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  function clearLibrary() {
    setSelected(null);
    setGames([]);
    setNextOffset(null);
    setLoaded(false);
  }

  async function loadLibrary(id: number, offset: number) {
    setBusy(true);
    if (offset === 0) { clearLibrary(); setSelected(id); }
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
    if (selected !== null && !result.profiles.some(profile => profile.id === selected)) clearLibrary();
    return result;
  }
  async function action(fn: () => Promise<{ message: string }>) {
    setBusy(true);
    try { setMessage((await fn()).message); }
    catch { setMessage("Account operation failed."); }
    finally { setBusy(false); }
  }

  async function check() {
    setBusy(true);
    setMessage("");
    setOk(false);
    clearLibrary();
    setProfiles([]);
    setConnected(false);
    try {
      const result = await window.electron.checkItchButlerConnection();
      setOk(result.ok);
      if (result.ok) setConnected(true);
      setMessage(result.message);
    } catch {
      setMessage("Connection check failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 }}>
      <h1>itch.io connection</h1>
      <p>Experimental connection diagnostic for the official itch.io Butler service.</p>
      <p>Download Butler from itch.io's official distribution, extract it, and select its executable below. Only select a binary you trust.</p>
      <button type="button" disabled={busy} onClick={check}
        style={{ alignSelf: "flex-start", background: "#6945b8", color: "#fff", border: "1px solid #9274db", borderRadius: 8, padding: "12px 20px", cursor: busy ? "wait" : "pointer" }}>
        {busy ? "Checking connection…" : "Select Butler and test connection"}
      </button>
      {message && <p role="status" style={{ color: ok ? "#86d8a0" : "#ffb6b6" }}>{message}</p>}
      {connected && <>
        <h2>Your itch.io account</h2>
        <p>Sign in using your own account in the official itch.io website. Account credentials are stored locally by Butler.</p>
        <button disabled={busy} onClick={() => void action(window.electron.beginItchLogin)}>Sign in with itch.io</button>
        <button disabled={busy} onClick={() => void action(refresh)}>Refresh accounts</button>
        {profiles.map(profile => <div key={profile.id}>{profile.name} <button disabled={busy} onClick={() => void loadLibrary(profile.id, 0)}>View owned games</button> <button disabled={busy} onClick={() => {
          if (window.confirm("Remove this saved account?")) void action(async () => {
            const result = await window.electron.forgetItchAccount(profile.id);
            if (result.ok) { clearLibrary(); await refresh(); }
            return result;
          });
        }}>Forget account</button></div>)}
      </>}
      {selected !== null && <section>
        <h2>Owned library</h2>
        {loaded && <p>{games.length} owned games loaded.</p>}
        {loaded && games.length === 0 && <p>No owned games returned.</p>}
        <ul>{games.map(game => <li key={game.id}>{game.title}{game.installed ? " — Installed" : ""}</li>)}</ul>
        {nextOffset !== null && <button disabled={busy} onClick={() => void loadLibrary(selected, nextOffset)}>Load more</button>}
      </section>}
      <p>Experimental: account sign-in and owned-library retrieval require live validation. Installation and launching are not implemented.</p>
    </div>
  );
}
