import { createHash } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, statfs, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { planZipTransfer } from "./zip-transfer-files.ts";

export const isSavePath=(relative:string)=>{
  const parts=relative.toLowerCase().split(/[\\/]/);
  const file=parts.at(-1)??"";
  return parts.some(part=>/^(?:saves?|savedgames|savegames|savefiles|userdata|user_data|profiles?|save_data|savedata|persistent|screenshots)$/.test(part))||
    /\.(?:save|sav|rpgsave|rvdata2|rxdata|lsd|sol|savegame|ess)$/.test(file)||/^(?:persistent|persistent\.bak|global\.rpgsave)$/.test(file);
};
// Only common program/asset formats in a recognised Ren'Py package are treated
// as replaceable. All other local files are preserved or cause a safe refusal.
export const isRenpyProgramFile=(relative:string)=>{
  if(isSavePath(relative))return false;
  const parts=relative.toLowerCase().split(/[\\/]/);
  const file=parts.at(-1)??"";
  if(parts[0]==="renpy"||parts[0]==="lib")return /\.(?:py|pyc|pyo|rpy|rpyc|dll|pyd|exe|so|dylib|zip|pem|png|ttf|otf|ico|html|css|js)$/.test(file);
  if(parts[0]==="game")return /\.(?:rpy|rpyc|rpa|rpym|rpymc|png|jpg|jpeg|webp|gif|avif|ogg|opus|mp3|wav|flac|mp4|webm|mkv|ttf|otf|ico|svg)$/.test(file);
  return parts.length===1&&/\.(?:exe|py|sh|dll|ico)$/.test(file);
};
const regularDir=async(p:string)=>{try{const s=await lstat(p);return s.isDirectory()&&!s.isSymbolicLink();}catch{return false;}};
const sha=async(file:string)=>{const hash=createHash("sha256");for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest("hex");};
const exists=async(file:string)=>{try{return await lstat(file);}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return undefined;throw error;}};
const within=(root:string,file:string)=>{const rel=path.relative(root,file);return rel===""||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));};
async function configSaveDirectory(game:string){
  const file=path.join(game,"game","options.rpy");
  try{
    const info=await lstat(file);
    if(!info.isFile()||info.isSymbolicLink()||info.size>256*1024)return undefined;
    const source=await readFile(file,"utf8");
    const assignments=[...source.matchAll(/^\s*(?:define\s+)?config\.save_directory\s*=\s*(.*?)\s*(?:#.*)?$/gm)];
    if(!assignments.length)return undefined;
    if(assignments.length!==1)return null;
    const value=/^["']([a-zA-Z0-9._ -]{1,120})["']$/.exec(assignments[0][1])?.[1];
    return value??null;
  }catch{return undefined;}
}
export async function preserveUpdateData(oldRoot:string,oldExe:string,newRoot:string,newExe:string,signal:AbortSignal){
  // Windows temp and user paths can use an 8.3 alias or a redirected ancestor.
  // Compare canonical roots to canonical children, without permitting links
  // inside either installation or a linked installation root.
  for(const root of [oldRoot,newRoot]){
    const info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink())throw Error("Unsafe installation root.");
  }
  for(const exe of [oldExe,newExe]){
    const info=await lstat(exe);
    if(!info.isFile()||info.isSymbolicLink())throw Error("Unsafe game executable.");
  }
  [oldRoot,oldExe,newRoot,newExe]=await Promise.all([realpath(oldRoot),realpath(oldExe),realpath(newRoot),realpath(newExe)]);
  if(oldRoot===newRoot||within(oldRoot,newRoot)||within(newRoot,oldRoot))throw Error("Installations must be separate.");
  const oldGame=path.dirname(oldExe),newGame=path.dirname(newExe);
  if(!within(oldRoot,oldGame)||!within(newRoot,newGame))throw Error("Installation layout could not be verified.");
  const renpy=await regularDir(path.join(oldGame,"renpy"))&&await regularDir(path.join(oldGame,"game"))&&await regularDir(path.join(newGame,"renpy"))&&await regularDir(path.join(newGame,"game"));
  // Generic games may write arbitrary data. Until a per-game save layout is
  // known, refuse to replace their installation instead of guessing.
  if(!renpy)throw Error("Automatic replacement currently supports standard Ren'Py installations only. Existing game and saves are unchanged.");
  const [oldSaveDir,newSaveDir]=await Promise.all([configSaveDirectory(oldGame),configSaveDirectory(newGame)]);
  if(oldSaveDir===null||newSaveDir===null||(oldSaveDir!==undefined||newSaveDir!==undefined)&&oldSaveDir!==newSaveDir)throw Error("The save directory changed or could not be safely interpreted. Existing game and saves are unchanged.");
  const plan=await planZipTransfer(oldRoot,signal);
  await planZipTransfer(newRoot,signal); // reject links in either tree
  const preserve:{source:string;target:string;size:number;replace:boolean;mtime?:number;digest?:string}[]=[];
  for(const f of plan.files){
    signal.throwIfAborted();
    const source=path.join(oldRoot,f.relativePath);
    if(/^\.hydra-itch-install-[0-9a-f-]{36}$/i.test(f.relativePath))continue;
    const inGame=within(oldGame,source);
    const rel=inGame?path.relative(oldGame,source):f.relativePath;
    const target=path.join(inGame?newGame:newRoot,rel);
    if(!within(newRoot,target))throw Error("Unsafe local data path.");
    if(path.relative(target,newExe)==="") {if(inGame&&isRenpyProgramFile(rel))continue;throw Error("A local data path conflicts with the new executable.");}
    const previous=await exists(target);
    if(previous&&(!previous.isFile()||previous.isSymbolicLink()))throw Error("A local data path conflicts with the new release.");
    const save=isSavePath(rel);
    if(inGame&&!save&&isRenpyProgramFile(rel))continue;
    if(previous&&!save){
      if(previous.size===f.size&&await sha(source)===await sha(target))continue;
      throw Error("An unrecognised local data file conflicts with the update. Existing game and saves are unchanged.");
    }
    preserve.push({source,target,size:f.size,replace:!!previous});
  }
  const bytes=preserve.reduce((sum,f)=>sum+f.size,0);
  const space=await statfs(newRoot);
  if(bytes>space.bavail*space.bsize)throw Error("Not enough free disk space to preserve local data.");
  for(const file of preserve){
    signal.throwIfAborted();
    const before=await lstat(file.source);
    if(!before.isFile()||before.isSymbolicLink()||before.size!==file.size||!within(oldRoot,await realpath(file.source)))throw Error("Local save data changed during the update.");
    await mkdir(path.dirname(file.target),{recursive:true});
    if(!within(newRoot,await realpath(path.dirname(file.target))))throw Error("Unsafe save destination.");
    await copyFile(file.source,file.target);
    const after=await lstat(file.source);
    file.mtime=after.mtimeMs;file.digest=await sha(file.source);
    if(after.mtimeMs!==before.mtimeMs||after.size!==before.size||file.digest!==await sha(file.target))throw Error("Could not verify copied local data.");
  }
  signal.throwIfAborted();
  return {preserved:preserve.length,backup:async(parent:string)=>{
    // Save a separate, verified copy of migrated local data before the old game is removed.
    // Never retain a second full game installation. Unknown save layouts remain unsupported.
    signal.throwIfAborted();
    if(preserve.length>10000||bytes>1024**3)throw Error("Local data exceeds the beta backup limit (1 GiB or 10,000 files). Back up the game manually; automatic replacement was stopped.");
    const requested=path.resolve(parent);
    if(within(oldRoot,requested)||within(newRoot,requested)||within(requested,oldRoot)||within(requested,newRoot))throw Error("Save backup folder overlaps a game installation.");
    await mkdir(parent,{recursive:true});
    const info=await lstat(parent);
    if(!info.isDirectory()||info.isSymbolicLink())throw Error("Unsafe save backup folder.");
    const root=await realpath(parent);
    if(within(oldRoot,root)||within(newRoot,root)||within(root,oldRoot)||within(root,newRoot))throw Error("Save backup folder overlaps a game installation.");
    const capacity=await statfs(root);
    if(bytes>capacity.bavail*capacity.bsize)throw Error("Not enough space for the local save backup.");
    const folder=await mkdtemp(path.join(root,"update-"));
    try{
      const entries=[] as {original:string;file:string;sha256:string;bytes:number}[];
      for(const file of preserve){
        signal.throwIfAborted();
        const rel=path.relative(oldRoot,file.source),dst=path.join(folder,"files",rel);
        if(!within(folder,dst)||!file.digest)throw Error("Unsafe save backup path.");
        const current=await lstat(file.source);
        if(!current.isFile()||current.isSymbolicLink()||current.size!==file.size||current.mtimeMs!==file.mtime||!within(oldRoot,await realpath(file.source)))throw Error("Local data changed before backup.");
        await mkdir(path.dirname(dst),{recursive:true});
        await copyFile(file.source,dst,constants.COPYFILE_EXCL);
        if(await sha(dst)!==file.digest||await sha(file.source)!==file.digest)throw Error("Save backup verification failed.");
        entries.push({original:rel,file:path.relative(folder,dst),sha256:file.digest,bytes:file.size});
      }
      await writeFile(path.join(folder,"manifest.json"),JSON.stringify({version:1,createdAt:new Date().toISOString(),entries},null,2),{flag:"wx"});
      signal.throwIfAborted();
      return folder;
    }catch(error){await rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
  },verify:async()=>{
    const latest=await planZipTransfer(oldRoot,signal);
    const names=plan.files.map(f=>f.relativePath+":"+f.size).sort();
    if(JSON.stringify(names)!==JSON.stringify(latest.files.map(f=>f.relativePath+":"+f.size).sort()))throw Error("Original installation changed during update.");
    for(const file of preserve){const info=await lstat(file.source);if(info.mtimeMs!==file.mtime||await sha(file.source)!==file.digest||await sha(file.target)!==file.digest)throw Error("Local data changed during update.");}
  }};
}
