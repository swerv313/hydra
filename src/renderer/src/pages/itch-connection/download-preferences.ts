export type DownloadPlatform = "windows" | "android" | "macos" | "linux";
export type DownloadPreferences = {platform:DownloadPlatform;background:boolean;preferLatest:boolean};
const key = "hydra-itch-download-preferences-v1";
const defaults: DownloadPreferences = {platform:"windows",background:true,preferLatest:true};
export function readDownloadPreferences(): DownloadPreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const platform = raw?.platform;
    return {platform:platform==="android"||platform==="macos"||platform==="linux"?platform:"windows",background:raw?.background!==false,preferLatest:raw?.preferLatest!==false};
  } catch {return {...defaults};}
}
export function saveDownloadPreferences(value: DownloadPreferences): boolean {
  try {localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}
}
