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

export function directDownloadScript(expectedUrl: string) {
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
    const eligible = [];
    for (const row of document.querySelectorAll(".upload_list_widget .upload")) {
      if (!visible(row)) continue;
      const buttons = [...row.querySelectorAll("a.download_btn,button.download_btn")].filter(button => visible(button) && !button.closest("form") && !button.hasAttribute("disabled") && button.getAttribute("aria-disabled") !== "true" && /^download$/i.test(button.textContent.trim()));
      if (buttons.length !== 1 || row.querySelector(".price,.upload_price,.locked,.preorder") || /\\b(?:purchase|buy|claim|locked|pre.order|demo|trial|soundtrack|source code)\\b/i.test(row.textContent)) continue;
      const name = row.querySelector(".upload_name .name");
      const filename = name?.getAttribute("title") || name?.textContent || "";
      // The creator may set a display name instead of showing the actual filename.
      if (!filename.trim() || /\\b(?:demo|trial|soundtrack|source|bonus)\\b/i.test(filename)) continue;
      if (!row.querySelector(".download_platforms [title='Download for Windows'],.download_platforms .icon-windows8,.download_platforms .icon-windows")) continue;
      // Do not click an external URL or a nonstandard control.
      const button = buttons[0];
      if (button.tagName === "A" && !/^javascript:void\\(0\\);?$/i.test(button.getAttribute("href") || "") && button.getAttribute("href") !== "#") continue;
      if (button.tagName === "BUTTON" && button.getAttribute("type") !== "button") continue;
      eligible.push({button, supported: !/\\.[a-z0-9]{1,8}$/i.test(filename.trim()) || /\\.zip$/i.test(filename.trim())});
    }
    if (eligible.length !== 1) return eligible.length > 1 ? "choose" : "unavailable";
    if (!eligible[0].supported) return "unsupported";
    eligible[0].button.click();
    return "clicked";
  })()`;
}

/** The browser's response filename is authoritative, not the creator's display label. */
export function automaticZipRejection(filename: string, bytes: number): string | undefined {
  if (!/\.zip$/i.test(filename)) return "The offered file is not a ZIP. Use manual download if you want to save it.";
  if (Number.isFinite(bytes) && bytes > MAX_ZIP_ARCHIVE_BYTES) return "This ZIP exceeds the current " + MAX_ZIP_ARCHIVE_GIB + " GiB installation limit. Use manual download to save it without automatic installation.";
  return undefined;
}
