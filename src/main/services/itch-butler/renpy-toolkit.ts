import { app, dialog, shell } from "electron";
import { copyRenpySave } from "./renpy-save-copy";
import path from "node:path";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { gamesSublevel, levelKeys } from "@main/level";
import { verifiedReceipt, managedZipTransfers, isZipUninstalling } from "./zip-uninstall";
import { samePath, inside } from "./zip-receipt";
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
    const root=path.dirname(receipt.executable);
    for(const folder of ["game","renpy"]){
      const candidate=path.join(root,folder),stat=await lstat(candidate).catch(()=>null);
      if(!stat?.isDirectory()||stat.isSymbolicLink()||!inside(receipt.folder,candidate)||!samePath(await realpath(candidate),candidate))return fail("A standard Ren’Py game layout was not detected.");
    }
    const report=await scanRenpySource(path.join(root,"game"));
    const current=await gamesSublevel.get(levelKeys.game("custom",id));
    const checked=await verifiedReceipt(receipt.executable);
    if(!current||current.isDeleted||!current.executablePath||!samePath(current.executablePath,receipt.executable)||checked?.token!==receipt.token)return fail("The installation changed during the scan. Try again.");
    return {ok:true as const,message:report.sources?"Source scan complete. Candidates are not verified in-game.":"No readable .rpy source files found. Compiled or archived code has not been inspected.",report};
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
