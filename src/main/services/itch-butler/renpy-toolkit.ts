import { findSaveLocations, createSaveProfile } from "./renpy-save-profile";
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
  return {locations,assertCurrent,title:game.title,uncertain:report.saveDirectory.uncertain||report.saveDirectory.values.length!==1||report.partial};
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
    if(location!=="local"&&location!=="appdata")return fail("Select a detected save location.");
    if(isGameRunning(gameId,"custom"))return fail("Close the game before copying saves.");
    const context=await saveContext(gameId);
    const selected=context.locations.find(x=>x.id===location);
    if(!selected||!selected.files)return fail("No recognised save files at that location.");
    const choice=await dialog.showMessageBox({type:"warning",title:"Create separate save profile",message:"Copy saves for "+context.title+"?",detail:"Close the game, including any instance started outside Hydra. Confirm that this is the correct save folder:\n"+selected.folder+"\n\nOnly recognised save and persistent files will be copied. The copy is not gallery-unlocked. Your original files will not be modified.",buttons:["Cancel","Create verified copy"],defaultId:0,cancelId:0,noLink:true});
    if(choice.response!==1)return fail("Profile creation cancelled.");
    const parent=await profileFolder(gameId);
    const assertIdle=async()=>{if(isGameRunning(gameId,"custom"))throw Error("Close the game before copying saves.");};
    await context.assertCurrent();await assertIdle();
    const profile=await createSaveProfile(selected.folder,parent,assertIdle);
    return {ok:true as const,profile,message:"Verified save profile created. Original save and persistent files were not changed."};
  });
}
