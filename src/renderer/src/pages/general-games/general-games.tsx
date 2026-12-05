import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import "../external-games/external-games.scss";

interface Game {
  platform: string;
  title: string;
  url: string;
  adult: false;
  description?: string;
  release_date?: string;
  tags?: string[];
}

interface Catalogue {
  generatedAt: string;
  items: Game[];
}

const URL = "https://raw.githubusercontent.com/swerv313/hydra-adult-game-source/main/general-game-catalogue/catalogue.json";
const CACHE = "general-games-catalogue-v1";
const PAGE_SIZE = 48;
const buttonStyle = {
  background: "#6945b8", color: "#fff", border: "1px solid #9274db",
  borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer",
};

function isGame(value: unknown): value is Game {
  if (!value || typeof value !== "object") return false;
  const game = value as Partial<Game>;
  if (game.adult !== false || typeof game.title !== "string" || !game.title.trim() ||
    typeof game.platform !== "string" || typeof game.url !== "string") return false;
  try {
    const url = new globalThis.URL(game.url);
    return url.protocol === "https:" && !url.username && !url.password &&
      (game.description === undefined || typeof game.description === "string") &&
      (game.release_date === undefined || typeof game.release_date === "string") &&
      (game.tags === undefined || (Array.isArray(game.tags) && game.tags.every((tag) => typeof tag === "string")));
  } catch {
    return false;
  }
}

function parseCatalogue(value: unknown): Catalogue {
  if (!value || typeof value !== "object") throw new Error("Invalid catalogue");
  const data = value as Partial<Catalogue>;
  if (!Array.isArray(data.items) || typeof data.generatedAt !== "string") throw new Error("Invalid catalogue");
  return { generatedAt: data.generatedAt, items: data.items.filter(isGame) };
}

export default function GeneralGames() {
  const navigate = useNavigate();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("title");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Game | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    try {
      const saved = localStorage.getItem(CACHE);
      if (saved) setCatalogue(parseCatalogue(JSON.parse(saved)));
    } catch {
      // Invalid or unavailable cache is ignored.
    }
    void (async () => {
      try {
        const response = await fetch(URL, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Catalogue request failed (HTTP " + response.status + ")");
        const next = parseCatalogue(await response.json());
        if (controller.signal.aborted) return;
        setCatalogue(next);
        try {
          localStorage.setItem(CACHE, JSON.stringify(next));
        } catch {
          // Browsing still works without local storage.
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Catalogue unavailable");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [refresh]);

  const games = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalogue?.items ?? []).filter((game) =>
      [game.title, game.description ?? "", ...(game.tags ?? [])].some((value) => value.toLowerCase().includes(needle))
    ).sort((a, b) => sort === "release"
      ? (Date.parse(b.release_date || "") || 0) - (Date.parse(a.release_date || "") || 0) || a.title.localeCompare(b.title)
      : a.title.localeCompare(b.title));
  }, [catalogue, query, sort]);

  const open = (game: Game) => navigate("/browser", { state: { url: game.url, returnTo: "/general-games" } });

  if (selected) return (
    <main className="external-games">
      <header className="external-games__heading">
        <div><h1>{selected.title}</h1><p>General Games · {selected.platform}</p></div>
        <button type="button" onClick={() => setSelected(null)}>Back to catalogue</button>
      </header>
      <article className="external-games__card" style={{ maxWidth: 850 }}>
        <h2>Game information</h2>
        <p style={{ maxHeight: "none" }}>{selected.description || "No description available."}</p>
        <p>Release date: {selected.release_date || "Unknown"}</p>
        <p>Tags: {selected.tags?.join(", ") || "Not available"}</p>
        <p>Metadata source: {selected.platform}</p>
        <button type="button" style={{ ...buttonStyle, marginTop: 16 }} onClick={() => open(selected)}>Open official listing</button>
      </article>
    </main>
  );

  return (
    <main className="external-games">
      <header className="external-games__heading">
        <div><h1>General Games</h1><p>Browse general-audience game metadata and official websites. Listings are not downloads.</p></div>
        <button type="button" onClick={() => setRefresh((n) => n + 1)}>Refresh</button>
      </header>
      <div className="external-games__filters">
        <input type="search" aria-label="Search general games" placeholder="Search general games..." value={query}
          onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
        <label>Sort by
          <select value={sort} onChange={(event) => { setSort(event.target.value); setLimit(PAGE_SIZE); }}>
            <option value="title">Title A–Z</option>
            <option value="release">Newest release date</option>
          </select>
        </label>
      </div>
      <div className="external-games__status" aria-live="polite">
        {loading && !catalogue ? "Loading catalogue..." : games.length + " of " + (catalogue?.items.length ?? 0) + " games"}
        {catalogue && " · Updated " + new Date(catalogue.generatedAt).toLocaleDateString()}
      </div>
      {error && <div className="external-games__error" role="alert">{error}. {catalogue ? "Showing saved catalogue." : "Try refreshing."}</div>}
      {!loading && !error && games.length === 0 && <p>No games match your search.</p>}
      <div className="external-games__grid">
        {games.slice(0, limit).map((game) => (
          <article className="external-games__card" key={game.platform + ":" + game.url}>
            <div className="external-games__meta"><span>{game.platform}</span><span>{game.release_date || "Date unknown"}</span></div>
            <div style={{ background: "linear-gradient(135deg, #382862, #171723)", borderRadius: 8, aspectRatio: "16 / 9", display: "grid", placeItems: "center", textAlign: "center", padding: 12, marginTop: 12, overflow: "hidden" }}>
              <strong style={{ overflowWrap: "anywhere" }}>{game.title}</strong>
            </div>
            <h2>{game.title}</h2>
            {game.description && <p>{game.description}</p>}
            <button type="button" style={{ ...buttonStyle, marginTop: "auto" }} onClick={() => setSelected(game)}>View details</button>
          </article>
        ))}
      </div>
      {limit < games.length && <button type="button" style={{ ...buttonStyle, alignSelf: "center", margin: "20px 0" }} onClick={() => setLimit((n) => n + PAGE_SIZE)}>Load more ({Math.min(limit, games.length)}/{games.length})</button>}
    </main>
  );
}
