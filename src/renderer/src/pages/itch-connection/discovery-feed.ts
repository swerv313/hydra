import { genres, splitFeedTitle } from "./discovery-metadata.js";
export type Entry = ReturnType<typeof splitFeedTitle> & {
  url: string;
  description: string;
  cover?: string;
  creator: string;
  tags: string[];
  screenshots: string[];
};
export function safeUrl(raw: string, image = false) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return;
    if (
      image
        ? url.hostname !== "img.itch.zone"
        : !url.hostname.endsWith(".itch.io")
    )
      return;
    if (!image && (url.search || url.hash)) return;
    return url.href;
  } catch {
    return;
  }
}
export function parseFeed(xml: string, request: string): Entry[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid feed");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (
    doc.querySelector("parsererror") ||
    doc.documentElement.localName !== "rss"
  )
    throw new Error("Invalid RSS");
  const seen = new Set<string>();
  const entries: Entry[] = [];
  for (const item of Array.from(doc.querySelectorAll("channel > item")).slice(
    0,
    100
  )) {
    const title = (item.querySelector("title")?.textContent ?? "")
      .trim()
      .slice(0, 300);
    const url = safeUrl(
      (item.querySelector("link")?.textContent ?? "")
        .trim()
        .replace(/^http:\/\//, "https://")
    );
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    const raw =
      item.getElementsByTagNameNS("*", "encoded")[0]?.textContent ||
      item.querySelector("description")?.textContent ||
      "";
    // A template keeps external resources inert. Only plain text and validated image URLs leave it.
    const template = document.createElement("template");
    template.innerHTML = raw;
    const content = template.content;
    content
      .querySelectorAll("style, script, iframe")
      .forEach((node) => node.remove());
    content
      .querySelectorAll("p, div, br, li")
      .forEach((node) => node.after(" "));
    const description = (content.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 3000);
    const embedded = Array.from(content.querySelectorAll("img"), (img) =>
      img.getAttribute("src")
    );
    const media = Array.from(item.getElementsByTagNameNS("*", "content"))
      .filter(
        (node) =>
          node.getAttribute("medium") === "image" ||
          node.getAttribute("type")?.startsWith("image/")
      )
      .map((node) => node.getAttribute("url"));
    const thumbnail = item
      .getElementsByTagNameNS("*", "thumbnail")[0]
      ?.getAttribute("url");
    const images = [
      ...new Set(
        [thumbnail, ...embedded, ...media]
          .map((src) => safeUrl(src ?? "", true))
          .filter((src): src is string => !!src)
      ),
    ];
    const categories = Array.from(item.querySelectorAll("category"), (node) =>
      node.textContent?.trim().slice(0, 80)
    ).filter((tag): tag is string => !!tag);
    const metadata = splitFeedTitle(title);
    const parts = request.split("?")[0].split("/");
    if (!metadata.price && (parts.includes("price-free") || request === "free"))
      metadata.price = "Free";
    metadata.genre ||=
      genres.find(
        (genre) =>
          categories.some((tag) => tag.toLowerCase() === genre.toLowerCase()) ||
          parts.includes("genre-" + genre.toLowerCase().replace(/ /g, "-"))
      ) ?? "";
    // The official filtered browse response also identifies the selected tags.
    const scopedTags = parts.filter(part => /^tag-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part)).map(part => part.slice(4));
    const tags = [...new Set([...scopedTags, ...categories])]
      .filter((tag) => tag.toLowerCase() !== metadata.genre.toLowerCase())
      .slice(0, 20);
    entries.push({
      ...metadata,
      url,
      description,
      cover: images[0],
      screenshots: images.slice(1, 7),
      tags,
      creator: new URL(url).hostname.replace(/\.itch\.io$/, ""),
    });
  }
  return entries;
}
