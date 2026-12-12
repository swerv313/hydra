import { app, session, type Session } from "electron";
import { mkdir, mkdtemp, lstat, realpath, writeFile, readFile, readdir, unlink, rmdir } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { gamesSublevel, levelKeys } from "@main/level";
import type { Game, ItchListingMetadata } from "@types";
import { updateGameRecord } from "../game-record-updater";
import { recordZipInstallation, verifiedReceipt, managedZipTransfers, isZipUninstalling } from "./zip-uninstall";
import { registerListingZip } from "./install-listing-zip";
import { captureRelease } from "./release-identity";
import { fixtureFiles, makeFixtureZip } from "./update-fixture-zip";
import { inside, samePath } from "./zip-receipt";

export const FIXTURE_URL="https://hydra-update-fixture.itch.io/hydra-update-fixture";
const title="Hydra Update Test Game";
const save="Hydra fixture: level 5, 3 achievements\n";
const persistent="Hydra fixture: persistent unlocks\n";
const archiveName=(revision:number)=>"HydraFixture-v1."+revision+".0-win.zip";
export const fixtureEnabled=()=>app.isPackaged&&process.platform==="win32"&&/^4\.4\.2-test\.\d+$/.test(app.getVersion())&&["Hydra Butler Test","hydra-butler-test"].includes(app.getName());
const metadata:ItchListingMetadata={url:FIXTURE_URL,title,creator:"Hydra local QA",description:"Local synthetic update fixture. Not a playable game; contains sample save files. No external website or real game data is used.",genre:"",tags:["local test fixture"],platforms:["windows"],screenshots:[]};
const rootPath=()=>path.join(app.getPath("userData"),"itch-update-fixtures");
const key=(id:string)=>levelKeys.game("custom",id);
const validRevision=(n:unknown):n is number=>typeof n==="number"&&Number.isInteger(n)&&n>=0&&n<=9999;
const revisionOf=(g:Game)=>{const m=/^1\.(\d{1,4})\.0$/.exec(g.itchInstalledRelease?.version??"");return m?Number(m[1]):undefined;};
const fail=(message:string)=>({ok:false as const,message});
let creating=false;
async function fixtureGame(){
  const games=await gamesSublevel.values().all();
  return games.find(g=>!g.isDeleted&&g.shop==="custom"&&g.itchListing?.url===FIXTURE_URL&&g.itchUpdateFixture?.originalId===g.objectId);
}
async function fixtureContext(game:Game){
  if(!fixtureEnabled()||game.itchListing?.url!==FIXTURE_URL||!game.itchUpdateFixture||game.itchUpdateFixture.originalId!==game.objectId||!validRevision(game.itchUpdateFixture.latest)||!["normal","corrupt"].includes(game.itchUpdateFixture.mode)||!game.executablePath)return;
  const receipt=await verifiedReceipt(game.executablePath);
  if(!receipt)return;
  const root=rootPath();
  const info=await lstat(root);
  if(!info.isDirectory()||info.isSymbolicLink())return;
  const canonical=await realpath(root),parent=path.dirname(receipt.folder);
  if(!inside(canonical,parent)||!samePath(path.dirname(parent),canonical)||!/^fixture-[a-z0-9]{6}$/i.test(path.basename(parent)))return;
  const stat=await lstat(parent);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await realpath(parent),parent))return;
  return {receipt,parent,settings:game.itchUpdateFixture};
}
export async function createUpdateFixture(){
  if(!fixtureEnabled())return fail("Update testing is available only in the isolated Windows test build.");
  if(creating||managedZipTransfers.size||isZipUninstalling())return fail("Finish the current file operation first.");
  creating=true;
  try{
    if(await fixtureGame())return fail("The test game already exists. Use Publish next test release.");
    await mkdir(rootPath(),{recursive:true});
    const rootStat=await lstat(rootPath());
    if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw Error("Unsafe fixture root.");
    const parent=await mkdtemp(path.join(await realpath(rootPath()),"fixture-"));
    const folder=await mkdtemp(path.join(parent,"itch-fixture-v1-"));
    for(const [name,bytes] of fixtureFiles(0)){
      const file=path.join(folder,name);
      await mkdir(path.dirname(file),{recursive:true});
      await writeFile(file,bytes,{flag:"wx"});
    }
    const exe=path.join(folder,"HydraFixture-1.0.0","HydraFixture.exe");
    const saves=path.join(path.dirname(exe),"game","saves");
    await mkdir(saves,{recursive:true});
    await writeFile(path.join(saves,"slot-1.save"),save,{flag:"wx"});
    await writeFile(path.join(saves,"persistent"),persistent,{flag:"wx"});
    await recordZipInstallation(folder,exe,archiveName(0));
    const game=await registerListingZip(title,exe,metadata,captureRelease(archiveName(0)));
    await updateGameRecord(key(game.objectId),{itchUpdateFixture:{originalId:game.objectId,latest:1,mode:"normal"},favorite:true,playTimeInMilliseconds:123456});
    return {ok:true as const,message:"Installed local fixture v1.0.0. Check for updates to discover v1.1.0.",objectId:game.objectId};
  }catch{return fail("Could not create the local test fixture. No real game was modified.");}
  finally{creating=false;}
}
export async function publishFixtureRelease(mode:unknown){
  if(!fixtureEnabled()||(mode!=="normal"&&mode!=="corrupt"))return fail("Invalid test release.");
  const game=await fixtureGame();
  if(!game||!await fixtureContext(game))return fail("Create the test game first.");
  const revision=revisionOf(game);
  if(revision===undefined||revision>=9999||game.itchUpdateCleanup)return fail("The test installation needs attention before publishing.");
  await updateGameRecord(key(game.objectId),current=>{
    if(!current.itchUpdateFixture||current.executablePath!==game.executablePath)throw Error("Fixture changed.");
    return {itchUpdateFixture:{...current.itchUpdateFixture,latest:revision+1,mode},itchGameUpdate:undefined};
  });
  return {ok:true as const,message:(mode==="corrupt"?"Corrupt":"Valid")+" local release v1."+(revision+1)+".0 published. Check for updates again.",objectId:game.objectId};
}

/** The synthetic origin is intercepted in a dedicated non-persistent session.
 * Neither a real itch.io request nor the user's signed-in browser is used. */
export async function openFixtureSession(game:Game):Promise<{ses:Session;downloadsRoot:string}|undefined>{
  const context=await fixtureContext(game);
  if(!context)return;
  const {settings,parent}=context;
  const revision=settings.latest,name=archiveName(revision);
  const ses=session.fromPartition("hydra-update-fixture-"+randomUUID());
  const origin=new URL(FIXTURE_URL).origin;
  const download=FIXTURE_URL+"/download/"+name;
  ses.webRequest.onBeforeRequest((details,callback)=>{
    callback({cancel:details.url!==FIXTURE_URL&&details.url!==download});
  });
  ses.protocol.handle("https",request=>{
    if(request.url===FIXTURE_URL){
      const page='<!doctype html><meta name="itch:path" content="games/1"><title>Hydra local update fixture</title><div class="upload_list_widget"><div class="upload"><button type="button" class="download_btn" onclick="location.href=\''+download+'\'">Download</button><div class="upload_name"><strong class="name">'+name+'</strong><span class="download_platforms"><span title="Download for Windows">Windows</span></span><span class="upload_version">Version 1.'+revision+'.0</span></div></div></div>';
      return new Response(page,{headers:{"content-type":"text/html; charset=utf-8","content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; navigate-to "+origin}});
    }
    if(request.url!==download)return new Response("Blocked",{status:403});
    const bytes=settings.mode==="corrupt"?Buffer.alloc(4*1024*1024,0x41):makeFixtureZip(revision);
    let position=0,cancelled=false;
    const stream=new ReadableStream<Uint8Array>({
      async pull(controller){
        // Long enough to exercise Cancel in Downloads; bytes are actually streamed.
        await new Promise(resolve=>setTimeout(resolve,250));
        if(cancelled)return;
        const next=Math.min(position+128*1024,bytes.length);
        controller.enqueue(new Uint8Array(bytes.subarray(position,next)));
        position=next;
        if(position===bytes.length)controller.close();
      },
      cancel(){cancelled=true;}
    });
    return new Response(stream,{headers:{"content-type":"application/zip","content-disposition":'attachment; filename="'+name+'"',"content-length":String(bytes.length),"cache-control":"no-store"}});
  });
  const downloadsRoot=path.join(parent,"downloads");
  await mkdir(downloadsRoot,{recursive:true});
  const stat=await lstat(downloadsRoot);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await realpath(downloadsRoot),downloadsRoot))throw Error("Unsafe fixture download directory.");
  return {ses,downloadsRoot};
}
export async function fixtureDownloadSession(id:string){
  const game=await gamesSublevel.get(key(id));
  return game?openFixtureSession(game):undefined;
}
export async function fixtureStatus(){
  if(!fixtureEnabled())return {enabled:false as const,exists:false as const};
  const game=await fixtureGame();
  if(!game)return {enabled:true as const,exists:false as const};
  try{
    const context=await fixtureContext(game);
    if(!context)throw Error("Could not verify fixture folder.");
    const {receipt,parent,settings}=context;
    const revision=revisionOf(game);
    if(revision===undefined)throw Error("Invalid installed fixture version.");
    const gameFolder=path.dirname(receipt.executable);
    const readEquals=async(file:string,expected:string)=>{try{const s=await lstat(file);return s.isFile()&&!s.isSymbolicLink()&&s.size<4096&&await readFile(file,"utf8")===expected;}catch{return false;}};
    const entries=await readdir(parent,{withFileTypes:true});
    const installations=entries.filter(e=>e.isDirectory()&&/^itch-/i.test(e.name)).length;
    let archives=0;
    const downloads=path.join(parent,"downloads");
    try{
      const stat=await lstat(downloads);
      if(stat.isSymbolicLink()||!stat.isDirectory())throw Error("Unsafe downloads folder.");
      for(const entry of await readdir(downloads,{withFileTypes:true})){
        if(!entry.isDirectory()||!/^game-[a-z0-9]{6}$/i.test(entry.name))continue;
        const dir=path.join(downloads,entry.name);
        if(!samePath(await realpath(dir),dir))continue;
        archives+=(await readdir(dir,{withFileTypes:true})).filter(file=>file.isFile()).length;
      }
    }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
    const games=await gamesSublevel.values().all();
    const checks=[
      {label:"Original Library entry retained (no duplicates)",pass:settings.originalId===game.objectId&&games.filter(g=>!g.isDeleted&&g.itchListing?.url===FIXTURE_URL).length===1},
      {label:"Sample save (level 5) preserved",pass:await readEquals(path.join(gameFolder,"game","saves","slot-1.save"),save)},
      {label:"Persistent unlocks preserved",pass:await readEquals(path.join(gameFolder,"game","saves","persistent"),persistent)},
      {label:"Favourite and playtime retained",pass:game.favorite===true&&game.playTimeInMilliseconds===123456},
      {label:"Installed release files match recorded version",pass:await readEquals(path.join(gameFolder,"game","options.rpy"),'define config.version = "1.'+revision+'.0"\ndefine config.save_directory = "HydraUpdateFixture"\n')&&(await lstat(path.join(gameFolder,"game","revision-"+revision+".rpa")).catch(()=>null))?.size===4*1024*1024},
      {label:"Only one installation remains",pass:installations===1&&!game.itchUpdateCleanup},
      {label:"No retained update archives",pass:archives===0}
    ];
    return {enabled:true as const,exists:true as const,objectId:game.objectId,installed:"1."+revision+".0",latest:"1."+settings.latest+".0",mode:settings.mode,installations,archives,checks};
  }catch{return {enabled:true as const,exists:true as const,objectId:game.objectId,error:"The fixture could not be verified. No files were removed."};}
}

export async function clearFixtureDownloads(){
  if(!fixtureEnabled())return fail("Test fixture unavailable.");
  const game=await fixtureGame();
  if(!game)return fail("Create a test fixture first.");
  const context=await fixtureContext(game);
  if(!context)return fail("Fixture location could not be verified.");
  const root=path.join(context.parent,"downloads");
  let removed=0;
  try{
    const stat=await lstat(root);
    if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await realpath(root),root))return fail("Unsafe test download folder.");
    for(const entry of await readdir(root,{withFileTypes:true})){
      if(!entry.isDirectory()||!/^game-[a-z0-9]{6}$/i.test(entry.name))continue;
      const dir=path.join(root,entry.name);
      if(!samePath(await realpath(dir),dir))continue;
      for(const file of await readdir(dir,{withFileTypes:true})){
        if(!file.isFile()||!/^download-HydraFixture-v1\.\d{1,4}\.0-win\.zip(?:\.crdownload)?$/i.test(file.name))continue;
        const full=path.join(dir,file.name),info=await lstat(full);
        if(!info.isFile()||info.isSymbolicLink()||!samePath(await realpath(full),full))continue;
        await unlink(full);removed++;
      }
      await rmdir(dir).catch(()=>{});
    }
  }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")return fail("Some test downloads could not be cleared.");}
  return {ok:true as const,message:"Removed "+removed+" retained fixture download file(s). No installed game files were changed."};
}
