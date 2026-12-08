import { MAX_ZIP_ARCHIVE_BYTES, MAX_ZIP_ARCHIVE_GIB } from "./zip-limits.js";

/**
 * Fixed isolated-world scripts for a user-opened official game listing.
 * They read public screenshot links and, on explicit Install intent, activate
 * an already-visible ordinary file download. No payment, claim or hidden APIs.
 */
export const screenshotScript = `(() => {
  if (!/^games\\/\\d+$/.test(document.querySelector('meta[name="itch:path"]')?.getAttribute("content") || "")) return [];
  const urls = [];
  for (const img of document.querySelectorAll(".screenshot_list img, .game_screenshots img")) {
    if (urls.length >= 24) break;
    const style = getComputedStyle(img);
    if (!img.getClientRects().length || style.visibility !== "visible" || style.display === "none") continue;
    const anchor = img.closest("a[href]");
    const raw = anchor?.getAttribute("href");
    const src = img.getAttribute("data-src") || img.currentSrc || img.getAttribute("src");
    for (const value of [raw,src]) {
      if (!value || urls.length >= 24) continue;
      try {
        const url = new URL(value,location.href);
        if (url.protocol === "https:" && url.hostname === "img.itch.zone" && !url.username && !url.password && !url.port) {
          urls.push(url.href);
          break;
        }
      } catch {}
    }
  }
  return urls;
})()`;

export type DownloadPlatform = "windows" | "android" | "macos" | "linux";
export function validDownloadPlatform(value: unknown): value is DownloadPlatform {
  return value === "windows" || value === "android" || value === "macos" || value === "linux";
}
export function directDownloadScript(expectedUrl: string, platform: DownloadPlatform = "windows", preferLatest = false) {
  return `(() => {
    if (location.href.replace(/\\/$/,"") !== ${JSON.stringify(expectedUrl)}) return "unavailable";
    if (!/^games\\/\\d+$/.test(document.querySelector('meta[name="itch:path"]')?.getAttribute("content") || "")) return "unavailable";
    function visible(element) {
      if (!element || !element.getClientRects().length || element.closest("[hidden],[inert],[aria-hidden=true]")) return false;
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility === "visible" && style.pointerEvents !== "none";
    }
    // Never act through an open dialog, checkout, sign-in or donation flow.
    if ([...document.querySelectorAll("[role=dialog],dialog[open],.modal,.lightbox")].some(visible)) return "unavailable";
    const platform = ${JSON.stringify(platform)};
    const preferLatest = ${JSON.stringify(preferLatest)};
    const eligible = [];
    for (const row of document.querySelectorAll(".upload_list_widget .upload")) {
      if (!visible(row)) continue;
      const buttons = [...row.querySelectorAll("a.download_btn,button.download_btn")].filter(button => visible(button) && !button.closest("form") && !button.hasAttribute("disabled") && button.getAttribute("aria-disabled") !== "true" && /^download$/i.test(button.textContent.trim()));
      if (buttons.length !== 1 || row.querySelector(".price,.upload_price,.locked,.preorder") || /\\b(?:purchase|buy|claim|locked|pre.order|demo|trial|soundtrack|source code)\\b/i.test(row.textContent)) continue;
      const name = row.querySelector(".upload_name .name");
      const filename = name?.getAttribute("title") || name?.textContent || "";
      // The creator may set a display name instead of showing the actual filename.
      if (!filename.trim() || /\\b(?:demo|trial|soundtrack|source|bonus)\\b/i.test(filename)) continue;
      const markers = {
        windows: ".download_platforms [title='Download for Windows'],.download_platforms .icon-windows8,.download_platforms .icon-windows",
        android: ".download_platforms [title='Download for Android'],.download_platforms .icon-android",
        macos: ".download_platforms [title='Download for macOS'],.download_platforms [title='Download for OS X'],.download_platforms .icon-apple",
        linux: ".download_platforms [title='Download for Linux'],.download_platforms .icon-linux"
      };
      if (!row.querySelector(markers[platform])) continue;
      // Do not click an external URL or a nonstandard control.
      const button = buttons[0];
      if (button.tagName === "A" && !/^javascript:void\\(0\\);?$/i.test(button.getAttribute("href") || "") && button.getAttribute("href") !== "#") continue;
      if (button.tagName === "BUTTON" && button.getAttribute("type") !== "button") continue;
      const extensions = {windows:/\\.zip$/i,android:/\\.apk$/i,macos:/\\.(zip|dmg)$/i,linux:/\\.(zip|tar\\.gz|tar\\.xz|tgz|appimage)$/i};
      const supported = !/\\.[a-z0-9]{1,8}$/i.test(filename.trim()) || extensions[platform].test(filename.trim()) || /\\bv(?:ersion)?\\s*\\d+(?:\\.\\d+)+$/i.test(filename.trim());
      eligible.push({button, supported, name: filename.trim()});
    }
    if (!eligible.length) return "unavailable";
    let chosen = eligible[0];
    if (eligible.length > 1) {
      if (!preferLatest || eligible.some(row=>!row.supported)) return "choose";
      // Only compare explicit version labels in the same filename family.
      const versioned = eligible.map(row=>{
        const match = /^(.*?)(?:^|[ _-])v(?:ersion)?\\s*(\\d{1,6}(?:\\.\\d{1,6}){0,3})(?!\\d|\\.\\d)([^\\d]*)$/i.exec(row.name);
        if (!match || /(?:^|[^a-z])(?:alpha|beta|rc|preview|test|experimental|legacy)(?:[^a-z]|$)/i.test(row.name)) return null;
        return {row,family:(match[1]+" "+match[3]).toLowerCase().replace(/[^a-z0-9]+/g," ").trim(),parts:match[2].split(".").map(Number)};
      });
      if (versioned.some(item=>!item) || versioned.some(item=>item.family!==versioned[0].family)) return "choose";
      function compare(a,b) {
        for(let i=0;i<4;i++){const diff=(b.parts[i]||0)-(a.parts[i]||0);if(diff)return diff;}
        return 0;
      }
      versioned.sort(compare);
      if (compare(versioned[0],versioned[1])===0) return "choose";
      chosen = versioned[0].row;
    }
    if (!chosen.supported) return "unsupported";
    chosen.button.click();
    return "clicked";
  })()`;
}

/** The browser's response filename is authoritative, not the creator's display label. */
export function automaticZipRejection(filename: string, bytes: number): string | undefined {
  if (!/\.zip$/i.test(filename)) return "The offered file is not a ZIP. Use manual download if you want to save it.";
  if (Number.isFinite(bytes) && bytes > MAX_ZIP_ARCHIVE_BYTES) return "This ZIP exceeds the current " + MAX_ZIP_ARCHIVE_GIB + " GiB installation limit. Use manual download to save it without automatic installation.";
  return undefined;
}

export function preferredFileRejection(platform: DownloadPlatform, filename: string, bytes: number): string | undefined {
  if (platform === "windows") return automaticZipRejection(filename,bytes);
  const extensions = {android:/\.apk$/i,macos:/\.(zip|dmg)$/i,linux:/\.(zip|tar\.gz|tar\.xz|tgz|appimage)$/i};
  if (!extensions[platform].test(filename)) return "The offered file does not match your download platform or supported file format. Choose a file manually.";
  if (Number.isFinite(bytes) && bytes > MAX_ZIP_ARCHIVE_BYTES) return "The offered file exceeds the automatic download size limit.";
  return undefined;
}
