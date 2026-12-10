import { BrowserWindow, session } from "electron";
import { gamesSublevel, levelKeys } from "@main/level";
import { updateGameRecord } from "../game-record-updater";
import { listingUrl } from "./listing-metadata";
import { readReleaseScript } from "./listing-page-actions";
import { confirmRelease, evaluateRelease, safeReleaseNotes } from "./release-identity";
import { FIXTURE_URL, openFixtureSession } from "./update-fixture";
import { recoverInstalledRelease } from "./recover-installed-release";
import type { Game, ItchGameUpdate } from "@types";

const DAY=24*60*60*1000;
const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
let active:Promise<{ok:boolean;message:string}>|undefined;
let timer:ReturnType<typeof setInterval>|undefined;
let firstTimer:ReturnType<typeof setTimeout>|undefined;
let stopped=false;
let notify=()=>{};
let canScan=()=>true;
let probeWindow:BrowserWindow|undefined;
let lastManual=0;
const eligible=(game:Game)=>game.shop==="custom"&&!game.isDeleted&&!!game.executablePath&&!!listingUrl(game.itchListing?.url);
const deadline=async<T>(promise:Promise<T>,ms:number):Promise<T>=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error("Timed out")),ms);})]);}
  finally{clearTimeout(timer);}
};

async function readPublicRelease(url:string,game:Game){
  // A separate in-memory session never reads the user's authenticated browser cookies.
  const fixture=url===FIXTURE_URL?await openFixtureSession(game):undefined;
  if(url===FIXTURE_URL&&!fixture)throw Error("Local fixture unavailable");
  const ses=fixture?.ses??session.fromPartition("hydra-itch-public-update-check");
  ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  const rejectDownload=(event:Electron.Event)=>event.preventDefault();
  ses.on("will-download",rejectDownload);
  let win:BrowserWindow|undefined;
  try{
    win=new BrowserWindow({show:false,width:1200,height:900,skipTaskbar:true,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,backgroundThrottling:false}});
    probeWindow=win;
    const c=win.webContents;
    c.setWindowOpenHandler(()=>({action:"deny"}));
    c.on("will-navigate",(event,target)=>{if(listingUrl(target)!==url)event.preventDefault();});
    c.on("will-redirect",(event,target)=>{if(listingUrl(target)!==url)event.preventDefault();});
    await deadline(c.loadURL(url),25000);
    if(stopped||c.isDestroyed()||listingUrl(c.getURL())!==url)throw Error("Listing changed");
    const result:unknown=await deadline(c.executeJavaScriptInIsolatedWorld(999,[{code:readReleaseScript(url)}]),7000);
    if(stopped||c.isDestroyed()||listingUrl(c.getURL())!==url||!result||typeof result!=="object")throw Error("Listing unavailable");
    const data=result as {rows?:unknown;notes?:unknown};
    if(!Array.isArray(data.rows))throw Error("No public release data");
    return data;
  }finally{
    ses.removeListener("will-download",rejectDownload);
    if(win&&!win.isDestroyed())win.destroy();
    if(probeWindow===win)probeWindow=undefined;
  }
}

async function scan(force:boolean,only?:string){
  let count=0,updates=0,unknown=0,unavailable=0;
  const games=await gamesSublevel.iterator().all();
  for(const [key,game] of games){
    if(stopped||!canScan())break;
    if(!eligible(game)||only&&game.objectId!==only)continue;
    const url=listingUrl(game.itchListing?.url)!;
    if(!force&&game.itchGameUpdate&&Date.now()-game.itchGameUpdate.checkedAt<DAY&&game.itchGameUpdate.message!=="Installed version is not recorded. Confirm the original archive and version.")continue;
    let result:ItchGameUpdate;
    let release=game.itchInstalledRelease;
    let data:{rows?:unknown;notes?:unknown}|undefined;
    try{data=await readPublicRelease(url,game);}catch{}
    if(stopped||!canScan())break;
    if(!release)try{release=await recoverInstalledRelease(game,data?.rows);}catch{}
    if(data){
      result=evaluateRelease(release,data.rows);
      const notes=safeReleaseNotes(url,data.notes);
      if(notes)result={...result,notes};
    }else result={status:"unavailable",checkedAt:Date.now(),message:"Could not check the public listing. Local version recovery was attempted. Try again later."};
    let saved=false;
    await updateGameRecord(key,current=>{
      if(!eligible(current)||listingUrl(current.itchListing?.url)!==url||current.executablePath!==game.executablePath||JSON.stringify(current.itchInstalledRelease)!==JSON.stringify(game.itchInstalledRelease))return {};
      saved=true;
      return {itchGameUpdate:result,...(release?{itchInstalledRelease:release}:{})};
    });
    if(saved){count++;if(result.status==="available")updates++;if(result.status==="unknown")unknown++;if(result.status==="unavailable")unavailable++;}
    await pause(1000);
  }
  return {ok:true,message:"Checked "+count+" game(s): "+updates+" update(s), "+unknown+" unknown, "+unavailable+" unavailable."};
}
export function checkItchGameUpdates(force=false,objectId?:unknown){
  if(stopped||!canScan())return Promise.resolve({ok:false,message:"Open Hydra's main window to check game updates."});
  if(objectId!==undefined&&(typeof objectId!=="string"||!/^[0-9a-f-]{36}$/i.test(objectId)))return Promise.resolve({ok:false,message:"Invalid game."});
  if(active)return Promise.resolve({ok:false,message:"A game update check is already running."});
  if(force&&Date.now()-lastManual<5000)return Promise.resolve({ok:false,message:"Wait a few seconds before checking again."});
  if(force)lastManual=Date.now();
  active=scan(force,objectId as string|undefined).catch(()=>({ok:false,message:"Game update check failed. Try again later."})).finally(()=>{active=undefined;notify();});
  return active;
}
export async function setItchInstalledRelease(objectId:unknown,filename:unknown,version:unknown,language:unknown){
  if(typeof objectId!=="string"||!/^[0-9a-f-]{36}$/i.test(objectId))return {ok:false,message:"Invalid game."};
  const release=confirmRelease(filename,version,language);
  if(!release)return {ok:false,message:"Enter the exact installed Windows archive filename and numeric version. Conflicting or ambiguous versions are not supported."};
  let saved=false;
  await updateGameRecord(levelKeys.game("custom",objectId),game=>{
    if(!eligible(game))return {};
    saved=true;
    return {itchInstalledRelease:release,itchGameUpdate:undefined};
  });
  if(saved)notify();
  return {ok:saved,message:saved?"Installed version saved. Check for updates to compare it with the official listing.":"Installed itch.io game not found."};
}
export function startItchUpdateChecks(onChange:()=>void,canCheck:()=>boolean){
  if(timer)return;
  stopped=false;notify=onChange;canScan=canCheck;
  firstTimer=setTimeout(()=>void checkItchGameUpdates(),15000);
  // Wake hourly; persisted per-game timestamps limit actual requests to once per 24 hours.
  timer=setInterval(()=>void checkItchGameUpdates(),60*60*1000);
}
export function stopItchUpdateChecks(){
  stopped=true;clearInterval(timer);clearTimeout(firstTimer);timer=undefined;
  if(probeWindow&&!probeWindow.isDestroyed())probeWindow.destroy();
  probeWindow=undefined;notify=()=>{};
}
