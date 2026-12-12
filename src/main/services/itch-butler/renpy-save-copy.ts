import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, realpath, rm, statfs, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_BYTES=128*1024*1024;
const same=(a:string,b:string)=>path.relative(a,b)==="";
export const allowedRenpySave=(name:string)=>/^[^\\/:*?"<>|\x00-\x1f]{1,180}\.save$/i.test(name)||/^persistent(?:\.bak)?$/i.test(name);
async function digest(file:string){
  const hash=createHash("sha256");
  for await(const part of createReadStream(file))hash.update(part);
  return hash.digest("hex");
}
export async function copyRenpySave(source:string,parent:string){
  const name=path.basename(source);
  if(!allowedRenpySave(name))throw Error("Select a Ren’Py .save or persistent file.");
  const original=await lstat(source);
  if(!original.isFile()||original.isSymbolicLink()||original.size<1||original.size>MAX_BYTES)throw Error("Save must be a regular file between 1 byte and 128 MiB.");
  const canonicalSource=await realpath(source);
  if(!same(source,canonicalSource))throw Error("Linked save paths are not supported.");
  await mkdir(parent,{recursive:true});
  const rootInfo=await lstat(parent);
  if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink()||!same(await realpath(parent),parent))throw Error("Unsafe profile storage folder.");
  const capacity=await statfs(parent);
  if(original.size>capacity.bavail*capacity.bsize)throw Error("Not enough space for the save copy.");
  const folder=await mkdtemp(path.join(parent,"original-"));
  try{
    const output=path.join(folder,name);
    await copyFile(source,output,constants.COPYFILE_EXCL);
    const [a,b]=await Promise.all([digest(source),digest(output)]);
    const after=await lstat(source);
    if(a!==b||after.size!==original.size||after.mtimeMs!==original.mtimeMs||after.isSymbolicLink())throw Error("Save changed during import. Close the game and retry.");
    await writeFile(path.join(folder,"manifest.json"),JSON.stringify({version:1,kind:"original-copy",origin:"manual",createdAt:new Date().toISOString(),entries:[{name,bytes:original.size,sha256:b}]},null,2),{flag:"wx"});
    return {name,bytes:original.size,sha256:b};
  }catch(error){await rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
}
