import { app } from "electron";
import { rm, lstat, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import type { ItchInstalledRelease } from "@types";
import { gamesSublevel, levelKeys } from "@main/level";
import { updateGameRecord } from "../game-record-updater";
import { isGameRunning } from "../game-running-state";
import { updateGameExecutablePath } from "@main/helpers/update-executable-path";
import { verifiedReceipt, forgetZipReceipt, managedZipTransfers, isZipUninstalling } from "./zip-uninstall";
import { inside, samePath } from "./zip-receipt";
import { compareVersions } from "./release-identity";
import { listingUrl } from "./listing-metadata";
import { preserveUpdateData } from "./update-save-data";

export type UpdateTarget={objectId:string;executable:string;token:string;installed:ItchInstalledRelease;url:string};
const fail=(message:string)=>({ok:false as const,message});
const key=(id:string)=>levelKeys.game("custom",id);
const sameRelease=(a:ItchInstalledRelease|undefined,b:ItchInstalledRelease)=>!!a&&a.family===b.family&&a.language===b.language&&compareVersions(a.version,b.version)===0;
export async function getUpdateTarget(id:unknown){
  if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))return fail("Invalid installed game.");
  const game=await gamesSublevel.get(key(id));
  if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!game.itchListing||!game.itchInstalledRelease||game.itchGameUpdate?.status!=="available")return fail("Check for a confirmed game update first.");
  if(game.itchUpdateCleanup)return fail("A previous update left files that require cleanup. Check Game details.");
  const url=listingUrl(game.itchListing.url);
  const receipt=await verifiedReceipt(game.executablePath);
  if(!url||!receipt)return fail("Hydra could not verify the original installation folder.");
  if(isGameRunning(id,"custom")||isZipUninstalling()||managedZipTransfers.size)return fail("Close the game and finish any file operations before updating.");
  try{const root=path.dirname(receipt.executable);for(const folder of ["renpy","game"]){const info=await lstat(path.join(root,folder));if(!info.isDirectory()||info.isSymbolicLink())throw Error("Unsupported layout");}}catch{return fail("Automatic replacement currently supports standard Ren’Py installations. This game has not been changed.");}
  const target:UpdateTarget={objectId:id,executable:receipt.executable,token:receipt.token,installed:game.itchInstalledRelease,url};
  return {ok:true as const,target,metadata:game.itchListing};
}
async function verifyTarget(target:UpdateTarget){
  const game=await gamesSublevel.get(key(target.objectId));
  if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!samePath(game.executablePath,target.executable)||listingUrl(game.itchListing?.url)!==target.url||!sameRelease(game.itchInstalledRelease,target.installed)||game.itchUpdateCleanup||isGameRunning(target.objectId,"custom"))throw Error("The original installation changed or is running. Update stopped.");
  const receipt=await verifiedReceipt(target.executable);
  if(!receipt||receipt.token!==target.token)throw Error("Original installation could not be verified.");
  const games=await gamesSublevel.values().all();
  if(games.some(g=>!g.isDeleted&&(g.objectId!==target.objectId||g.shop!=="custom")&&g.executablePath&&inside(receipt.folder,g.executablePath)))throw Error("Another game uses the original folder. Update stopped.");
  return {game,receipt};
}
export async function lockUpdate(target:UpdateTarget){
  const id="custom:"+target.objectId;
  if(isZipUninstalling()||managedZipTransfers.size)throw Error("Another game file operation is running.");
  managedZipTransfers.add(id);
  try{
    const {receipt}=await verifyTarget(target);
    return {parent:path.dirname(receipt.folder),executableName:path.basename(receipt.executable),unlock:()=>managedZipTransfers.delete(id)};
  }catch(error){managedZipTransfers.delete(id);throw error;}
}
export async function applyStagedUpdate(target:UpdateTarget,newExe:string,release:ItchInstalledRelease,signal:AbortSignal){
  const {receipt:old}=await verifyTarget(target);
  const staged=await verifiedReceipt(newExe);
  if(!staged||samePath(staged.folder,old.folder)||inside(old.folder,staged.folder)||inside(staged.folder,old.folder)||!samePath(path.dirname(staged.folder),path.dirname(old.folder)))throw Error("Staged installation could not be verified.");
  if(release.family!==target.installed.family||release.language!==target.installed.language||compareVersions(release.version,target.installed.version)<=0)throw Error("The downloaded release is not a matching newer version.");
  const data=await preserveUpdateData(old.folder,old.executable,staged.folder,staged.executable,signal);
  await verifyTarget(target);
  const backup=await data.backup(path.join(app.getPath("userData"),"itch-update-save-backups",target.objectId));
  await data.verify();
  signal.throwIfAborted();
  const cleanup={oldExecutable:old.executable,oldToken:old.token,newExecutable:staged.executable};
  let switched=false;
  const updated=await updateGameRecord(key(target.objectId),game=>{
    if(!game.executablePath||!samePath(game.executablePath,target.executable)||!sameRelease(game.itchInstalledRelease,target.installed)||game.itchUpdateCleanup||isGameRunning(target.objectId,"custom")||signal.aborted)return {};
    switched=true;
    return {...updateGameExecutablePath(game,staged.executable),itchInstalledRelease:release,itchGameUpdate:{status:"current",checkedAt:Date.now(),latestVersion:release.version,message:"Update installed."},itchUpdateCleanup:cleanup,installedSizeInBytes:null};
  });
  if(!switched||!updated)throw Error("The original library entry changed. Update stopped.");
  // The database now points to the verified new version. A crash before cleanup
  // leaves both folders intact rather than losing the only usable installation.
  try{
    if(isGameRunning(target.objectId,"custom"))throw Error("Game started during cleanup.");
    await data.verify();
    const fresh=await verifiedReceipt(old.executable);
    const current=await gamesSublevel.get(key(target.objectId));
    const games=await gamesSublevel.values().all();
    if(!fresh||fresh.token!==old.token||!current?.executablePath||!samePath(current.executablePath,staged.executable)||!await verifiedReceipt(staged.executable)||games.some(g=>!g.isDeleted&&g.executablePath&&inside(old.folder,g.executablePath)))throw Error("Old installation cleanup could not be verified.");
    await rm(old.folder,{recursive:true,force:false});
    await forgetZipReceipt(old.executable);
    await updateGameRecord(key(target.objectId),g=>g.itchUpdateCleanup?.oldToken===old.token?{itchUpdateCleanup:undefined}:{});
    return {ok:true as const,message:"Game updated. Local data preserved; old installation removed."+(backup?" Verified local-data backup: "+backup:""),title:updated.title,objectId:updated.objectId,cleanupPending:false};
  }catch{
    return {ok:true as const,message:"Game updated, but old installation cleanup needs attention. No further automatic deletion will occur."+(backup?" Local-data backup: "+backup:""),title:updated.title,objectId:updated.objectId,cleanupPending:true};
  }
}
export async function discardStagedUpdate(target:UpdateTarget,newExe:string){
  const receipt=await verifiedReceipt(newExe);
  if(!receipt||samePath(newExe,target.executable))return;
  const games=await gamesSublevel.values().all();
  if(games.some(g=>!g.isDeleted&&g.executablePath&&inside(receipt.folder,g.executablePath)))return;
  await rm(receipt.folder,{recursive:true,force:false});
  await forgetZipReceipt(newExe);
}
export async function removeUpdateDownload(file:string){
  // Only the per-job automatic archive is eligible for deletion, not previous
  // user downloads or arbitrary imported archives.
  const stat=await lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||!samePath(await realpath(file),file)||!/^game-[a-z0-9]{6}$/i.test(path.basename(path.dirname(file)))||!/^download-/i.test(path.basename(file)))return;
  await unlink(file);
}
