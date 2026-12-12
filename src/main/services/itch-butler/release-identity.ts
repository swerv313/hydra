import type { ItchInstalledRelease, ItchGameUpdate } from "../../../types/level.types.ts";

type Candidate = {name:string;version?:unknown;translated:boolean;languages:string[]};
const versionPattern = /^\d{1,6}(?:\.\d{1,6}){0,3}$/;
const languages = new Set(["original","english","chinese","spanish","french","german","russian","portuguese","japanese","korean","italian","polish","turkish"]);
const unstable = /(?:^|[^a-z])(?:alpha|beta|rc\d*|preview|test|experimental|legacy|demo|trial|patch|soundtrack|source|bonus)(?:[^a-z]|$)/i;
const variant = /(?:^|[\s_([\-])(?:translations?|translated|locali[sz]ations?|language packs?|english|chinese|spanish|french|german|russian|portuguese|japanese|korean|italian|polish|turkish)(?:$|[\s_)\].\-])/i;
const cleanName = (name: unknown) => typeof name==="string" && name.length<=240 && !/[\\/:\x00-\x1f\x7f]/.test(name) && /\.(zip|rar|7z)$/i.test(name.trim()) ? name.trim() : undefined;
export function compareVersions(a:string,b:string){
  const left=a.split(".").map(Number),right=b.split(".").map(Number);
  for(let i=0;i<4;i++){const diff=(left[i]??0)-(right[i]??0);if(diff)return Math.sign(diff);}
  return 0;
}
function identity(raw:unknown,explicit?:unknown){
  const archiveName=cleanName(raw);
  if(!archiveName||unstable.test(archiveName))return;
  const stem=archiveName.replace(/\.(zip|rar|7z)$/i,"");
  // One unambiguous numeric version, delimited from the product name. No guessing dates or build IDs.
  const matches=[...stem.matchAll(/(?:^|[ _-])(?:v(?:ersion)?\s*(\d{1,6}(?:\.\d{1,6}){0,3})|(\d{1,6}(?:\.\d{1,6}){1,3}))(?=$|[ _-])/gi)];
  if(matches.length>1)return;
  const label=typeof explicit==="string"&&versionPattern.test(explicit)?explicit:undefined;
  const match=matches[0];
  const embedded=match?.[1]??match?.[2];
  if(label&&embedded&&compareVersions(label,embedded)!==0)return;
  const version=label??embedded;
  if(!version)return;
  const family=(match?stem.slice(0,match.index)+ " "+stem.slice((match.index??0)+match[0].length):stem).toLowerCase().replace(/[ _-]+/g," ").trim();
  if(!family||family.length>200)return;
  return {archiveName,version,family};
}
function candidates(raw:unknown):Candidate[]{
  if(!Array.isArray(raw))return [];
  return raw.slice(0,100).flatMap(row=>{
    if(!row||typeof row!=="object"||!cleanName(row.name)||typeof row.translated!=="boolean"||!Array.isArray(row.languages))return [];
    return [{name:row.name,version:row.version,translated:row.translated,languages:row.languages.filter((x:unknown)=>typeof x==="string"&&languages.has(x)&&x!=="original")}];
  });
}
function candidateLanguage(row:Candidate){
  if(!row.translated)return variant.test(row.name)?undefined:"original";
  return row.languages.length===1?row.languages[0]:undefined;
}
export function captureRelease(filename:unknown,rows?:unknown):ItchInstalledRelease|undefined{
  const name=cleanName(filename);
  if(!name)return;
  const exact=candidates(rows).filter(row=>row.name.toLowerCase()===name.toLowerCase());
  if(exact.length>1)return;
  const row=exact[0];
  const language=row?candidateLanguage(row):variant.test(name)||/[^\x00-\x7f]/.test(name)?undefined:"original";
  const release=identity(name,row?.version);
  if(!release||!language)return;
  return {...release,language,source:"archive"};
}
export function confirmRelease(filename:unknown,version:unknown,language:unknown):ItchInstalledRelease|undefined{
  if(typeof version!=="string"||!versionPattern.test(version)||typeof language!=="string"||!languages.has(language))return;
  const release=identity(filename,version);
  return release?{...release,language,source:"confirmed"}:undefined;
}
export function evaluateRelease(installed:ItchInstalledRelease|undefined,raw:unknown,now=Date.now()):ItchGameUpdate{
  const unknown=(message:string):ItchGameUpdate=>({status:"unknown",checkedAt:now,message});
  if(!installed){
    const publicRows=candidates(raw).filter(row=>candidateLanguage(row)==="original").flatMap(row=>{const release=identity(row.name,row.version);return release?[release]:[];});
    const families=new Set(publicRows.map(row=>row.family));
    publicRows.sort((a,b)=>compareVersions(b.version,a.version));
    const latest=publicRows[0];
    const unique=latest&&families.size===1&&publicRows.filter(row=>compareVersions(row.version,latest.version)===0).length===1;
    return {...unknown("Hydra could not verify the installed version from local evidence. You can optionally select the original archive."),...(unique?{latestVersion:latest.version}:{})};
  }
  const validated=confirmRelease(installed.archiveName,installed.version,installed.language);
  if(!validated||validated.family!==installed.family)return unknown("Installed release identity could not be verified.");
  const matching=candidates(raw).filter(row=>candidateLanguage(row)===installed.language)
    .flatMap(row=>{const release=identity(row.name,row.version);return release&&release.family===installed.family?[release]:[];});
  if(!matching.length)return unknown("No clearly matching Windows release found on the public listing.");
  matching.sort((a,b)=>compareVersions(b.version,a.version));
  const newest=matching[0];
  if(matching.filter(row=>compareVersions(row.version,newest.version)===0).length>1)return unknown("Multiple files share the latest version. Choose manually on the official page.");
  const comparison=compareVersions(newest.version,installed.version);
  if(comparison<0)return unknown("The public listing only shows an older matching version.");
  return {status:comparison>0?"available":"current",latestVersion:newest.version,checkedAt:now,message:comparison>0?"A newer matching Windows release is available.":"Installed version matches the latest identifiable public release."};
}
export function safeReleaseNotes(listing:string,value:unknown){
  if(!value||typeof value!=="object")return;
  const row=value as {url?:unknown;title?:unknown};
  if(typeof row.url!=="string"||typeof row.title!=="string"||row.url.length>2048)return;
  try{
    const base=new URL(listing),url=new URL(row.url);
    if(url.origin!==base.origin||url.username||url.password||url.search||url.hash||!url.pathname.startsWith(base.pathname+"/devlog/")||!/^\d+(?:\/[a-z0-9-]+)?\/?$/i.test(url.pathname.slice((base.pathname+"/devlog/").length)))return;
    const title=row.title.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,160);
    return title?{title,url:url.href}:undefined;
  }catch{return;}
}

// Hydra's old installer retained at most 20 characters of the original archive stem.
export const archiveSlug=(filename:string)=>filename.replace(/\.(zip|rar|7z)$/i,"").replace(/[^a-z0-9-]+/gi,"-").slice(0,20).toLowerCase();
export const legacyRootSlug=(root:string)=>/^itch-(.+)-[a-z0-9]{6}$/i.exec(root)?.[1].toLowerCase();
const stripDownload=(name:string)=>name.replace(/^download-/i,"");
const versionKey=(version:string)=>version.split(".").map(Number).concat([0,0,0,0]).slice(0,4).join(".");
export function localVersionFromText(text:string,renpy:boolean){
  if(renpy){
    const matches=[...text.matchAll(/^\s*(?:define\s+)?config\.version\s*=\s*["'](\d{1,6}(?:\.\d{1,6}){0,3})["']\s*(?:#.*)?$/gm)];
    const values=[...new Set(matches.map(match=>match[1]))];
    return values.length===1?values[0]:undefined;
  }
  const match=/^\s*(?:version\s*[:=]?\s*)?v?(\d{1,6}(?:\.\d{1,6}){0,3})\s*$/i.exec(text);
  return match?.[1];
}
/** No online version is ever used as evidence of the locally installed version. */
export function recoverLegacyRelease(rootName:string,archiveNames:string[],localNames:string[],versions:string[],rows:unknown):ItchInstalledRelease|undefined{
  const slug=legacyRootSlug(rootName);
  if(!slug)return;
  const matchingLocalNames=localNames.map(name=>name.replace(/\.(exe|zip|rar|7z)$/i,"")+".zip").filter(name=>archiveSlug(name)===slug||archiveSlug("download-"+name)===slug);
  const nestedVersions=matchingLocalNames.flatMap(name=>{const release=captureRelease(name);return release?[release.version]:[];});
  const localVersions=[...new Map([...versions,...nestedVersions].filter(v=>versionPattern.test(v)).map(v=>[versionKey(v),v])).values()];
  if(localVersions.length>1)return;
  const explicit=localVersions[0];
  const options:ItchInstalledRelease[]=[];
  const add=(name:string,version?:string)=>{
    const release=captureRelease(stripDownload(name));
    if(release&&(!version||compareVersions(release.version,version)===0))options.push(release);
  };
  for(const raw of archiveNames){
    if(archiveSlug(raw)!==slug)continue;
    // A truncated name is not a unique archive identity unless a local version corroborates it.
    if(slug.length===20&&!explicit)continue;
    add(raw,explicit);
  }
  // Nested extracted folders sometimes retain the full release name even if the outer folder was truncated.
  for(const archive of matchingLocalNames)add(archive,explicit);
  if(options.length){
    const keys=new Set(options.map(r=>r.family+"|"+versionKey(r.version)+"|"+r.language));
    if(keys.size!==1)return;
    const release=options[0];
    return {...release,source:"recovered"};
  }
  if(!explicit)return;
  // A verified local version plus a uniquely identifiable public filename family can
  // recover games whose archive name was truncated. Require a matching old slug,
  // including the recorded version, and refuse competing release families.
  const compatible=candidates(rows).flatMap(row=>{
    const current=identity(row.name,row.version);
    const language=candidateLanguage(row);
    if(!current||!language)return [];
    const stem=current.archiveName.replace(/\.(zip|rar|7z)$/i,"");
    const oldName=stem.replace(/(?:^|[ _-])(?:v(?:ersion)?\s*)?\d{1,6}(?:\.\d{1,6}){0,3}(?=$|[ _-])/i,m=>m.replace(/\d+(?:\.\d+)*/,explicit))+".zip";
    if(archiveSlug(oldName)!==slug&&archiveSlug("download-"+oldName)!==slug)return [];
    if(variant.test(oldName)&&language==="original")return [];
    const old=confirmRelease(oldName,explicit,language);
    return old?[old]:[];
  });
  const keys=new Set(compatible.map(r=>r.family+"|"+r.language));
  if(keys.size!==1)return;
  return {...compatible[0],source:"recovered"};
}

/** Re-evaluate on the actual download page, not a stale cached update badge. */
export function chooseMatchingUpdate(installed:ItchInstalledRelease,raw:unknown):ItchInstalledRelease|undefined{
  const result=evaluateRelease(installed,raw);
  if(result.status!=="available"||!result.latestVersion)return;
  const matches=candidates(raw).flatMap(row=>{
    const release=identity(row.name,row.version);
    const language=candidateLanguage(row);
    return release&&language===installed.language&&release.family===installed.family&&compareVersions(release.version,result.latestVersion!)===0?[{...release,language,source:"archive" as const}]:[];
  });
  return matches.length===1?matches[0]:undefined;
}
