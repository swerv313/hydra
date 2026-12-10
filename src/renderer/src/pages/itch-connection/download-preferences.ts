export type DownloadPlatform = "windows" | "android" | "macos" | "linux";
export const downloadLanguageOptions = [
  ["original","Original / unlabelled release"],["manual","Ask when language variants are available"],["english","English (labelled)"],["chinese","Chinese"],["spanish","Spanish"],["french","French"],["german","German"],["russian","Russian"],["portuguese","Portuguese"],["japanese","Japanese"],["korean","Korean"],["italian","Italian"],["polish","Polish"],["turkish","Turkish"]
] as const;
export type DownloadLanguage = typeof downloadLanguageOptions[number][0];
export function readDownloadLanguage(value: unknown): DownloadLanguage {return downloadLanguageOptions.find(([key])=>key===value)?.[0] ?? "original";}
export type DownloadPreferences = {platform:DownloadPlatform;background:boolean;preferLatest:boolean;language:DownloadLanguage;concurrency:number};
const key = "hydra-itch-download-preferences-v1";
const defaults: DownloadPreferences = {platform:"windows",background:true,preferLatest:true,language:"original",concurrency:3};
export function readDownloadPreferences(): DownloadPreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const platform = raw?.platform;
    return {platform:platform==="android"||platform==="macos"||platform==="linux"?platform:"windows",background:raw?.background!==false,preferLatest:raw?.preferLatest!==false,language:readDownloadLanguage(raw?.language),concurrency:Number.isInteger(raw?.concurrency)&&raw.concurrency>=1&&raw.concurrency<=5?raw.concurrency:3};
  } catch {return {...defaults};}
}
export function saveDownloadPreferences(value: DownloadPreferences): boolean {
  try {localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}
}
