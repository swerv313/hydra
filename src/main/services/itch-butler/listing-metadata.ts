import type { ItchListingMetadata } from "../../../types/level.types";

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,limit) : "";
}
export function listingUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
        !/^[a-z0-9-]+\.itch\.io$/i.test(url.hostname) || !/^\/[a-z0-9][a-z0-9-]*\/?$/i.test(url.pathname)) return;
    return url.origin + url.pathname.replace(/\/$/,"");
  } catch { return; }
}
function imageUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "img.itch.zone" && !url.username && !url.password && !url.port) return url.href;
  } catch { /* Invalid artwork is optional. */ }
  return undefined;
}
function list(value: unknown, limit: number) {
  return Array.isArray(value) ? [...new Set(value.slice(0,limit).map(item=>text(item,80)).filter(Boolean))] : [];
}

export function parseListingMetadata(value: unknown): ItchListingMetadata | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const item = value as Record<string,unknown>;
  const url = listingUrl(item.url);
  const title = text(item.title,200);
  if (!url || !title) return;
  const cover = imageUrl(item.cover);
  const screenshots = Array.isArray(item.screenshots) ? [...new Set(item.screenshots.slice(0,6).map(imageUrl).filter((image): image is string=>!!image && image!==cover))] : [];
  return {url,title,creator:new URL(url).hostname.replace(/\.itch\.io$/,""),description:text(item.description,3000),genre:text(item.genre,80),tags:list(item.tags,20),platforms:list(item.platforms,8),cover,screenshots};
}

export function matchListingMetadata(value: unknown, page: string) {
  const metadata = parseListingMetadata(value);
  if (!metadata) return;
  try {
    const listing = new URL(metadata.url);
    const current = new URL(page);
    if (current.origin !== listing.origin || current.username || current.password) return;
    if (current.pathname === listing.pathname || current.pathname === listing.pathname+"/" || current.pathname === listing.pathname+"/download" || current.pathname.startsWith(listing.pathname+"/download/")) return metadata;
  } catch { /* Do not associate a listing with an unrelated download. */ }
  return undefined;
}

export function listingArtwork(metadata: ItchListingMetadata) {
  return {icon:metadata.cover || "",hero:metadata.screenshots[0] || metadata.cover || ""};
}

/** Only fill in screenshot references from the same explicitly opened listing. */
export function mergeListingScreenshots(metadata: ItchListingMetadata, page: string, candidates: unknown): ItchListingMetadata {
  if (listingUrl(page) !== metadata.url || !Array.isArray(candidates)) return metadata;
  const screenshots = [...new Set(candidates.slice(0,24).map(imageUrl).filter((image): image is string=>Boolean(image && image!==metadata.cover)))].slice(0,6);
  if (!screenshots.length) return metadata;
  return {...metadata,screenshots};
}
