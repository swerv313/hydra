import { app, WebContentsView, type BrowserWindow } from "electron";
import { mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import { FIXTURE_URL, fixtureDownloadSession } from "./update-fixture";
import { lockUpdate, applyStagedUpdate, discardStagedUpdate, removeUpdateDownload, type UpdateTarget } from "./install-game-update";
import { captureRelease, chooseMatchingUpdate, compareVersions } from "./release-identity";
import type { ItchListingMetadata, ItchInstalledRelease } from "@types";
import { BrowserDownloadState } from "./browser-download-state";
import { listingUrl, matchListingMetadata, mergeListingScreenshots } from "./listing-metadata";
import { directDownloadScript, readReleaseScript, screenshotScript, preferredFileRejection, type DownloadPlatform, type DownloadLanguage } from "./listing-page-actions";
import { prepareItchZip } from "./zip-install";
import { registerListingZip } from "./install-listing-zip";

type Request = {id:string;metadata:ItchListingMetadata;platform:DownloadPlatform;preferLatest:boolean;language:DownloadLanguage;release?:ItchInstalledRelease;releaseRows?:unknown;update?:UpdateTarget;selectedUpdate?:ItchInstalledRelease};
type Transfer = {request:Request;view?:WebContentsView;owner?:BrowserWindow;item?:Electron.DownloadItem;armed:boolean;paused:boolean;timer?:ReturnType<typeof setTimeout>;detach?:()=>void};
type Archive = {request:Request;file:string;auto:boolean};
const failure = (message:string) => ({ok:false as const,message});
const timeout = async <T>(promise:Promise<T>,ms:number):Promise<T> => {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error("Official page timed out.")),ms);})]);}
  finally {clearTimeout(timer);}
};

/** Background downloads never use the visible browser's one-file permission or archive slot. */
export class ParallelItchDownloads {
  private waiting:Request[]=[];
  private transfers=new Map<string,Transfer>();
  private archives=new Map<string,Archive>();
  private installing:{id:string;abort:AbortController}|undefined;
  private limit=3;
  private closed=false;
  constructor(private readonly state:BrowserDownloadState,private readonly window:()=>BrowserWindow|null,private readonly changed:()=>void) {}
  get busy() {return !!(this.waiting.length||this.transfers.size||this.archives.size||this.installing);}
  ownsSource(source:Electron.WebContents) {return [...this.transfers.values()].some(t=>t.view?.webContents===source);}
  has(id:string) {return this.waiting.some(r=>r.id===id)||this.transfers.has(id)||this.archives.has(id)||this.installing?.id===id;}
  setLimit(value:unknown) {
    if(typeof value!=="number"||!Number.isInteger(value)||value<1||value>5)return false;
    this.limit=value;this.pump();return true;
  }
  reopen(){this.closed=false;}
  request(metadata:ItchListingMetadata,platform:DownloadPlatform,preferLatest:boolean,language:DownloadLanguage,update?:UpdateTarget) {
    if(this.closed||!this.window())return {...failure("Hydra is closing."),fallback:false};
    if([...this.waiting,...Array.from(this.transfers.values(),t=>t.request),...Array.from(this.archives.values(),a=>a.request)].some(r=>r.metadata.url===metadata.url))return {...failure("This game already has a pending download or installation."),fallback:false};
    if(this.waiting.length>=5||this.waiting.length+this.transfers.size+this.archives.size>=15)return {...failure("The download queue is full. Finish or clear some pending games first."),fallback:false};
    const id=this.state.enqueue(metadata.title,metadata.cover,metadata.url,true,!!update);
    if(!id)return {...failure("The download queue is full."),fallback:false};
    this.waiting.push({id,metadata,platform,preferLatest,language,update});
    this.pump();
    return {ok:true as const,fallback:false,message:update?"Game update added to Downloads.":"Game added to Downloads."};
  }
  private pump(){
    if(this.closed)return;
    while(this.transfers.size<this.limit&&this.waiting.length){
      const request=this.waiting.shift()!;
      const transfer:Transfer={request,armed:false,paused:false};
      this.transfers.set(request.id,transfer);
      this.state.setQueuedPhase(request.id,"starting","Opening the official listing and preparing the download…");
      void this.start(transfer);
    }
    this.pumpInstallation();
    this.changed();
  }
  private release(t:Transfer){
    if(this.transfers.get(t.request.id)!==t)return;
    this.transfers.delete(t.request.id);
    clearTimeout(t.timer);
    t.armed=false;
    t.detach?.();
    const view=t.view;
    if(view){
      try {if(t.owner&&!t.owner.isDestroyed())t.owner.contentView.removeChildView(view);}catch{}
      try {if(!view.webContents.isDestroyed())view.webContents.close();}catch{}
    }
    this.pump();
  }
  private failStart(t:Transfer,message:string){
    if(this.transfers.get(t.request.id)!==t||t.item)return;
    this.state.setQueuedPhase(t.request.id,"failed",message+(t.request.update?" Retry the update after checking the release.":" Open the official listing to choose the file manually."));
    this.release(t);
  }
  private async start(t:Transfer){
    const r=t.request;
    try{
      const main=this.window();
      if(!main||main.isDestroyed())throw Error("Main window unavailable.");
      const fixture=r.metadata.url===FIXTURE_URL&&r.update?await fixtureDownloadSession(r.update.objectId):undefined;
      if(this.transfers.get(r.id)!==t)return;
      if(r.metadata.url===FIXTURE_URL&&!fixture){this.failStart(t,"Local test fixture unavailable.");return;}
      const view=new WebContentsView({webPreferences:{...(fixture?{session:fixture.ses}:{partition:"persist:hydra-custom-browser"}),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,backgroundThrottling:false}});
      t.view=view;t.owner=main;
      view.setVisible(false);view.setBounds({x:0,y:0,width:1200,height:800});main.contentView.addChildView(view);
      const c=view.webContents;
      c.setWindowOpenHandler(()=>({action:"deny"}));
      const session=c.session;
      session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
      session.setPermissionCheckHandler(()=>false);
      const onDownload=(event:Electron.Event,item:Electron.DownloadItem,source:Electron.WebContents)=>{
        if(source!==c)return;
        const chain=item.getURLChain();
        const safe=chain.length>0&&chain.every(raw=>{try{const u=new URL(raw);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port;}catch{return false;}});
        if(this.transfers.get(r.id)!==t||!t.armed||t.item||c.isDestroyed()||!matchListingMetadata(r.metadata,c.getURL())||!safe){event.preventDefault();return;}
        t.armed=false;
        const rejection=preferredFileRejection(r.platform,item.getFilename(),item.getTotalBytes());
        if(rejection){event.preventDefault();this.failStart(t,rejection);return;}
        if(r.update){
          const actual=captureRelease(item.getFilename(),r.releaseRows);
          if(!actual||!r.selectedUpdate||actual.family!==r.selectedUpdate.family||actual.language!==r.selectedUpdate.language||compareVersions(actual.version,r.selectedUpdate.version)!==0||actual.archiveName.toLowerCase()!==r.selectedUpdate.archiveName.toLowerCase()){event.preventDefault();this.failStart(t,"The response filename did not match the selected newer release. Existing game is unchanged.");return;}
        }
        try{
          const root=fixture?.downloadsRoot??path.join(app.getPath("downloads"),"Hydra itch downloads");
          mkdirSync(root,{recursive:true});
          const folder=mkdtempSync(path.join(root,"game-"));
          const filename=path.basename(item.getFilename()).replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_").replace(/[. ]+$/,"").slice(-160);
          if(!filename)throw Error("Invalid file name");
          item.setSavePath(path.join(folder,"download-"+filename));
        }catch{event.preventDefault();this.failStart(t,"Could not create the download destination.");return;}
        if(r.update)r.release=r.selectedUpdate;
        else if(r.platform==="windows"){
          const release=captureRelease(item.getFilename(),r.releaseRows);
          if(release&&(r.language==="original"&&release.language==="original"||r.language!=="manual"&&release.language===r.language))r.release=release;
        }
        t.item=item;clearTimeout(t.timer);
        this.state.begin(r.metadata.title,item.getTotalBytes(),Date.now(),r.metadata.cover,r.metadata.url,r.id,true);
        this.state.setCanResume(r.id,item.canResume());
        item.on("updated",(_event,status)=>{
          if(this.transfers.get(r.id)!==t)return;
          if(t.paused){this.state.setCanResume(r.id,item.canResume());return;}
          this.state.update(r.id,item.getReceivedBytes(),item.getTotalBytes(),status==="interrupted");
          this.state.setCanResume(r.id,item.canResume());
        });
        item.once("done",(_event,status)=>{
          if(this.transfers.get(r.id)!==t)return;
          if(t.paused)this.state.setTransferPaused(r.id,false,false);
          this.state.update(r.id,item.getReceivedBytes(),item.getTotalBytes());
          this.state.setCanResume(r.id,false);
          if(status==="completed"){
            const file=item.getSavePath();
            const archive=r.platform==="windows"&&/\.(zip|rar|7z)$/i.test(file);
            if(archive)this.archives.set(r.id,{request:r,file,auto:true});
            this.state.setPhase(r.id,"downloaded",archive?"Archive downloaded. Waiting for installation.":"File saved in Downloads / Hydra itch downloads.",{zipReady:archive});
          }else this.state.setPhase(r.id,status==="cancelled"?"cancelled":"failed","Download "+status+".",{zipReady:false});
          this.release(t);
        });
        this.changed();
      };
      session.on("will-download",onDownload);t.detach=()=>session.removeListener("will-download",onDownload);
      c.once("destroyed",()=>{if(this.transfers.get(r.id)===t){if(t.item){this.state.setPhase(r.id,"failed","Download browser closed.",{zipReady:false});this.release(t);}else this.failStart(t,"Download browser closed.");}});
      await timeout(c.loadURL(r.metadata.url),60000);
      if(this.transfers.get(r.id)!==t||c.isDestroyed()||listingUrl(c.getURL())!==r.metadata.url){this.failStart(t,"Official listing changed.");return;}
      for(let i=0;i<4&&!r.metadata.screenshots.length;i++){
        if(this.transfers.get(r.id)!==t||c.isDestroyed()||listingUrl(c.getURL())!==r.metadata.url){this.failStart(t,"Official listing changed.");return;}
        try{const result:unknown=await timeout(c.executeJavaScriptInIsolatedWorld(999,[{code:screenshotScript}]),5000);r.metadata=mergeListingScreenshots(r.metadata,c.getURL(),result);}catch{}
        if(!r.metadata.screenshots.length&&i<3)await new Promise(resolve=>setTimeout(resolve,400));
      }
      if(this.transfers.get(r.id)!==t||c.isDestroyed()||listingUrl(c.getURL())!==r.metadata.url){this.failStart(t,"Official listing changed.");return;}
      if(r.platform==="windows"){
        try{const probe=await timeout(c.executeJavaScriptInIsolatedWorld(999,[{code:readReleaseScript(r.metadata.url)}]),5000) as {rows?:unknown};r.releaseRows=probe?.rows;}catch{}
      }
      if(this.transfers.get(r.id)!==t||c.isDestroyed()||listingUrl(c.getURL())!==r.metadata.url){this.failStart(t,"Official listing changed.");return;}
      if(r.update){
        r.selectedUpdate=chooseMatchingUpdate(r.update.installed,r.releaseRows);
        if(!r.selectedUpdate){this.failStart(t,"No unique, newer matching Windows release was found. Existing game is unchanged.");return;}
      }
      t.armed=true;t.timer=setTimeout(()=>this.failStart(t,"The official download did not respond within 60 seconds."),60000);
      const outcome:unknown=await timeout(c.executeJavaScriptInIsolatedWorld(999,[{code:directDownloadScript(r.metadata.url,r.platform,r.preferLatest,r.language,false,r.selectedUpdate?{name:r.selectedUpdate.archiveName,version:r.selectedUpdate.version,language:r.selectedUpdate.language}:undefined)}]),30000);
      if(!t.item&&outcome!=="clicked")this.failStart(t,outcome==="choose"?"Multiple compatible files need manual selection.":outcome==="language"?"No file matches the preferred language.":"The listing requires manual file selection or another official step.");
    }catch{this.failStart(t,"Could not prepare the official download.");}
  }
  pause(id:string){
    const t=this.transfers.get(id);
    if(!t?.item||t.paused||this.state.get(id)?.phase!=="downloading")return false;
    try{t.item.pause();t.paused=t.item.isPaused();if(!t.paused)return false;this.state.setTransferPaused(id,true,t.item.canResume());this.changed();return true;}catch{return false;}
  }
  resume(id:string){
    const t=this.transfers.get(id);
    if(!t?.item||!t.item.canResume())return false;
    try{t.item.resume();t.paused=false;this.state.setTransferPaused(id,false,t.item.canResume());this.changed();return true;}catch{return false;}
  }
  cancel(id:string){
    const waiting=this.waiting.findIndex(r=>r.id===id);
    if(waiting>=0){this.waiting.splice(waiting,1);this.state.setQueuedPhase(id,"cancelled","Removed from the download queue.");this.pump();return;}
    const t=this.transfers.get(id);
    if(t){
      if(t.item){try{t.item.cancel();}catch{this.state.setPhase(id,"cancelled","Download cancelled.");this.release(t);}}
      else{this.state.setQueuedPhase(id,"cancelled","Download preparation cancelled.");this.release(t);}
      return;
    }
    if(this.installing?.id===id){
      if(this.state.get(id)?.phase==="extracting"){this.installing.abort.abort();this.state.setPhase(id,"extracting","Cancelling extraction…");this.changed();}
      return;
    }
    if(this.archives.delete(id)){
      this.state.setPhase(id,"downloaded","Archive kept in Downloads / Hydra itch downloads. Installation skipped.",{zipReady:false});this.pump();
    }
  }
  private pumpInstallation(){
    if(this.closed||this.installing)return;
    const next=[...this.archives].find(([,a])=>a.auto);
    if(next)void this.install(next[0]);
  }
  async install(id:string){
    const a=this.archives.get(id);
    if(this.closed||!a||this.installing)return failure("Another installation is running or the archive is unavailable.");
    const abort=new AbortController();this.installing={id,abort};a.auto=false;
    const messages={confirming:"Confirm installation folder.",extracting:"Extracting game archive…",detecting:"Detecting and confirming game executable…",registering:"Preparing library registration…"};
    const phase=(value:keyof typeof messages)=>{this.state.setPhase(id,value,messages[value],{zipReady:false});this.changed();};
    let updateLock:Awaited<ReturnType<typeof lockUpdate>>|undefined;
    let stagedExe:string|undefined;
    phase("confirming");
    try{
      if(a.request.update)updateLock=await lockUpdate(a.request.update);
      const result=await prepareItchZip(a.file,phase,(written,total)=>this.state.updateExtraction(id,written,total),abort.signal,updateLock);
      if(result.ok&&a.request.update)stagedExe=result.executablePath;
      if(!this.archives.has(id)){this.state.setPhase(id,"failed",a.request.update?"Update interrupted. Check Game details before retrying; do not add a duplicate installation.":"Installation interrupted. If the archive or extracted files were kept, add them manually.",{zipReady:false});return failure("Installation interrupted.");}
      if(!result.ok){this.state.setPhase(id,abort.signal.aborted?"cancelled":"downloaded",result.message+(a.request.update?" Retry game update from Downloads.":" You can retry with Install downloaded archive."),{zipReady:true});return result;}
      phase("registering");
      if(a.request.update){
        if(!a.request.release)throw Error("Release identity is missing.");
        const updated=await applyStagedUpdate(a.request.update,result.executablePath,a.request.release,abort.signal);
        stagedExe=undefined;
        this.archives.delete(id);
        let message=updated.message;
        try{await removeUpdateDownload(a.file);}catch{message+=" The downloaded update archive could not be removed.";}
        this.state.setPhase(id,"installed",message,{zipReady:false,title:updated.title,objectId:updated.objectId});
        this.window()?.webContents.send("itch:game-updates-changed");
        return {...updated,message};
      }
      const game=await registerListingZip(result.title,result.executablePath,a.request.metadata,a.request.release);
      this.archives.delete(id);
      this.state.setPhase(id,"installed","Game installed and ready to play.",{zipReady:false,title:game.title,objectId:game.objectId});
      return {ok:true as const,message:"Game installed and ready to play.",objectId:game.objectId,title:game.title};
    }catch(error){
      const message=a.request.update?"Update stopped. Existing game and saves are unchanged if the replacement was not committed. "+(error instanceof Error?error.message:"Try again later."):"Installation could not be registered. Extracted files are preserved. Use Add custom game if needed.";
      this.state.setPhase(id,"failed",message,{zipReady:this.archives.has(id)});return failure(message);
    }finally{if(stagedExe&&a.request.update)await discardStagedUpdate(a.request.update,stagedExe).catch(()=>{});updateLock?.unlock();this.installing=undefined;this.pump();}
  }
  close(){
    this.closed=true;
    for(const r of this.waiting.splice(0))this.state.setQueuedPhase(r.id,"cancelled","Download queue cleared when Hydra closed.");
    for(const t of [...this.transfers.values()]){
      const id=t.request.id;
      if(t.item){this.state.setPhase(id,"cancelled","Download cancelled when Hydra closed.");try{t.item.cancel();}catch{}}
      else this.state.setQueuedPhase(id,"cancelled","Download preparation cancelled when Hydra closed.");
      this.release(t);
    }
    this.installing?.abort.abort();
    for(const [id] of this.archives)if(id!==this.installing?.id)this.state.setPhase(id,"downloaded","Archive kept in Downloads / Hydra itch downloads.",{zipReady:false});
    this.archives.clear();
  }
}
