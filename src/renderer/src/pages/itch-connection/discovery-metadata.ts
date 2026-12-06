// Only recognise known suffix metadata; preserve brackets in actual game titles.
const PLATFORM_NAMES = ["Windows", "macOS", "Linux", "Android", "iOS", "HTML5", "Web"] as const;
const GENRES = ["Action", "Adventure", "Card Game", "Educational", "Fighting", "Interactive Fiction", "Platformer", "Puzzle", "Racing", "Rhythm", "Role Playing", "Simulation", "Sports", "Strategy", "Survival", "Visual Novel", "Other"] as const;
export function splitFeedTitle(raw: string) {
  let title = raw.trim();
  let price = "";
  let discount = "";
  let genre = "";
  const platforms: string[] = [];
  while (true) {
    const match = title.match(/\s*\[([^\[\]]+)\]\s*$/);
    if (!match) break;
    const value = match[1].trim();
    const platform = PLATFORM_NAMES.find(p => p.toLowerCase() === value.toLowerCase());
    const knownGenre = GENRES.find(g => g.toLowerCase() === value.toLowerCase());
    if (platform) { if (!platforms.includes(platform)) platforms.unshift(platform); }
    else if (/^(?:Free|\$\d+(?:\.\d{1,2})?)$/i.test(value) && !price) price = /^free$/i.test(value) ? "Free" : value;
    else if (/^\d{1,3}% Off$/i.test(value) && !discount) discount = value;
    else if (knownGenre && !genre) genre = knownGenre;
    else break;
    title = title.slice(0, match.index).trim();
  }
  return { title: title || raw.trim(), price, discount, genre, platforms };
}
export function canonicalGameUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.endsWith(".itch.io") || url.search || url.hash) return "";
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch { return ""; }
}
