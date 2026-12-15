export type Tag = { slug: string; label: string };
export const CUSTOM_TAG_KEY = "hydra-itch-custom-tags-v1";
export const MAX_CUSTOM_TAGS = 10000;
export const MAX_TAG_FILE_BYTES = 2 * 1024 * 1024;
export const slugify = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const validTag = (slug: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 80;
export function normalizeTag(value: unknown): Tag | undefined {
  if (!value || typeof value !== "object") return;
  const { slug, label } = value as Record<string, unknown>;
  if (typeof slug !== "string" || !validTag(slug) || typeof label !== "string") return;
  if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label)) return;
  const clean = label.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 100) return;
  return { slug, label: clean };
}
export function mergeTags(...sources: Tag[][]): Tag[] {
  const unique = new Map<string, Tag>();
  for (const source of sources) for (const value of source) {
    const tag = normalizeTag(value);
    if (tag && !unique.has(tag.slug) && unique.size < MAX_CUSTOM_TAGS) unique.set(tag.slug, tag);
  }
  return Array.from(unique.values()).sort((a,b) => a.label.localeCompare(b.label) || a.slug.localeCompare(b.slug));
}
export function parseTagFile(text: string): Tag[] {
  if (text.length > MAX_TAG_FILE_BYTES || new TextEncoder().encode(text).length > MAX_TAG_FILE_BYTES) throw new Error("Tag file is too large.");
  const raw: unknown = JSON.parse(text);
  if (!raw || typeof raw !== "object") throw new Error("Invalid tag file.");
  const data = raw as Record<string, unknown>;
  if (data.format !== "hydra-itch-tags" || data.version !== 1 || !Array.isArray(data.tags) || data.tags.length > MAX_CUSTOM_TAGS) throw new Error("Invalid tag file format.");
  const tags = data.tags.map(normalizeTag);
  if (tags.some(tag => !tag)) throw new Error("Tag file contains invalid tags.");
  return mergeTags(tags as Tag[]);
}
export function serializeTags(tags: Tag[]): string {
  return JSON.stringify({ format:"hydra-itch-tags", version:1, tags:mergeTags(tags) }, null, 2) + "\n";
}
export function readCustomTags(): Tag[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TAG_KEY);
    return raw ? parseTagFile(raw) : [];
  } catch { return []; }
}
export function saveCustomTags(tags: Tag[]): boolean {
  try {
    const serialized = serializeTags(tags);
    if (new TextEncoder().encode(serialized).length > MAX_TAG_FILE_BYTES) return false;
    localStorage.setItem(CUSTOM_TAG_KEY, serialized);
    return true;
  } catch { return false; }
}
