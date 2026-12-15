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
const downloadLanguages = ["original","manual","english","chinese","spanish","french","german","russian","portuguese","japanese","korean","italian","polish","turkish"] as const;
export type DownloadLanguage = typeof downloadLanguages[number];
export function normalizeDownloadLanguage(value: unknown): DownloadLanguage {
  return downloadLanguages.find(language=>language===value) ?? "original";
}
export function directDownloadScript(expectedUrl: string, platform: DownloadPlatform = "windows", preferLatest = false, language: DownloadLanguage = "original", readOnly = false, exact?: {name:string;version:string;language:string}) {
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
    const language = ${JSON.stringify(language)};
    const eligible = [];
    // Explicit labels, not inferred language from the game title or country.
    const languageWords = {
      english:["english"],chinese:["chinese","mandarin","simplified chinese","traditional chinese","中文","汉化","漢化"],
      spanish:["spanish","español"],french:["french","français"],german:["german","deutsch"],
      russian:["russian","русский","русификатор"],portuguese:["portuguese","português","brazilian portuguese"],
      japanese:["japanese","日本語"],korean:["korean","한국어"],italian:["italian","italiano"],polish:["polish","polski"],turkish:["turkish","türkçe"]
    };
    function languageOf(name) {
      const normalized = name.toLowerCase().replace(/[_-]+/g," ").replace(/\\s+/g," ").trim();
      const translation = /(?:^|[^a-z])(?:translations?|translated|locali[sz]ations?|fan translations?|language packs?)(?:[^a-z]|$)/i.test(normalized) || /(?:^|[^a-z])(?:translati|translatio|locali[sz]atio)(?:\\.{3}|…)(?:$|\\s)/i.test(normalized);
      const stem = normalized.replace(/\\.(?:zip|rar|7z|apk|dmg|tar\\.gz|tar\\.xz|tgz|appimage)$/i,"").trim();
      const matches = [];
      for (const [lang,words] of Object.entries(languageWords)) {
        if (words.some(word=>{
          const index = stem.lastIndexOf(word);
          if(index<0)return false;
          const before = stem.slice(0,index);
          const after = stem.slice(index+word.length);
          const left = !before || /[\\s([:]/.test(before.slice(-1));
          const right = !after || /[\\s)\\]:]/.test(after[0]);
          // Standalone suffix or bracketed language, or a language with an explicit translation marker.
          return left && right && (translation || /^[\\s)\\]]*$/.test(after) || /[(\\[]\\s*$/.test(before));
        })) matches.push(lang);
      }
      return {translated:translation||matches.length>0, languages:matches};
    }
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
      const extensions = {windows:/\\.(zip|rar|7z)$/i,android:/\\.apk$/i,macos:/\\.(zip|dmg)$/i,linux:/\\.(zip|tar\\.gz|tar\\.xz|tgz|appimage)$/i};
      const supported = !/\\.[a-z0-9]{1,8}$/i.test(filename.trim()) || extensions[platform].test(filename.trim()) || /\\bv(?:ersion)?\\s*\\d+(?:\\.\\d+)+$/i.test(filename.trim());
      const label = [filename, name?.textContent || ""].filter(Boolean).join(" ");
      const info = languageOf(filename.trim());
      const displayInfo = languageOf(name?.textContent?.trim() || filename.trim());
      const patch = /(?:^|[^a-z])(?:translations? patches|translations? patch|language packs?|translations? only|locali[sz]ation patches|locali[sz]ation patch)(?:[^a-z]|$)/i.test(label.replace(/[_-]+/g," "));
      if (patch) continue;
      // itch.io often displays "Version 0.46.0" separately from the upload name.
      // Only use a unique, explicitly labelled version in a visible descendant.
      const versions = new Set();
      for (const part of [...row.querySelectorAll("*")].slice(0,200)) {
        if (!visible(part) || part.contains(button) || part.contains(name)) continue;
        const match = /^version\\s+(\\d{1,6}(?:\\.\\d{1,6}){0,3})$/i.exec(part.textContent.trim());
        if (match) versions.add(match[1]);
      }
      eligible.push({button, supported, name: filename.trim(), translated:info.translated||displayInfo.translated, languages:[...new Set([...info.languages,...displayInfo.languages])], version:versions.size===1?[...versions][0]:null});
    }
    if (${JSON.stringify(readOnly)}) {
      const rows = eligible.filter(row=>row.supported).slice(0,100).map(({name,translated,languages,version})=>({name,translated,languages,version}));
      const base = new URL(location.href);
      const path = base.pathname.replace(/\\/$/,"")+"/devlog/";
      let notes;
      for (const link of document.querySelectorAll(".devlog_list a[href],.game_devlog a[href],.devlog_entry a[href]")) {
        if (!visible(link)) continue;
        try {
          const url = new URL(link.getAttribute("href"),base);
          if (url.origin!==base.origin||url.search||url.hash||!url.pathname.startsWith(path)||!/^\\d+(?:\\/[a-z0-9-]+)?\\/?$/i.test(url.pathname.slice(path.length))) continue;
          const title=link.textContent.trim().slice(0,160);
          if(title){notes={title,url:url.href};break;}
        } catch {}
      }
      return {rows,notes};
    }
    if (${JSON.stringify(exact??null)} !== null) {
      const target = ${JSON.stringify(exact??null)};
      const matching = eligible.filter(row=>row.supported&&row.name===target.name&&
        (target.language==="original"?!row.translated:row.languages.length===1&&row.languages[0]===target.language)&&
        (!row.version||row.version===target.version));
      if(matching.length!==1)return "choose";
      matching[0].button.click();
      return "clicked";
    }
    if (!eligible.length) return "unavailable";
    let candidates = eligible;
    if (language === "original") {
      candidates = eligible.filter(row=>!row.translated);
      if (!candidates.length) return "language";
    } else if (language !== "manual") {
      candidates = eligible.filter(row=>row.languages.length===1 && row.languages[0]===language);
      if (!candidates.length) return "language";
    } else if (eligible.length>1 && eligible.some(row=>row.translated)) return "choose";
    let chosen = candidates[0];
    if (candidates.length > 1) {
      if (!preferLatest || candidates.some(row=>!row.supported)) return "choose";
      // Only compare explicit version labels in the same filename family.
      const versioned = candidates.map(row=>{
        const match = /^(.*?)(?:^|[ _-])v(?:ersion)?\\s*(\\d{1,6}(?:\\.\\d{1,6}){0,3})(?!\\d|\\.\\d)([^\\d]*)$/i.exec(row.name);
        if (/(?:^|[^a-z])(?:alpha|beta|rc|preview|test|experimental|legacy)(?:[^a-z]|$)/i.test(row.name)) return null;
        if (!match && !row.version) return null;
        const version = row.version || match[2];
        // If the two sources disagree, do not infer which upload is newer.
        if (match && row.version && compare({parts:match[2].split(".").map(Number)},{parts:row.version.split(".").map(Number)})!==0) return null;
        const family = match ? match[1]+" "+match[3] : row.name;
        return {row,family:family.toLowerCase().replace(/[^a-z0-9]+/g," ").trim(),parts:version.split(".").map(Number)};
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

export const readReleaseScript = (expectedUrl:string) => directDownloadScript(expectedUrl,"windows",false,"manual",true);

/** The browser's response filename is authoritative, not the creator's display label. */
export function automaticZipRejection(filename: string, bytes: number): string | undefined {
  if (!/\.(zip|rar|7z)$/i.test(filename)) return "The offered file is not a supported archive (ZIP, RAR or 7z). Use manual download to save it.";
  if (Number.isFinite(bytes) && bytes > MAX_ZIP_ARCHIVE_BYTES) return "This archive exceeds the current " + MAX_ZIP_ARCHIVE_GIB + " GiB installation limit. Use manual download to save it without automatic installation.";
  return undefined;
}

export function preferredFileRejection(platform: DownloadPlatform, filename: string, bytes: number): string | undefined {
  if (platform === "windows") return automaticZipRejection(filename,bytes);
  const extensions = {android:/\.apk$/i,macos:/\.(zip|dmg)$/i,linux:/\.(zip|tar\.gz|tar\.xz|tgz|appimage)$/i};
  if (!extensions[platform].test(filename)) return "The offered file does not match your download platform or supported file format. Choose a file manually.";
  if (Number.isFinite(bytes) && bytes > MAX_ZIP_ARCHIVE_BYTES) return "The offered file exceeds the automatic download size limit.";
  return undefined;
}
