import { lstat, realpath, readdir, open } from "node:fs/promises";
import path from "node:path";

export type CheatCandidate={code:string;file:string;line:number;purpose:"cheat"|"gallery";reason:string};
export type GalleryReference={file:string;line:number;kind:"gallery"|"replay"|"unlock"};
export type RenpySourceReport={sources:number;compiled:number;archives:number;partial:boolean;cheats:CheatCandidate[];gallery:GalleryReference[]};
const MAX_SOURCE=2*1024*1024,MAX_TOTAL=32*1024*1024,MAX_FILES=1000,MAX_ENTRIES=20000,MAX_RESULTS=100;
const same=(a:string,b:string)=>path.relative(a,b)==="";
const codePattern=/^(?:[A-Za-z0-9][A-Za-z0-9 _!?.@#$%+-]{1,79})$/;
const identifier="[A-Za-z_][A-Za-z0-9_.]*";
// Do not decode Python escape sequences, execute scripts or unpickle compiled data.
const comparisons=new RegExp("\\b("+identifier+")\\s*==\\s*([\"'])([^\"'\\\\\\r\\n]{2,80})\\2|([\"'])([^\"'\\\\\\r\\n]{2,80})\\4\\s*==\\s*("+identifier+")","g");
const explicitCheat=/(?:cheat_?code|cheat_?input|cheat_?password|cheat_?answer|cheat_?key|gallery_?(?:unlock_?)?code|unlock_?gallery_?code)/i;
const genericInput=/^(?:code|entered_?code|input_?code|user_?code|secret_?code|answer|entered_?text|user_?input)$/i;
const galleryUnlock=/(?:unlock[_ ]?(?:all[_ ]?)?galler(?:y|ies)|galler(?:y|ies)[_ ]?unlock|galler(?:y|ies)[_ ]?code)/i;
const codeContext=/(?:cheat[_ ]?code|cheat[_ ]?menu|enter[_ ]?(?:a[_ ]?)?cheat|unlock[_ ]?(?:all[_ ]?)?gallery|gallery[_ ]?code)/i;
function withoutComment(line:string){
  let quote="",escape=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(escape){escape=false;continue;}
    if(quote){if(ch==="\\")escape=true;else if(ch===quote)quote="";continue;}
    if(ch==="#" )return line.slice(0,i);
    if(ch==="\""||ch==="'")quote=ch;
  }
  return line;
}
export function scanRenpyText(source:string,file:string){
  const cheats:CheatCandidate[]=[],gallery:GalleryReference[]=[];
  const lines=source.split(/\r?\n/).map(withoutComment);
  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    if(!line.trim())continue;
    // Context is evidence, not proof that a code is active in the installed build.
    const context=lines.slice(Math.max(0,index-6),Math.min(lines.length,index+5)).join("\n");
    const galleryContext=galleryUnlock.test(file+" "+context);
    const cheatContext=codeContext.test(file+" "+context);
    for(const m of line.matchAll(comparisons)){
      const variable=m[1]??m[6],code=m[3]??m[5];
      if(!codePattern.test(code)||/^(?:true|false|none|null|password|cheatcode|yourcode)$/i.test(code))continue;
      const explicit=explicitCheat.test(variable);
      if(!explicit&&!(genericInput.test(variable)&&cheatContext))continue;
      // Payment, authentication and access-control strings are not game cheat codes.
      if(/(?:patreon|subscriber|subscription|purchase|payment|premium|license|licence|auth|api[_ ]?key|token|password|supporter|donat|entitlement|dlc)/i.test(variable+" "+file+" "+context))continue;
      cheats.push({code,file,line:index+1,purpose:galleryContext?"gallery":"cheat",reason:explicit?"Explicit cheat/gallery code comparison":"Code comparison in a cheat/gallery context"});
      if(cheats.length>=MAX_RESULTS)break;
    }
    if(gallery.length<MAX_RESULTS){
      const kind=galleryUnlock.test(line)?"unlock":/\bReplay\s*\(|\brenpy\.replay\s*\(/i.test(line)?"replay":/\bGallery\s*\(|\b(?:screen|label)\s+\w*gallery\w*\b|\bpersistent\.\w*gallery\w*/i.test(line)?"gallery":undefined;
      if(kind)gallery.push({file,line:index+1,kind});
    }
    if(cheats.length>=MAX_RESULTS&&gallery.length>=MAX_RESULTS)break;
  }
  return {cheats:cheats.slice(0,MAX_RESULTS),gallery};
}
async function readBounded(file:string,size:number){
  const handle=await open(file,"r");
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size!==size||size>MAX_SOURCE)return undefined;
    const buffer=Buffer.alloc(size);
    let offset=0;
    while(offset<size){const result=await handle.read(buffer,offset,size-offset,offset);if(!result.bytesRead)return undefined;offset+=result.bytesRead;}
    const after=await handle.stat();
    if(after.size!==size||after.mtimeMs!==info.mtimeMs||buffer.includes(0))return undefined;
    return buffer.toString("utf8");
  }finally{await handle.close();}
}
export async function scanRenpySource(root:string):Promise<RenpySourceReport>{
  const info=await lstat(root);
  if(!info.isDirectory()||info.isSymbolicLink())throw Error("Unsafe game source folder.");
  const canonical=await realpath(root);
  const report:RenpySourceReport={sources:0,compiled:0,archives:0,partial:false,cheats:[],gallery:[]};
  let visited=0,total=0;
  const pending=[canonical],seen=new Set<string>();
  while(pending.length){
    const dir=pending.pop()!;
    if(!same(await realpath(dir),dir)){report.partial=true;continue;}
    for(const entry of await readdir(dir,{withFileTypes:true})){
      if(++visited>MAX_ENTRIES){report.partial=true;return report;}
      const file=path.join(dir,entry.name),rel=path.relative(canonical,file);
      try{
        const stat=await lstat(file);
        if(stat.isSymbolicLink()){report.partial=true;continue;}
        if(stat.isDirectory()){
          if(!/^(?:saves?|cache|screenshots|tl|translations?)$/i.test(entry.name))pending.push(file);
          continue;
        }
        if(!stat.isFile())continue;
        if(/\.rpyc$/i.test(entry.name)){report.compiled++;continue;}
        if(/\.rpa$/i.test(entry.name)){report.archives++;continue;}
        if(!/\.rpy$/i.test(entry.name))continue;
        if(stat.size>MAX_SOURCE||total+stat.size>MAX_TOTAL||report.sources>=MAX_FILES){report.partial=true;continue;}
        if(!same(await realpath(file),file)){report.partial=true;continue;}
        const source=await readBounded(file,stat.size);
        if(source===undefined){report.partial=true;continue;}
        total+=stat.size;report.sources++;
        const findings=scanRenpyText(source,rel);
        for(const hit of findings.cheats){
          const key=hit.code+"|"+hit.purpose;
          if(seen.has(key))continue;
          if(report.cheats.length>=MAX_RESULTS){report.partial=true;break;}
          seen.add(key);report.cheats.push(hit);
        }
        for(const ref of findings.gallery){
          if(report.gallery.length>=MAX_RESULTS){report.partial=true;break;}
          report.gallery.push(ref);
        }
      }catch{report.partial=true;}
    }
  }
  return report;
}
