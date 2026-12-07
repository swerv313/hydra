import { useRef, useState } from "react";

type Operation = { busy: boolean; phase: string; progress: number; bps: number; eta: number; cancellable: boolean };
type Props = {
  profileId: number | null;
  profileName: string;
  title: string;
  url: string;
  accountBusy: boolean;
  operation: Operation;
  openConnection: () => void;
};

export function CatalogueOwnership({ profileId, profileName, title, url, accountBusy, operation, openConnection }: Props) {
  const [game, setGame] = useState<{ id: number; installed: boolean; owned: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const locked = useRef(false);
  const disabled = working || accountBusy || operation.busy;
  async function verify() {
    if (profileId === null || disabled || locked.current) return;
    locked.current = true;
    setWorking(true);
    setMessage("Checking availability on itch.io…");
    setGame(null);
    try {
      const result = await window.electron.lookupCatalogueOwnership(profileId, title, url);
      setGame(result.ok ? result.game : null);
      setMessage(result.game && result.ok ? (result.game.owned ? "Ownership verified." : "Free game verified.") : result.message);
    } catch { setMessage("Availability check failed. Try again."); }
    finally { setWorking(false); locked.current = false; }
  }
  async function run(action: "install" | "play") {
    if (profileId === null || !game || disabled || locked.current) return;
    locked.current = true;
    setWorking(true);
    setMessage(action === "install" ? "Preparing installation…" : "Preparing game launch…");
    try {
      const result = await window.electron.runItchOperation(action, profileId, game.id);
      setMessage(result.message);
      if (result.ok && action === "install") {
        const verified = await window.electron.lookupCatalogueOwnership(profileId, title, url);
        setGame(verified.ok ? verified.game : null);
        if (!verified.game?.installed) setMessage(result.message + " Refresh availability to confirm the installation.");
      }
    } catch { setMessage("Operation failed. Check your account and Butler."); }
    finally { setWorking(false); locked.current = false; }
  }
  return <section className="itch-connection__panel" aria-label="Catalogue installation">
    <h2>Install and play</h2>
    {profileId === null ? <>
      <p>{accountBusy ? "Restoring your account…" : "Select a signed-in itch.io account to install games."}</p>
      <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={openConnection}>Manage itch.io connection</button>
    </> : <>
      <p>Account: {profileName || "itch.io"}</p>
      <div className="itch-connection__actions">
        {game && <button type="button" className="hydra-custom-button" disabled={disabled} onClick={()=>void run(game.installed ? "play" : "install")}>{game.installed ? "Play" : "Install"}</button>}
        <button type="button" className={"hydra-custom-button" + (game ? " hydra-custom-button--secondary" : "")} disabled={disabled} onClick={()=>void verify()}>{game ? "Refresh availability" : "Check availability"}</button>
      </div>
      {game && <span className="itch-connection__tag is-installed">{game.installed ? "Installed" : game.owned ? "Owned" : "Free download"}</span>}
      {message && <p role="status">{message}</p>}
      {operation.busy && working && <>
        <p>{operation.phase}</p>
        <progress max={1} value={operation.progress}/>
        <p>{Math.round(operation.progress * 100)}% · {(operation.bps / 1048576).toFixed(2)} MiB/s</p>
        {operation.cancellable && <button type="button" className="hydra-custom-button hydra-custom-button--secondary" onClick={()=>void window.electron.cancelItchOperation().then(result=>setMessage(result.message)).catch(()=>setMessage("Could not cancel."))}>Cancel installation</button>}
      </>}
    </>}
    <p>Free public downloads do not require ownership. Paid or restricted games must be purchased or claimed on their official listing.</p>
  </section>;
}
