import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, realpath, readdir, copyFile, mkdtemp, writeFile, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { allowedRenpySave } from "./renpy-save-copy.ts";

const MAX_FILES=2000,MAX_BYTES=1024**3,MAX_FILE=128*1024**2;
const same=(a:string,b:string)=>path.relative(a,b)==="";
const inside=(root:string,child:string)=>{const rel=path.relative(root,child);return !!rel&&!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep);};
export function validSaveDirectory(name:string){
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/.test(name)&&!/[. ]$/.test(name)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
// Static evidence only. Dynamic, conflicting or explicitly disabled settings
// are not used to guess a path under AppData.
export function saveDirectoryEvidence(source:string){
  const values:string[]=[];let uncertain=false;
  for(const line of source.split(/\r?\n/)){
    if(!/^\s*(?:define\s+|\$\s*)?config\.save_directory\s*=/.test(line))continue;
    const match=/^\s*(?:define\s+|\$\s*)?config\.save_directory\s*=\s*(["'])([^"'\\]+)\1\s*(?:#.*)?$/.exec(line);
    if(match&&validSaveDirectory(match[2]))values.push(match[2]);
    else uncertain=true;
  }
  return {values:[...new Set(values)],uncertain};
}
async function checkedDir(dir:string){
  const s=await lstat(dir);
  if(!s.isDirectory()||s.isSymbolicLink()||!same(await realpath(dir),dir))throw Error("Unsafe save directory.");
}
async function optionalDir(dir:string){
  try{await checkedDir(dir);return true;}catch{return false;}
}
type SaveEntry={name:string;bytes:number;mtime:number};
async function snapshot(dir:string){
  await checkedDir(dir);
  const files:SaveEntry[]=[];let bytes=0,count=0;
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(++count>10000)throw Error("Save folder exceeds inspection limit.");
    if(!allowedRenpySave(entry.name))continue;
    const file=path.join(dir,entry.name),stat=await lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||!same(await realpath(file),file)||stat.size>MAX_FILE||stat.size<1)throw Error("Unsafe or oversized save file.");
    bytes+=stat.size;files.push({name:entry.name,bytes:stat.size,mtime:stat.mtimeMs});
    if(files.length>MAX_FILES||bytes>MAX_BYTES)throw Error("Save folder exceeds profile limits (2,000 files or 1 GiB).");
  }
  files.sort((a,b)=>a.name.localeCompare(b.name));
  return {files,bytes};
}
export type SaveLocation={id:"local"|"appdata";folder:string;files:number;bytes:number;persistent:boolean};
export async function findSaveLocations(gameFolder:string,appData:string,evidence:{values:string[];uncertain:boolean}){
  const game=await realpath(gameFolder),appRoot=await realpath(appData);
  await checkedDir(game);
  const locations:SaveLocation[]=[];
  const candidates:{id:SaveLocation["id"];folder:string}[]=[{id:"local",folder:path.join(game,"saves")}];
  if(!evidence.uncertain&&evidence.values.length===1&&validSaveDirectory(evidence.values[0])){
    const renpy=path.join(appRoot,"RenPy");
    if(await optionalDir(renpy))candidates.push({id:"appdata",folder:path.join(renpy,evidence.values[0])});
  }
  for(const candidate of candidates){
    if(!await optionalDir(candidate.folder))continue;
    const {files,bytes}=await snapshot(candidate.folder);
    locations.push({...candidate,files:files.length,bytes,persistent:files.some(f=>/^persistent$/i.test(f.name))});
  }
  return locations;
}
async function digest(file:string){
  const h=createHash("sha256");
  for await(const chunk of createReadStream(file))h.update(chunk);
  return h.digest("hex");
}
export async function createSaveProfile(source:string,parent:string,assertIdle:()=>Promise<void>=async()=>{}){
  await checkedDir(source);await checkedDir(parent);
  if(same(source,parent)||inside(source,parent)||inside(parent,source))throw Error("Profile and save folders must be separate.");
  const before=await snapshot(source);
  if(!before.files.length)throw Error("No recognised save files found. Create a save in the game first.");
  const free=await statfs(parent);
  if(before.bytes>free.bavail*free.bsize)throw Error("Not enough free disk space.");
  await assertIdle();
  const folder=await mkdtemp(path.join(parent,"profile-"));
  try{
    const entries:{name:string;bytes:number;sha256:string}[]=[];
    for(const f of before.files){
      await assertIdle();await checkedDir(source);
      const from=path.join(source,f.name),to=path.join(folder,f.name);
      const stat=await lstat(from);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==f.bytes||stat.mtimeMs!==f.mtime||!same(await realpath(from),from))throw Error("Save changed during copy.");
      await copyFile(from,to,constants.COPYFILE_EXCL);
      const [a,b]=await Promise.all([digest(from),digest(to)]);
      if(a!==b)throw Error("Save verification failed.");
      entries.push({name:f.name,bytes:f.bytes,sha256:b});
    }
    await assertIdle();
    if(JSON.stringify(await snapshot(source))!==JSON.stringify(before))throw Error("Save folder changed during copy.");
    for(const f of entries){
      if(await digest(path.join(source,f.name))!==f.sha256)throw Error("Original save changed during verification.");
    }
    await assertIdle();
    await writeFile(path.join(folder,"manifest.json"),JSON.stringify({version:1,kind:"original-copy",createdAt:new Date().toISOString(),entries},null,2),{flag:"wx"});
    return {id:path.basename(folder),files:entries.length,bytes:before.bytes};
  }catch(error){await rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
}
