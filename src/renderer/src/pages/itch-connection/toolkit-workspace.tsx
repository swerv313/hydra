import { useState, useEffect, useCallback } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import type {
  ToolkitRequest,
  ToolkitResult,
  Capability,
} from "../../../../shared/toolkit";
import { ProfileGenerationTest } from "./renpy-workspace";
import { engineViews } from "./engine-views";
import { ToolkitUserCodes } from "./toolkit-user-codes";
import "./itch-connection.css";
import "../../components/hydra-custom-buttons.css";

const labels: Record<Capability, string> = {
  "script-scan": "Read-only script scan",
  "save-profiles": "Save profiles",
};

function InstalledTools({ objectId }: { objectId: string }) {
  const [result, setResult] = useState<ToolkitResult | null>(null);
  const [busy, setBusy] = useState(true);
  const inspect = useCallback(
    async (operation: ToolkitRequest["operation"]) => {
      setBusy(true);
      try {
        setResult(
          await window.electron.inspectToolkit({ objectId, operation })
        );
      } catch {
        setResult({
          ok: false,
          reason: "inaccessible",
          message: "Could not inspect the game.",
          evidence: [],
        });
      } finally {
        setBusy(false);
      }
    },
    [objectId]
  );

  useEffect(() => {
    // Avoid competing for the transfer lock while the game selection is changing.
    const timer = setTimeout(() => void inspect("detect"), 150);
    return () => clearTimeout(timer);
  }, [inspect]);

  if (!result) return <p role="status">Checking game engine…</p>;
  if (!result.ok)
    return (
      <section className="itch-connection__panel">
        <p role="status">{result.message}</p>
        {result.evidence.map((item, i) => (
          <small key={i}>{item}</small>
        ))}
        <p>Scanning and save profiles are unavailable for this selection.</p>
        <button
          type="button"
          className="hydra-custom-button"
          disabled={busy}
          onClick={() => void inspect("detect")}
        >
          Check again
        </button>
      </section>
    );

  const view = engineViews[result.engine];
  const Profiles = view.Profiles;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="itch-connection__panel">
        <h2>2. Find cheat codes and gallery features</h2>
        <strong>
          {view.name} · {result.capabilities.map((c) => labels[c]).join(" · ")}
        </strong>
        <small>{result.evidence}</small>
        <p>
          {view.description} No game files or saves are changed. No source is
          uploaded.
        </p>
        <button
          type="button"
          className="hydra-custom-button"
          disabled={busy}
          onClick={() => void inspect("scan")}
        >
          {busy ? "Scanning game scripts…" : "Scan game for codes and gallery"}
        </button>
        {!busy && result.kind === "scanned" && (
          <>
            <p role="status">{result.message}</p>
            {view.render(result)}
          </>
        )}
      </section>
      {Profiles && result.capabilities.includes("save-profiles") ? (
        <Profiles objectId={objectId} />
      ) : (
        <p>Save profiles are unavailable for this engine.</p>
      )}
    </div>
  );
}

export function ToolkitWorkspace() {
  const navigate = useNavigate(),
    location = useLocation();
  const { library } = useLibrary();
  const games = library
    .filter(
      (g) =>
        g.shop === "custom" &&
        !g.isDeleted &&
        !!g.executablePath &&
        !!g.itchListing &&
        !g.itchUpdateFixture
    )
    .sort((a, b) => a.title.localeCompare(b.title));
  const initial = new URLSearchParams(location.search).get("game") ?? "";
  const [chosen, setChosen] = useState(initial);
  const selected = games.find((g) => g.objectId === chosen);
  return (
    <div className="itch-connection">
      <header className="itch-connection__header">
        <div>
          <span className="itch-connection__eyebrow">
            ITCH.IO CONNECTION / TOOLS
          </span>
          <h1>Gallery Unlock &amp; Cheat Code Tool</h1>
          <p>Game Toolkit · Experimental local tools</p>
        </div>
        <button
          type="button"
          className="hydra-custom-button hydra-custom-button--secondary"
          onClick={() => navigate("/itch-connection")}
        >
          Back to itch.io Connection
        </button>
      </header>
      <section className="itch-connection__panel" aria-label="Choose game">
        <h2>1. Choose your game</h2>
        <div className="itch-connection__filters">
          <select
            aria-label="Installed game"
            value={selected?.objectId ?? ""}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">Select an installed itch.io game</option>
            {games.map((game) => (
              <option key={game.objectId} value={game.objectId}>
                {game.title}
              </option>
            ))}
          </select>
        </div>
        {!games.length && (
          <p>No installed itch.io games are available. Install a game first.</p>
        )}
        {selected && <p>Selected: {selected.title}</p>}
      </section>
      <details className="itch-connection__panel">
        <summary>Developer tests (optional)</summary>
        <ProfileGenerationTest />
      </details>
      {selected && (
        <div key={selected.objectId} style={{display:"flex",flexDirection:"column",gap:16}}><InstalledTools objectId={selected.objectId}/><ToolkitUserCodes objectId={selected.objectId}/></div>
      )}
    </div>
  );
}
