import { app, dialog } from "electron";
import { lstat, opendir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { Game, ItchInstalledRelease } from "@types";
import { verifiedReceipt } from "./zip-uninstall";
import { archiveSlug, legacyRootSlug, localVersionFromText, recoverLegacyRelease, captureRelease } from "./release-identity";
const within=(root:string,file:string)=>{const rel=path.relative(root,file);return rel!==""&&rel!==".."&&!rel.startsWith(".."+path.sep)&&!path.isAbsolute(rel);};
async function localText(root:string,file:string){
  try{
    const stat=await lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024)return;
    if(!within(root,await realpath(file)))return;
    return await readFile(file,"utf8");
  }catch{return;}
}
async function archiveNames(rootSlug:string,installedAt:number){
  const results:string[]=[];
  let inspected=0;
  async function scan(folder:string,children:boolean){
    if(inspected>=3000)return;
    try{
      const stat=await lstat(folder);
      if(!stat.isDirectory()||stat.isSymbolicLink())return;
      const dir=await opendir(folder);
      for await(const entry of dir){
        if(++inspected>3000)break;
        const file=path.join(folder,entry.name);
        if(children&&entry.isDirectory()&&/^game-[a-z0-9]{6}$/i.test(entry.name)){await scan(file,false);continue;}
        if(!entry.isFile()||!/\.(zip|rar|7z)$/i.test(entry.name)||archiveSlug(entry.name)!==rootSlug)continue;
        const info=await lstat(file);
        if(info.isFile()&&!info.isSymbolicLink()&&info.size>0&&Math.max(info.birthtimeMs,info.mtimeMs)<=installedAt+120000)results.push(entry.name);
      }
    }catch{}
  }
  const downloads=app.getPath("downloads");
  await scan(path.join(downloads,"Hydra itch downloads"),true);
  await scan(downloads,false);
  return results;
}
export async function recoverInstalledRelease(game:Game,rows:unknown):Promise<ItchInstalledRelease|undefined>{
  if(!game.executablePath)return;
  const receipt=await verifiedReceipt(game.executablePath);
  if(!receipt)return;
  if(receipt.archiveName){
    // A future receipt retains the exact archive filename, even after moving the installation.
    const original=receipt.archiveName.replace(/^download-/i,"");
    const release=captureRelease(original);
    if(release)return {...release,source:"recovered"};
  }
  const root=receipt.folder;
  const rootName=path.basename(root);
  const slug=legacyRootSlug(rootName);
  if(!slug)return;
  const names=[path.basename(receipt.executable)];
  const versions:string[]=[];
  let dir=path.dirname(receipt.executable);
  for(let depth=0;depth<8&&(dir===root||within(root,dir));depth++){
    if(dir!==root)names.push(path.basename(dir));
    for(const [name,renpy] of [["game/options.rpy",true],["game/version.txt",false],["version.txt",false]] as const){
      const text=await localText(root,path.join(dir,name));
      const version=text===undefined?undefined:localVersionFromText(text,renpy);
      if(version)versions.push(version);
    }
    if(dir===root)break;
    dir=path.dirname(dir);
  }
  const time=game.addedToLibraryAt?new Date(game.addedToLibraryAt).getTime():NaN;
  const archives=Number.isFinite(time)?await archiveNames(slug,time):[];
  if(receipt.archiveName)archives.push(receipt.archiveName);
  return recoverLegacyRelease(rootName,archives,names,versions,rows);
}
export async function chooseOriginalItchArchive(){
  const choice=await dialog.showOpenDialog({title:"Select the original archive you installed",properties:["openFile"],filters:[{name:"Game archives",extensions:["zip","rar","7z"]}]});
  if(choice.canceled||choice.filePaths.length!==1)return {ok:false,message:"No archive selected."};
  const file=choice.filePaths[0];
  try{
    const stat=await lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||!stat.size)return {ok:false,message:"Choose a regular game archive."};
    const filename=path.basename(file).replace(/^download-/i,"");
    const release=captureRelease(filename);
    if(!release)return {ok:false,message:"The archive name does not identify a reliable version. You can enter the version under advanced options.",filename};
    return {ok:true,message:"Installed version identified from the selected archive.",filename,release};
  }catch{return {ok:false,message:"Could not read the selected archive."};}
}
