import { exportPlayableFixture } from "./renpy-playable-fixture";
import { runProfileFixture } from "./renpy-profile-fixture";
import { fixtureEnabled } from "./update-fixture";
import { compareGalleryLocations, inspectPersistentFile, type PersistentInspection } from "./renpy-persistent-inspect";
import { findSaveLocations, createSaveProfile, listSaveProfiles, checkedProfileFolder, verifyStoredProfile, restoreSaveProfile } from "./renpy-save-profile";
import { isGameRunning } from "../game-running-state";
import { locateRenpyGame } from "./renpy-layout";
import { app, dialog, shell } from "electron";
import { copyRenpySave } from "./renpy-save-copy";
import path from "node:path";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { gamesSublevel, levelKeys } from "@main/level";
import { verifiedReceipt, managedZipTransfers, isZipUninstalling } from "./zip-uninstall";
import { samePath } from "./zip-receipt";
import { scanRenpySource } from "./renpy-source-scan";

const fail=(message:string)=>({ok:false as const,message});
export async function scanInstalledRenpyGame(id:unknown){
  if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))return fail("Invalid Library game.");
  const lock="custom:"+id;
  if(isZipUninstalling()||managedZipTransfers.size)return fail("Finish other game file operations first.");
  managedZipTransfers.add(lock);
  try{
    const game=await gamesSublevel.get(levelKeys.game("custom",id));
    if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!game.itchListing)return fail("Install an itch.io game first.");
    const receipt=await verifiedReceipt(game.executablePath);
    if(!receipt)return fail("Hydra could not verify the original installation. Only Hydra-managed Windows installations are supported.");
    const layout=await locateRenpyGame(receipt.folder,receipt.executable);
    if(!layout.ok)return fail(layout.message);
    const report=await scanRenpySource(layout.folder);
    const current=await gamesSublevel.get(levelKeys.game("custom",id));
    const checked=await verifiedReceipt(receipt.executable);
    if(!current||current.isDeleted||!current.executablePath||!samePath(current.executablePath,receipt.executable)||checked?.token!==receipt.token)return fail("The installation changed during the scan. Try again.");
    return {ok:true as const,message:report.sources||report.compiledRead?"Read-only script scan complete. Candidates are not verified in-game.":"No readable source or supported compiled scripts found. Some packed formats may be unsupported.",report};
  }catch{return fail("Could not scan this installation safely. No files were changed.");}
  finally{managedZipTransfers.delete(lock);}
}

async function profileFolder(id:unknown){
  if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))throw Error("Choose an installed game first.");
  const game=await gamesSublevel.get(levelKeys.game("custom",id));
  if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!game.itchListing||!await verifiedReceipt(game.executablePath))throw Error("Select a Hydra-managed itch.io game.");
  const root=await realpath(app.getPath("userData"));
  const base=path.join(root,"renpy-save-profiles");
  await mkdir(base,{recursive:true});
  if((await lstat(base)).isSymbolicLink()||!samePath(await realpath(base),base))throw Error("Unsafe profile folder.");
  const folder=path.join(base,id);
  await mkdir(folder,{recursive:true});
  if((await lstat(folder)).isSymbolicLink()||!samePath(await realpath(folder),folder))throw Error("Unsafe profile folder.");
  return folder;
}
let importing=false;
export async function importRenpySave(id:unknown){
  if(importing)return fail("Another save import is in progress.");
  importing=true;
  try{
    const folder=await profileFolder(id);
    const chosen=await dialog.showOpenDialog({title:"Import a copy of a Ren’Py save or persistent file",properties:["openFile"],filters:[{name:"Ren’Py save files",extensions:["save"]},{name:"All files (including persistent)",extensions:["*"]}]});
    if(chosen.canceled||chosen.filePaths.length!==1)return fail("Import cancelled.");
    const source=chosen.filePaths[0];
    const copy=await copyRenpySave(source,folder);
    return {ok:true as const,message:"Verified original copy imported. No game files were changed.",copy};
  }catch(error){return fail(error instanceof Error?error.message:"Save import failed.");}
  finally{importing=false;}
}
export async function openRenpyProfiles(id:unknown){
  try{
    const folder=await profileFolder(id);
    const error=await shell.openPath(folder);
    return error?fail("Could not open the save copies folder."):{ok:true as const,message:"Opened saved copies. Export manually by copying the desired file; keep the original."};
  }catch{return fail("Could not open the save copies folder.");}
}

async function saveContext(id:string){
  const game=await gamesSublevel.get(levelKeys.game("custom",id));
  if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!game.itchListing||game.itchUpdateFixture)throw Error("Select an installed Hydra-managed game.");
  const receipt=await verifiedReceipt(game.executablePath);
  if(!receipt)throw Error("Installation could not be verified.");
  const layout=await locateRenpyGame(receipt.folder,receipt.executable);
  if(!layout.ok)throw Error(layout.message);
  const report=await scanRenpySource(layout.folder);
  const locations=await findSaveLocations(layout.folder,app.getPath("appData"),report.saveDirectory);
  const assertCurrent=async()=>{
    const current=await gamesSublevel.get(levelKeys.game("custom",id));
    const checked=await verifiedReceipt(receipt.executable);
    if(!current||current.isDeleted||!current.executablePath||!samePath(current.executablePath,receipt.executable)||checked?.token!==receipt.token)throw Error("Installation changed. Try again.");
  };
  await assertCurrent();
  return {locations,assertCurrent,title:game.title,report,uncertain:report.saveDirectory.uncertain||report.saveDirectory.values.length!==1||report.partial};
}
async function withSaveLock<T>(id:unknown,action:(id:string)=>Promise<T>){
  if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))return fail("Choose an installed game first.");
  const lock="custom:"+id;
  if(importing||isZipUninstalling()||managedZipTransfers.size)return fail("Finish other file operations first.");
  managedZipTransfers.add(lock);
  try{return await action(id);}
  catch(error){return fail(error instanceof Error?error.message:"Could not inspect or copy save files.");}
  finally{managedZipTransfers.delete(lock);}
}
export function detectRenpySaves(id:unknown){
  return withSaveLock(id,async gameId=>{
    const {locations,uncertain}=await saveContext(gameId);
    return {ok:true as const,locations,uncertain,message:locations.length?"Potential save locations detected. Select the correct folder.":"No standard save folder found. Launch the game and create a save, or import an existing file manually."};
  });
}
export function backupRenpyProfile(id:unknown,location:unknown){
  return withSaveLock(id,async gameId=>{
    if(location!=="local"&&location!=="appdata"&&location!=="all")return fail("Select a detected save location.");
    if(isGameRunning(gameId,"custom"))return fail("Close the game before copying saves.");
    const context=await saveContext(gameId);
    const selected=context.locations.filter(x=>x.files>0&&(location==="all"||x.id===location));
    if(!selected.length)return fail("No recognised save files at the selected location(s).");
    const choice=await dialog.showMessageBox({type:"warning",title:"Create separate save profiles",message:"Copy saves for "+context.title+"?",detail:"Close the game, including any instance started outside Hydra. Confirm the correct save folders:\n"+selected.map(x=>x.folder).join("\n")+"\n\nEach location gets its own verified copy. These are not gallery-unlocked. Your original files will not be modified.",buttons:["Cancel","Create verified copies"],defaultId:0,cancelId:0,noLink:true});
    if(choice.response!==1)return fail("Profile creation cancelled.");
    const parent=await profileFolder(gameId);
    const assertIdle=async()=>{if(isGameRunning(gameId,"custom"))throw Error("Close the game before copying saves.");};
    const profiles:Awaited<ReturnType<typeof createSaveProfile>>[]=[];
    for(const source of selected){
      try{
        await context.assertCurrent();await assertIdle();
        profiles.push(await createSaveProfile(source.folder,parent,assertIdle,source.id));
      }catch(error){
        return {ok:false as const,profiles,message:profiles.length+" of "+selected.length+" profiles created. Completed copies were retained. "+(error instanceof Error?error.message:"Copy failed.")};
      }
    }
    return {ok:true as const,profiles,message:profiles.length+" verified save profile(s) created. Original files were not changed."};
  });
}
export function getRenpyProfileHistory(id:unknown){
  return withSaveLock(id,async gameId=>{
    const result=await listSaveProfiles(await profileFolder(gameId));
    return {ok:true as const,...result,message:result.skipped?"Some profile folders could not be safely listed. They have not been deleted.":"Saved profiles loaded."};
  });
}
export function manageRenpyProfile(id:unknown,profileId:unknown,action:unknown){
  return withSaveLock(id,async gameId=>{
    const parent=await profileFolder(gameId);
    const folder=await checkedProfileFolder(parent,profileId);
    if(action==="open"){
      const error=await shell.openPath(folder);
      return error?fail("Could not open this copy."):{ok:true as const,message:"Opened the saved copy."};
    }
    if(action==="verify"){
      const {summary}=await verifyStoredProfile(parent,profileId);
      return {ok:true as const,message:summary.status==="legacy-import"?"Legacy import is readable, but no original checksum was recorded.":"All recorded file checksums match."};
    }
    if(action==="export"){
      const {summary}=await verifyStoredProfile(parent,profileId);
      const chosen=await dialog.showOpenDialog({title:"Export a separate save profile copy",properties:["openDirectory","createDirectory"]});
      if(chosen.canceled||chosen.filePaths.length!==1)return fail("Export cancelled.");
      const destination=await realpath(chosen.filePaths[0]);
      // Never write into an installed game or its detected live save folders.
      const context=await saveContext(gameId);
      const game=await gamesSublevel.get(levelKeys.game("custom",gameId));
      const receipt=game?.executablePath?await verifiedReceipt(game.executablePath):null;
      if(!receipt)throw Error("Installation could not be verified.");
      const overlaps=(root:string,child:string)=>{const r=path.relative(root,child);return r===""||(!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep));};
      const forbidden=[receipt.folder,...context.locations.map(x=>x.folder),parent];
      if(forbidden.some(root=>overlaps(root,destination)))throw Error("Choose a separate export folder, not a game, live save or Hydra profile folder.");
      // createSaveProfile uses a new child folder and verifies every copied file.
      const exported=await createSaveProfile(folder,destination,async()=>{},summary.origin,summary.purpose);
      return {ok:true as const,message:"Exported a separate copy to "+path.join(destination,exported.id)+". No live saves were changed."};
    }
    if(action==="trash"){
      const choice=await dialog.showMessageBox({type:"warning",title:"Remove saved profile",message:"Move this backup copy to the Recycle Bin?",detail:"Only the selected Hydra profile ("+path.basename(folder)+") will be moved. Your active game saves are not affected. Keep at least one good backup.",buttons:["Cancel","Move to Recycle Bin"],defaultId:0,cancelId:0,noLink:true});
      if(choice.response!==1)return fail("Removal cancelled.");
      await shell.trashItem(await checkedProfileFolder(parent,profileId));
      return {ok:true as const,message:"Selected backup moved to the Recycle Bin."};
    }
    return fail("Unknown profile action.");
  });
}

export function inspectRenpyProfile(id:unknown,profileId:unknown,compareId?:unknown){
  return withSaveLock(id,async gameId=>{
    const parent=await profileFolder(gameId);
    const first=await verifyStoredProfile(parent,profileId);
    if(!first.summary.persistent)return fail("The selected copy does not contain a persistent file.");
    const context=await saveContext(gameId);
    const fields=context.report.galleryFields.map(x=>x.name);
    const inspection=await inspectPersistentFile(first.folder,fields);
    let comparison;
    if(compareId!==undefined&&compareId!==null&&compareId!==""){
      if(compareId===profileId)return fail("Select a different profile to compare.");
      const second=await verifyStoredProfile(parent,compareId);
      if(!second.summary.persistent)return fail("The comparison copy does not contain a persistent file.");
      const other=await inspectPersistentFile(second.folder,fields);
      comparison={id:second.summary.id,identical:inspection.sha256===other.sha256,other};
      await verifyStoredProfile(parent,compareId);
    }
    await verifyStoredProfile(parent,profileId);
    await context.assertCurrent();
    return {ok:true as const,inspection,comparison,profileId:first.summary.id,fields:context.report.galleryFields,message:"Read-only persistent analysis complete. Literal state evidence is distinct from string matches; game behaviour is not verified. No data was changed."};
  });
}

let profileFixtureRunning=false;
export function renpyProfileFixtureStatus(){
  return {enabled:fixtureEnabled()};
}
export async function runRenpyProfileFixture(){
  if(!fixtureEnabled())return fail("Profile testing is only available in the isolated Windows test build.");
  if(profileFixtureRunning)return fail("The profile test is already running.");
  profileFixtureRunning=true;
  try{
    const parent=await realpath(app.getPath("userData"));
    const stat=await lstat(parent);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw Error("Unsafe test folder.");
    const result=await runProfileFixture(parent);
    const ok=result.checks.every(check=>check.pass);
    return {ok,message:ok?"All synthetic profile checks passed. Temporary fixture files removed.":"One or more synthetic profile checks failed.",...result};
  }catch(error){return fail(error instanceof Error?error.message:"Synthetic profile test failed.");}
  finally{profileFixtureRunning=false;}
}

export function restoreRenpyProfile(id:unknown,profileId:unknown){
  return withSaveLock(id,async gameId=>{
    const parent=await profileFolder(gameId);
    const verified=await verifyStoredProfile(parent,profileId);
    const origin=verified.summary.origin;
    if(verified.summary.status!=="recorded"||(origin!=="local"&&origin!=="appdata"))return fail("Choose a verified backup with a recorded Game folder or Windows AppData origin.");
    if(isGameRunning(gameId,"custom"))return fail("Close the game before restoring.");
    const context=await saveContext(gameId);
    if(origin==="appdata"&&(context.report.saveDirectory.uncertain||context.report.saveDirectory.values.length!==1||context.report.partial))return fail("The current AppData location cannot be established safely.");
    const selected=context.locations.find(x=>x.id===origin);
    if(!selected||!selected.files)return fail("The recorded live save folder could not be located or is empty.");
    const choice=await dialog.showMessageBox({type:"warning",title:verified.summary.purpose==="persistent-only"?"Activate captured persistent profile":"Restore original save profile",message:"Restore "+verified.summary.id+" for "+context.title+"?",detail:(verified.summary.purpose==="persistent-only"?"This restores captured persistent data, including global preferences and progression, not just the gallery. Story save slots are not replaced. ":"")+"Close every instance of the game, including ones launched outside Hydra. Files in the backup will replace matching files at:\n"+selected.folder+"\n\nA verified safety backup of the current recognised saves will be created first. Newer files not present in the backup are retained. Other save locations are not changed. Game versions and persistent-data merging may affect the result. If interrupted, the safety backup remains available.",buttons:["Cancel","Continue with restore"],defaultId:0,cancelId:0,noLink:true});
    if(choice.response!==1)return fail("Restoration cancelled.");
    const assertIdle=async()=>{if(isGameRunning(gameId,"custom"))throw Error("Close the game before restoring.");await context.assertCurrent();};
    await assertIdle();
    const result=await restoreSaveProfile(parent,profileId,selected.folder,origin,assertIdle);
    return {ok:true as const,message:"Restored "+result.restored+" file(s). Safety backup: "+result.safetyId+". Other live files and locations were retained. Check your game before removing backups.",...result};
  });
}
export async function exportRenpyPlayableFixture(){
  if(!fixtureEnabled())return fail("Playable testing is only available in the isolated Windows test build.");
  try{
    const choice=await dialog.showOpenDialog({title:"Choose a separate Ren’Py projects folder for the QA demo",properties:["openDirectory","createDirectory"]});
    if(choice.canceled||choice.filePaths.length!==1)return fail("Export cancelled.");
    const folder=await exportPlayableFixture(choice.filePaths[0]);
    return {ok:true as const,message:"Playable test project exported to "+folder+". Open it in the official Ren’Py 8 SDK launcher. The SDK is not bundled.",folder};
  }catch(error){return fail(error instanceof Error?error.message:"Could not export demo project.");}
}

export function scanRenpyGalleryCompatibility(id:unknown){
  return withSaveLock(id,async gameId=>{
    const context=await saveContext(gameId);
    const fields=context.report.galleryFields.map(x=>x.name);
    const locations:(typeof context.locations[number]&{readable:boolean;trailingData:boolean;matchedFields:number;reason:string})[]=[];
    const reports: Partial<Record<"local"|"appdata", PersistentInspection>> = {};
    for(const location of context.locations.filter(x=>x.persistent)){
      try{
        const report=await inspectPersistentFile(location.folder,fields);
        reports[location.id] = report;
        const supported=report.stage==="complete"&&report.state?.structure==="persistent-state";
        locations.push({...location,readable:supported,trailingData:report.trailingData,matchedFields:report.state?.fields.length??0,reason:report.trailingData?"Additional data may contain integrity information; original bytes will be preserved.":supported?"Recognised persistent data; automatic unlock behaviour is not established.":"Unresolved persistent format; no automatic modification."});
      }catch{locations.push({...location,readable:false,trailingData:false,matchedFields:0,reason:"Could not inspect this persistent file."});}
    }
    await context.assertCurrent();
    const comparison = context.uncertain ? undefined : compareGalleryLocations(reports.local, reports.appdata);
    return {ok:true as const,locations,comparison,uncertain:context.uncertain,possibleBuiltIn:context.report.gallery.some(x=>x.kind==="unlock"&&x.mechanism==="menu"),message:locations.length?"Persistent profile capture available where the save location is verified. Automatic gallery unlocking has not been verified for this game.":"No standard persistent save file found. Launch the game and save progress first."};
  });
}
export function captureRenpyGalleryProfile(id:unknown,origin:unknown){
  return withSaveLock(id,async gameId=>{
    if(origin!=="local"&&origin!=="appdata")return fail("Choose a detected save location.");
    if(isGameRunning(gameId,"custom"))return fail("Close the game before capturing a profile.");
    const context=await saveContext(gameId);
    if(origin==="appdata"&&context.uncertain)return fail("The AppData location cannot be established safely.");
    const selected=context.locations.find(x=>x.id===origin&&x.persistent);
    if(!selected)return fail("No standard persistent file at this location.");
    const choice=await dialog.showMessageBox({type:"warning",title:"Capture current gallery progress",message:"Capture existing persistent progress for "+context.title+"?",detail:"Close all instances of the game. Hydra will copy the original persistent file and its recognised backup file, preserving their bytes. This captures current gallery progress, preferences and other persistent settings, not story save slots. It does not unlock any new entries. Location:\n"+selected.folder,buttons:["Cancel","Capture profile"],defaultId:0,cancelId:0,noLink:true});
    if(choice.response!==1)return fail("Capture cancelled.");
    const parent=await profileFolder(gameId);
    const assertIdle=async()=>{if(isGameRunning(gameId,"custom"))throw Error("Close the game before capturing a profile.");await context.assertCurrent();};
    const copy=await createSaveProfile(selected.folder,parent,assertIdle,origin,"persistent-only");
    await verifyStoredProfile(parent,copy.id);
    return {ok:true as const,copy,message:"Captured persistent profile "+copy.id+". Original files and story save slots were not changed."};
  });
}
