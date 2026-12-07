import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./external-games.scss";

type Platform = "itch.io" | "F95zone" | "Nutaku";
type GameType = "PC" | "Browser" | "Unknown" | string;

interface ExternalGame {
  platform: Platform;
  title: string;
  url: string;
  release_date?: string;
  cover_url?: string;
  screenshot_urls?: string[];
  first_seen?: string;
  last_seen?: string;
  description?: string;
  adult?: boolean | null;
  game_type?: GameType;
}

interface ExternalCatalogue {
  name: string;
  count: number;
  generatedAt: string;
  items: ExternalGame[];
}

const CATALOGUE_URL =
  "https://raw.githubusercontent.com/swerv313/hydra-adult-game-source/main/hydra-adult-game-project/catalogue.json";

const PAGE_SIZE = 48;
const cleanTitle = (title: string) => title.replace(/(?:\s*\[(?:free|paid|windows|linux|mac|macos|android|html5|visual novel|adventure|simulation|role playing|platformer|puzzle|other)\])+\s*$/gi, "").trim() || title;

const decodeText = (value: string) => value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|amp|quot|apos|lt|gt);/gi, (match, decimal, hex) => {
  const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : undefined;
  if (code !== undefined) return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  return ({ "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">" } as Record<string, string>)[match.toLowerCase()] ?? match;
});

const resolveType = (game: ExternalGame) => {
  if (game.game_type && game.game_type.toLowerCase() !== "unknown") return game.game_type;
  if (/\[(?:html5|browser)\]/i.test(game.title)) return "Browser";
  if (/\[(?:windows|macos|mac|linux)\]/i.test(game.title)) return "PC";
  return "Unknown";
};

const CACHE_KEY = "external-catalogue-v1";

const PLATFORMS: Platform[] = ["itch.io", "F95zone", "Nutaku"];

const isExternalGame = (value: unknown): value is ExternalGame => {
  if (!value || typeof value !== "object") return false;
  const game = value as Partial<ExternalGame>;
  if (
    !game.title ||
    typeof game.title !== "string" ||
    !game.url ||
    typeof game.url !== "string" ||
    !PLATFORMS.includes(game.platform as Platform)
  ) {
    return false;
  }
  try {
    const url = new URL(game.url);
    const host = url.hostname.toLowerCase();
    const domain = game.platform === "F95zone" ? "f95zone.to" : game.platform === "Nutaku" ? "nutaku.net" : "itch.io";
    return url.protocol === "https:" && !url.username && !url.password &&
      (host === domain || host.endsWith(`.${domain}`)) &&
      (game.description === undefined || typeof game.description === "string") &&
      (game.game_type === undefined || typeof game.game_type === "string");
  } catch {
    return false;
  }
};

function GeneratedCover({ game }: { game: ExternalGame }) {
  const title = decodeText(cleanTitle(game.title));
  let hash = 0;
  for (const char of game.url) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", minHeight: 0, boxSizing: "border-box", overflow: "hidden", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "8%", color: "#fff", background: `radial-gradient(ellipse at 90% 0%, hsla(${(hue + 55) % 360}, 70%, 55%, 0.5), transparent 65%), linear-gradient(135deg, hsl(${hue}, 48%, 25%), hsl(${(hue + 30) % 360}, 45%, 10%))` }}>
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase" }}>{game.platform}</span>
      <span title={title} style={{ fontSize: "clamp(14px, 1.6vw, 26px)", fontWeight: 800, lineHeight: 1.15, overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", textShadow: "0 2px 8px #0008" }}>{title}</span>
      <span style={{ fontSize: 9, opacity: 0.8, letterSpacing: "0.08em", textTransform: "uppercase" }}>Generated cover</span>
    </div>
  );
}

function GameCover({ game }: { game: ExternalGame }) {
  const [failed, setFailed] = useState(false);
  let source: string | undefined;
  try {
    const url = new URL(game.cover_url || "");
    if (url.protocol === "https:" && !url.username && !url.password && url.hostname === "img.itch.zone") source = url.href;
  } catch {
    // Missing or invalid artwork.
  }
  return <div style={{ aspectRatio: "16 / 9", background: "rgba(128,128,128,0.12)", borderRadius: 8, display: "grid", placeItems: "center", overflow: "hidden", marginTop: 12, color: "#aaa" }}>
    {source && !failed ? <img src={source} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <GeneratedCover game={game} />}
  </div>;
}

function ScreenshotGallery({ game }: { game: ExternalGame }) {
  const [failed, setFailed] = useState<string[]>([]);
  const urls = Array.isArray(game.screenshot_urls) ? [...new Set(game.screenshot_urls)].filter((value) => {
    if (typeof value !== "string") return false;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && url.hostname === "img.itch.zone";
    } catch {
      return false;
    }
  }).slice(0, 12).filter((url) => !failed.includes(url)) : [];
  if (!urls.length) return null;
  return <section aria-label="Screenshots">
    <h2>Screenshots</h2>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
      {urls.map((url, index) => <img key={url} src={url} alt={`Screenshot ${index + 1}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((previous) => [...previous, url])} style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "contain", borderRadius: 8 }} />)}
    </div>
  </section>;
}

export default function ExternalGames() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ExternalGame[]>([]);
  const [query, setQuery] = useState("");
  const [selectedGame, setSelectedGame] = useState<ExternalGame | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [platform, setPlatform] = useState<Platform | "All">("All");
  const [gameType, setGameType] = useState<"All" | "PC" | "Browser" | "Unknown">("All");
  const [sort, setSort] = useState<"title" | "release" | "added">("title");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [refreshIndex, setRefreshIndex] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null") as ExternalCatalogue | null;
        if (cached && Array.isArray(cached.items)) {
          setItems(cached.items.filter(isExternalGame));
          setUpdatedAt(cached.generatedAt);
          setLoading(false);
        }
      } catch {
        // Storage may be unavailable or contain invalid data.
      }
      try {
        const response = await fetch(CATALOGUE_URL, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Catalogue request failed (HTTP ${response.status})`);
        }
        const catalogue = (await response.json()) as ExternalCatalogue;
        if (!Array.isArray(catalogue.items)) {
          throw new Error("Invalid catalogue format");
        }
        if (controller.signal.aborted) return;
        setItems(catalogue.items.filter(isExternalGame));
        setUpdatedAt(catalogue.generatedAt);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ ...catalogue, items: catalogue.items.filter(isExternalGame) }));
        } catch {
          // Cache failures must not prevent browsing.
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error ? cause.message : "Could not load catalogue"
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void load();
    return () => controller.abort();
  }, [refreshIndex]);

  useEffect(() => setVisibleCount(PAGE_SIZE), [query, platform, gameType, sort]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return items.filter((game) => {
      if (platform !== "All" && game.platform !== platform) return false;
      if (
        gameType !== "All" &&
        resolveType(game).toLocaleLowerCase() !== gameType.toLocaleLowerCase()
      ) {
        return false;
      }
      return (
        !q ||
        decodeText(game.title).toLocaleLowerCase().includes(q) ||
        decodeText(game.description || "").toLocaleLowerCase().includes(q)
      );
    }).sort((a, b) => sort === "added"
      ? ((Date.parse(b.first_seen || "") || 0) - (Date.parse(a.first_seen || "") || 0)) || cleanTitle(a.title).localeCompare(cleanTitle(b.title))
      : sort === "release"
      ? (Date.parse(b.release_date || "") || 0) - (Date.parse(a.release_date || "") || 0)
      : cleanTitle(a.title).localeCompare(cleanTitle(b.title)));
  }, [items, query, platform, gameType, sort]);

  if (selectedGame) return (
    <main className="external-games">
      <header className="external-games__heading">
        <div><h1>{cleanTitle(selectedGame.title)}</h1><p>{selectedGame.platform} · {resolveType(selectedGame)}</p></div>
        <button type="button" onClick={() => setSelectedGame(null)}>Back to catalogue</button>
      </header>
      <article className="external-games__card" style={{ maxWidth: 850, flexShrink: 0 }}>
        <GameCover key={selectedGame.url} game={selectedGame} />
        <h2>Game information</h2>
        <p style={{ maxHeight: "none", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{decodeText(selectedGame.description || "No description available.")}</p>
        <p>Date listed: {selectedGame.release_date || "Unknown"}</p>
        <p>First indexed: {selectedGame.first_seen || "Unknown"}</p>
        <p>Last seen: {selectedGame.last_seen || "Unknown"}</p>
        <p>Source: {selectedGame.platform}</p>
        <ScreenshotGallery key={selectedGame.url} game={selectedGame} />
        <p>Availability: Check the official listing for supported platforms and installation options.</p>
        <button type="button" style={{ background: "#6945b8", color: "#fff", border: "1px solid #9274db", borderRadius: 8, padding: "12px 20px", fontWeight: 600, cursor: "pointer", marginTop: 12 }} onClick={() => navigate("/browser", { state: { url: selectedGame.url } })}>Open official listing</button>
      </article>
    </main>
  );

  return (
    <main className="external-games">
      <header className="external-games__heading">
        <div>
          <h1>External Games</h1>
          <p>
            Browse adult-game listings from itch.io, F95zone and Nutaku.
            Listings link to the source website; they are not Hydra downloads.
          </p>
        </div>
        <button type="button" onClick={() => setRefreshIndex((n) => n + 1)}>
          Refresh
        </button>
      </header>

      <div className="external-games__filters">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search external games..."
          aria-label="Search external games"
        />
        <label>
          Platform
          <select
            value={platform}
            onChange={(event) =>
              setPlatform(event.target.value as Platform | "All")
            }
          >
            <option value="All">All sites</option>
            {PLATFORMS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select
            value={gameType}
            onChange={(event) =>
              setGameType(event.target.value as "All" | "PC" | "Browser" | "Unknown")
            }
          >
            <option value="All">All types</option>
            <option value="PC">PC</option>
            <option value="Browser">Browser</option>
            <option value="Unknown">Unknown type</option>
          </select>
        </label>
        <label>
          Sort by
          <select value={sort} onChange={(event) => setSort(event.target.value as "title" | "release" | "added")}>
            <option value="title">Title A–Z</option>
            <option value="release">Newest release date</option>
            <option value="added">Recently added</option>
          </select>
        </label>
        <button type="button" style={{ color: "inherit", background: "#1e1e22", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 8, padding: "8px 12px", minHeight: 38, cursor: "pointer" }} onClick={() => { setQuery(""); setPlatform("All"); setGameType("All"); setSort("title"); }}>Clear filters</button>
      </div>

      <div className="external-games__status" aria-live="polite">
        {loading
          ? "Loading catalogue..."
          : `${filteredItems.length} of ${items.length} games`}
        {updatedAt && !loading && (
          <span> · Updated {new Date(updatedAt).toLocaleDateString()}</span>
        )}
      </div>

      {error && (
        <div role="alert" className="external-games__error">
          {error}. {items.length > 0 ? "Showing saved catalogue." : "Check that the public GitHub catalogue is reachable."}
        </div>
      )}

      {!loading && !error && filteredItems.length === 0 && (
        <p>No games match these filters.</p>
      )}

      <div className="external-games__grid">
        {!loading &&
          filteredItems.slice(0, visibleCount).map((game) => (
            <article
              className="external-games__card"
              key={`${game.platform}:${game.url}`}
            >
              <div className="external-games__meta">
                <span>{game.platform}</span>
                <span>{resolveType(game)}</span>
              </div>
              <GameCover game={game} />
              <h2 title={game.title}>{cleanTitle(game.title)}</h2>
              {game.description && <p>{decodeText(game.description)}</p>}
              <button type="button" style={{ marginTop: "auto", padding: "12px 0 0", color: "#b9a2ff", background: "transparent", border: 0, textAlign: "left", cursor: "pointer" }} onClick={() => setSelectedGame(game)}>View details</button>
            </article>
          ))}
      </div>
      {!loading && visibleCount < filteredItems.length && (
        <button type="button" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)} style={{ alignSelf: "center", margin: "20px 0", padding: "10px 20px", flexShrink: 0 }}>
          Load more ({Math.min(visibleCount, filteredItems.length)} of {filteredItems.length})
        </button>
      )}
    </main>
  );
}
