import { lstat, realpath, opendir } from "node:fs/promises";
import path from "node:path";
const same=(a:string,b:string)=>path.relative(a,b)==="";
const within=(root:string,file:string)=>{const rel=path.relative(root,file);return rel===""||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));};
async function safeDir(root:string,file:string){
  if(!within(root,file))return false;
  try{const s=await lstat(file);return s.isDirectory()&&!s.isSymbolicLink()&&same(await realpath(file),file);}catch{return false;}
}
const scriptSearchLimited = {
  ok: false,
  reason: "limited",
  message: "Ren’Py script search limit reached. Hydra could not verify the game layout.",
} as const;

async function layout(root:string,folder:string){
  if(!await safeDir(root,folder))return null;
  const game=path.join(folder,"game");
  if(!await safeDir(root,game))return null;
  if(await safeDir(root,path.join(folder,"renpy")))return {ok:true as const,folder:game,evidence:"Ren’Py runtime and game folder"};
  let count=0,depthLimited=false;
  const pending=[{dir:game,depth:0}];
  while(pending.length){
    const {dir,depth}=pending.pop()!;
    if(!await safeDir(root,dir))continue;
    for await(const entry of await opendir(dir)){
      if(++count>1000)return scriptSearchLimited;
      const full=path.join(dir,entry.name);
      if(entry.isSymbolicLink())continue;
      if(entry.isFile()&&/\.rpyc?$/i.test(entry.name)){
        const s=await lstat(full);
        if(s.isFile()&&!s.isSymbolicLink()&&same(await realpath(full),full))return {ok:true as const,folder:game,evidence:"Ren’Py script files"};
      }
      if(!entry.isDirectory()||/^(?:saves?|cache|images|audio|screenshots|tl)$/i.test(entry.name))continue;
      if(depth>=3){depthLimited=true;continue;}
      pending.push({dir:full,depth:depth+1});
    }
  }
  return depthLimited ? scriptSearchLimited : null;
}
export async function locateRenpyGame(installation:string,executable:string){
  const root=await realpath(installation);
  if(!await safeDir(root,root)||!within(root,executable)||!same(await realpath(executable),executable))throw Error("Unsafe installation paths.");
  let folder=path.dirname(executable);
  while(within(root,folder)){
    const candidate=await layout(root,folder);
    if(candidate)return candidate;
    if(same(folder,root))break;
    folder=path.dirname(folder);
  }
  const pending=[{dir:root,depth:0}];
  const found:{folder:string;evidence:string}[]=[];
  let visited=0,limited=false;
  while(pending.length){
    const {dir,depth}=pending.pop()!;
    if(!await safeDir(root,dir))continue;
    const candidate=await layout(root,dir);
    if(candidate){
      if(!candidate.ok)return candidate;
      found.push(candidate);
      if(found.length>1)return {ok:false as const,reason:"ambiguous" as const,message:"Multiple Ren’Py game folders were found. Hydra cannot identify which belongs to this executable."};
      continue;
    }
    for await(const entry of await opendir(dir)){
      if(++visited>10000)return {ok:false as const,reason:"limited" as const,message:"Installation search limit reached; no unambiguous Ren’Py layout could be verified."};
      if(!entry.isDirectory()||entry.isSymbolicLink()||/^(?:game|renpy|lib|saves?|cache|images|audio|screenshots|tl)$/i.test(entry.name))continue;
      if(depth>=8){limited=true;continue;}
      pending.push({dir:path.join(dir,entry.name),depth:depth+1});
    }
  }
  if(limited)return {ok:false as const,reason:"limited" as const,message:"Installation nesting exceeds the search limit; no unambiguous Ren’Py layout could be verified."};
  return found.length===1?{ok:true as const,...found[0]}:{ok:false as const,reason:"unknown" as const,message:"No Ren’Py game folder was detected inside this installation. The game may use a different engine or a packed/custom layout."};
}
