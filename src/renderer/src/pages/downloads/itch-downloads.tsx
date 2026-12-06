import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import "../../components/hydra-custom-buttons.css";
import "./itch-downloads.css";

type State = Awaited<ReturnType<typeof window.electron.getItchOperationState>>;
export function useItchDownloadState() {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    let active = true;
    let requesting = false;
    const poll = async () => {
      if (requesting) return;
      requesting = true;
      try {
        const next = await window.electron.getItchOperationState();
        if (active) setState(next);
      } catch { if (active) setState(null); }
      finally { requesting = false; }
    };
    void poll();
    const timer = setInterval(() => void poll(), 500);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return state;
}
export function isItchDownloadVisible(state: State | null) {
  return Boolean(state && ((state.busy && (state.action === "install" || state.action === "update")) || state.lastDownload));
}
export function ItchDownloads({ state }: { state: State | null }) {
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState("");
  const active = state?.busy && (state.action === "install" || state.action === "update");
  useEffect(() => { if (!active) setMessage(""); }, [active]);
  if (!state || !isItchDownloadVisible(state)) return null;
  async function cancel() {
    setCancelling(true);
    try { setMessage((await window.electron.cancelItchOperation()).message); }
    catch { setMessage("Could not cancel."); }
    finally { setCancelling(false); }
  }
  return <section className="itch-downloads" aria-label="itch.io downloads">
    <div className="itch-downloads__header"><h2>itch.io downloads</h2><Link className="hydra-custom-button hydra-custom-button--secondary" to="/itch-connection">Manage itch.io</Link></div>
    {active ? <article className="itch-downloads__card">
      <span className="itch-downloads__source">itch.io · {state.action === "update" ? "Updating" : "Installing"}</span>
      <h3>{state.title || "itch.io game"}</h3><p>{state.phase}</p>
      <progress max={1} value={state.progress} aria-label="Current Butler task progress" />
      <p>{Math.round(state.progress * 100)}% · {(state.bps / 1048576).toFixed(2)} MiB/s{state.eta > 0 ? " · " + Math.ceil(state.eta) + "s remaining" : ""}</p>
      {state.cancellable && <button className="hydra-custom-button hydra-custom-button--secondary" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? "Cancelling…" : "Cancel installation"}</button>}
      {message && <p role="status">{message}</p>}
    </article> : state.lastDownload && <article className="itch-downloads__card">
      <span className="itch-downloads__source">itch.io · Last operation this session</span>
      <h3>{state.lastDownload.title}</h3>
      <p>{state.lastDownload.ok ? "Completed" : state.lastDownload.message}</p>
      <Link className="hydra-custom-button" to="/library">Open library</Link>
    </article>}
  </section>;
}
