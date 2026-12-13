import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, realpath, readdir, copyFile, mkdtemp, writeFile, readFile, rm, statfs, rename } from "node:fs/promises";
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
export type ProfilePurpose="full"|"persistent-only";
const isPersistent=(name:string)=>/^persistent(?:\.bak)?$/i.test(name);
export async function createSaveProfile(source:string,parent:string,assertIdle:()=>Promise<void>=async()=>{},origin:ProfileOrigin="unknown",purpose:ProfilePurpose="full"){
  await checkedDir(source);await checkedDir(parent);
  if(same(source,parent)||inside(source,parent)||inside(parent,source))throw Error("Profile and save folders must be separate.");
  const before=await snapshot(source);
  const selected=purpose==="persistent-only"?before.files.filter(f=>isPersistent(f.name)):before.files;
  if(purpose==="persistent-only"&&!selected.some(f=>f.name==="persistent"))throw Error("No standard persistent file to capture.");
  const selectedBytes=selected.reduce((sum,f)=>sum+f.bytes,0);
  if(!selected.length)throw Error("No recognised save files found. Create a save in the game first.");
  const free=await statfs(parent);
  if(selectedBytes>free.bavail*free.bsize)throw Error("Not enough free disk space.");
  await assertIdle();
  const folder=await mkdtemp(path.join(parent,"profile-"));
  try{
    const entries:{name:string;bytes:number;sha256:string}[]=[];
    for(const f of selected){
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
    await writeFile(path.join(folder,"manifest.json"),JSON.stringify({version:1,kind:"original-copy",origin,purpose,createdAt:new Date().toISOString(),entries},null,2),{flag:"wx"});
    return {id:path.basename(folder),files:entries.length,bytes:selectedBytes};
  }catch(error){await rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
}

export type ProfileOrigin="local"|"appdata"|"manual"|"unknown";
export type SavedProfile={id:string;origin:ProfileOrigin;createdAt:string;files:number;bytes:number;persistent:boolean;purpose?:ProfilePurpose;status:"recorded"|"legacy-import"|"needs-attention"};
const profileId=/^(?:profile|original)-[A-Za-z0-9]{6}$/;
export async function checkedProfileFolder(parent:string,id:unknown){
  if(typeof id!=="string"||!profileId.test(id))throw Error("Invalid saved profile.");
  await checkedDir(parent);
  const folder=path.join(parent,id);
  await checkedDir(folder);
  return folder;
}
async function readProfileManifest(folder:string){
  const file=path.join(folder,"manifest.json"),stat=await lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2*1024**2||!same(await realpath(file),file))throw Error("Invalid profile manifest.");
  const m=JSON.parse(await readFile(file,"utf8")) as {version?:unknown;kind?:unknown;origin?:unknown;purpose?:unknown;createdAt?:unknown;entries?:unknown};
  if(m.version!==1||m.kind!=="original-copy"||typeof m.createdAt!=="string"||!Number.isFinite(Date.parse(m.createdAt))||!Array.isArray(m.entries)||m.entries.length>MAX_FILES||!m.entries.length)throw Error("Invalid profile manifest.");
  const entries=m.entries as {name:string;bytes:number;sha256:string}[];
  const names=new Set<string>();
  for(const e of entries){
    if(!e||typeof e.name!=="string"||!allowedRenpySave(e.name)||names.has(e.name.toLowerCase())||!Number.isSafeInteger(e.bytes)||e.bytes<1||e.bytes>MAX_FILE||typeof e.sha256!=="string"||!/^[a-f0-9]{64}$/.test(e.sha256))throw Error("Invalid profile entry.");
    names.add(e.name.toLowerCase());
  }
  const origin:ProfileOrigin=m.origin==="local"||m.origin==="appdata"||m.origin==="manual"?m.origin:"unknown";
  if(m.purpose!==undefined&&m.purpose!=="full"&&m.purpose!=="persistent-only")throw Error("Invalid profile purpose.");
  const purpose:ProfilePurpose=m.purpose==="persistent-only"?"persistent-only":"full";
  if(purpose==="persistent-only"&&(!entries.some(e=>e.name==="persistent")||entries.some(e=>!isPersistent(e.name))))throw Error("Invalid persistent-only profile.");
  return {origin,purpose,createdAt:m.createdAt,entries};
}
async function describeProfile(parent:string,id:string):Promise<SavedProfile>{
  const folder=await checkedProfileFolder(parent,id),stat=await lstat(folder);
  const s=await snapshot(folder);
  const basic={id,files:s.files.length,bytes:s.bytes,persistent:s.files.some(f=>/^persistent$/i.test(f.name)),createdAt:stat.birthtime.toISOString()};
  try{
    const m=await readProfileManifest(folder);
    const matches=m.entries.length===s.files.length&&m.entries.every(e=>s.files.some(f=>f.name===e.name&&f.bytes===e.bytes));
    return {...basic,origin:m.origin,purpose:m.purpose,createdAt:m.createdAt,status:matches?"recorded":"needs-attention"};
  }catch(error){
    const missing=(error as NodeJS.ErrnoException).code==="ENOENT";
    return {...basic,origin:id.startsWith("original-")?"manual":"unknown",status:missing&&id.startsWith("original-")&&s.files.length===1?"legacy-import":"needs-attention"};
  }
}
export async function listSaveProfiles(parent:string){
  await checkedDir(parent);
  const entries=await readdir(parent,{withFileTypes:true});
  const profiles:SavedProfile[]=[];let skipped=0;
  for(const entry of entries){
    if(!profileId.test(entry.name))continue;
    if(profiles.length>=2000){skipped++;continue;}
    if(!entry.isDirectory()||entry.isSymbolicLink()){skipped++;continue;}
    try{profiles.push(await describeProfile(parent,entry.name));}
    catch{skipped++;}
  }
  profiles.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.id.localeCompare(b.id));
  return {profiles,skipped};
}
export async function verifyStoredProfile(parent:string,id:unknown){
  const folder=await checkedProfileFolder(parent,id);
  const summary=await describeProfile(parent,path.basename(folder));
  if(summary.status==="needs-attention")throw Error("Profile files do not match the recorded manifest.");
  if(summary.status==="recorded"){
    const m=await readProfileManifest(folder);
    for(const e of m.entries){
      const file=path.join(folder,e.name);
      const stat=await lstat(file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==e.bytes||!same(await realpath(file),file)||await digest(file)!==e.sha256)throw Error("Profile checksum mismatch.");
    }
  }
  return {folder,summary};
}

// Restore only files listed in a verified backup. Unlisted live files are
// retained. Every replacement is staged on the destination filesystem first.
export async function restoreSaveProfile(parent:string,id:unknown,destination:string,origin:"local"|"appdata",assertIdle:()=>Promise<void>=async()=>{}){
  const {folder,summary}=await verifyStoredProfile(parent,id);
  if(summary.status!=="recorded"||summary.origin!==origin)throw Error("Restore requires a verified backup with a matching recorded save location.");
  await checkedDir(destination);
  if(same(parent,destination)||inside(parent,destination)||inside(destination,parent))throw Error("Backup and live folders must be separate.");
  const manifest=await readProfileManifest(folder);
  const before=await snapshot(destination);
  if(!before.files.length)throw Error("No existing recognised saves to back up. Automatic restoration requires an existing save folder.");
  const byName=new Map(before.files.map(f=>[f.name.toLowerCase(),f]));
  for(const entry of manifest.entries){
    const existing=byName.get(entry.name.toLowerCase());
    if(existing&&existing.name!==entry.name)throw Error("Save filename case conflict.");
  }
  const total=manifest.entries.reduce((sum,e)=>sum+e.bytes,0);
  if(total>MAX_BYTES)throw Error("Restore exceeds profile limits.");
  const free=await statfs(destination);
  if(total>free.bavail*free.bsize)throw Error("Not enough disk space for staged restore.");
  await assertIdle();
  const safety=await createSaveProfile(destination,parent,assertIdle,origin);
  const safetyFolder=(await verifyStoredProfile(parent,safety.id)).folder;
  const safetyManifest=await readProfileManifest(safetyFolder);
  const oldHashes=new Map(safetyManifest.entries.map(e=>[e.name,e.sha256]));
  const staged=await mkdtemp(path.join(destination,"hydra-restore-"));
  let replaced=0;
  try{
    for(const e of manifest.entries){
      await assertIdle();await checkedDir(destination);await checkedDir(staged);
      const output=path.join(staged,e.name);
      await copyFile(path.join(folder,e.name),output,constants.COPYFILE_EXCL);
      if(await digest(output)!==e.sha256)throw Error("Staged copy checksum mismatch.");
    }
    await verifyStoredProfile(parent,id);
    await assertIdle();
    if(JSON.stringify(await snapshot(destination))!==JSON.stringify(before))throw Error("Live save folder changed during preparation.");
    for(const e of safetyManifest.entries)if(await digest(path.join(destination,e.name))!==e.sha256)throw Error("Live save changed during preparation.");
    for(const e of manifest.entries){
      await assertIdle();await checkedDir(destination);await checkedDir(staged);
      const target=path.join(destination,e.name),previous=oldHashes.get(e.name);
      if(previous){
        const stat=await lstat(target);
        if(!stat.isFile()||stat.isSymbolicLink()||!same(await realpath(target),target)||await digest(target)!==previous)throw Error("Live save changed during restore.");
      }else{
        try{await lstat(target);throw Error("New live save appeared during restore.");}
        catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
      }
      await rename(path.join(staged,e.name),target);
      replaced++;
      if(await digest(target)!==e.sha256)throw Error("Restored file checksum mismatch.");
    }
    await assertIdle();
    await verifyStoredProfile(parent,id);
    return {restored:replaced,safetyId:safety.id};
  }catch(error){
    throw Error("Restore stopped after "+replaced+" file(s). Safety backup retained: "+safety.id+". "+(error instanceof Error?error.message:"Restore failed.")+" Close the game and restore the safety backup if needed.");
  }finally{
    // Only remove our own staging folder; never remove live files or backups.
    await checkedDir(destination);await checkedDir(staged);await rm(staged,{recursive:true,force:true});
  }
}
