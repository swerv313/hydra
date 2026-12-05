import { useEffect, useMemo, useState } from "react";
import "./external-games.scss";

type Platform = "itch.io" | "F95zone" | "Nutaku";
type GameType = "PC" | "Browser" | "Unknown" | string;

interface ExternalGame {
  platform: Platform;
  title: string;
  url: string;
  release_date?: string;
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
    return url.protocol === "https:";
  } catch {
    return false;
  }
};

export default function ExternalGames() {
  const [items, setItems] = useState<ExternalGame[]>([]);
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "All">("All");
  const [gameType, setGameType] = useState<"All" | "PC" | "Browser">("All");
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

  const filteredItems = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return items.filter((game) => {
      if (platform !== "All" && game.platform !== platform) return false;
      if (
        gameType !== "All" &&
        game.game_type?.toLocaleLowerCase() !== gameType.toLocaleLowerCase()
      ) {
        return false;
      }
      return (
        !q ||
        game.title.toLocaleLowerCase().includes(q) ||
        game.description?.toLocaleLowerCase().includes(q)
      );
    });
  }, [items, query, platform, gameType]);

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
              setGameType(event.target.value as "All" | "PC" | "Browser")
            }
          >
            <option value="All">All types</option>
            <option value="PC">PC</option>
            <option value="Browser">Browser</option>
          </select>
        </label>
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
          {error}. Check that the public GitHub catalogue is reachable.
        </div>
      )}

      {!loading && !error && filteredItems.length === 0 && (
        <p>No games match these filters.</p>
      )}

      <div className="external-games__grid">
        {!loading &&
          filteredItems.map((game) => (
            <article
              className="external-games__card"
              key={`${game.platform}:${game.url}`}
            >
              <div className="external-games__meta">
                <span>{game.platform}</span>
                <span>{game.game_type || "Unknown type"}</span>
              </div>
              <h2>{game.title}</h2>
              {game.description && <p>{game.description}</p>}
              <a
                href={game.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open official listing
              </a>
            </article>
          ))}
      </div>
    </main>
  );
}
