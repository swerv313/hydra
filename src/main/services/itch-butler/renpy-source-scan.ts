import type { CheatCandidate, GalleryReference, GalleryFieldEvidence, RenpySourceReport } from "../../../shared/renpy-report";
export type { CheatCandidate, GalleryReference, GalleryFieldEvidence, RenpySourceReport } from "../../../shared/renpy-report";
import { traceGalleryMenus } from "./renpy-gallery-trace.ts";
import type { TraceSource } from "./renpy-gallery-trace.ts";
import { saveDirectoryEvidence } from "./renpy-save-profile.ts";
import { inspectCompiledExpressions, readRpaIndex, readRpaScript, MAX_PACKED_SCRIPT } from "./renpy-packed-data.ts";
import { lstat, realpath, opendir, open } from "node:fs/promises";
import path from "node:path";

const MAX_SOURCE=2*1024*1024,MAX_TOTAL=32*1024*1024,MAX_FILES=1000,MAX_ENTRIES=20000,MAX_RESULTS=100;
const same=(a:string,b:string)=>path.relative(a,b)==="";
function priority(ref:GalleryReference){
  return ref.kind==="unlock"?4:ref.mechanism==="menu"?3:ref.mechanism==="condition"?2:1;
}
// Retain useful menu evidence even when earlier scenes fill the display cap.
// The cap bounds memory, not the number of lines examined.
function retainGallery(list:GalleryReference[],ref:GalleryReference){
  if(list.some(x=>x.file===ref.file&&x.line===ref.line&&x.kind===ref.kind&&x.mechanism===ref.mechanism))return false;
  if(list.length<MAX_RESULTS){list.push(ref);return false;}
  let weakest=0;
  for(let i=1;i<list.length;i++)if(priority(list[i])<priority(list[weakest]))weakest=i;
  if(priority(ref)>priority(list[weakest]))list[weakest]=ref;
  return true;
}
function sortGallery(list:GalleryReference[]){
  return list.sort((a,b)=>priority(b)-priority(a)||Number(!a.line)-Number(!b.line)||a.file.localeCompare(b.file)||a.line-b.line);
}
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
const accessControl=/(?:patreon|subscriber|subscription|purchase|payment|premium|licen[cs]e|authenticat|authorization|api[_ ]?key|token|password|supporter|donat|entitlement|dlc|paywall|patron|paid[_ ]?content)/i;
const indent=(s:string)=>s.match(/^[ \t]*/)?.[0].replace(/\t/g,"    ").length??0;
function branchBody(lines:string[],index:number){
  const level=indent(lines[index]),body:string[]=[];
  for(let i=index+1;i<Math.min(lines.length,index+41);i++){
    if(!lines[i].trim())continue;
    if(indent(lines[i])<=level)break;
    body.push(lines[i]);
  }
  return body.join("\n");
}
function menuContext(lines:string[],index:number){
  const level=indent(lines[index]);
  for(let i=index-1;i>=Math.max(0,index-250);i--){
    if(indent(lines[i])>=level)continue;
    const m=/^\s*(?:label|screen|def)\s+([A-Za-z_]\w*)\b/.exec(lines[i]);
    if(m)return {name:m[1],text:lines.slice(i,Math.min(index+1,i+251)).join("\n")};
  }
  return undefined;
}
function effectOf(body:string){
  if(!body)return undefined;
  const effects=new Set<string>();
  for(const m of body.matchAll(/(?:^|\n)\s*(?:\$\s*)?((?:persistent\.|store\.)?[A-Za-z_]\w*)\s*(\+=|=(?!=))\s*(True|False|-?\d{1,12})(?:\s*(?:#.*)?$)/gm)){
    const [,name,op,value]=m;
    if(accessControl.test(name))continue;
    if(/^(?:persistent\.)?\w*(?:gallery|replay)\w*$/i.test(name)&&value==="True"&&op==="=")effects.add("Enables a gallery/replay flag");
    else if(/(?:money|cash|coins|gold|currency|credits)/i.test(name)&&/^\d+$/.test(value))effects.add(op==="+="?"Adds "+value+" to an in-game currency variable":"Sets an in-game currency variable to "+value);
    else if(/(?:relationship|affection|love|friendship|points|stats?|energy|health|stamina)/i.test(name)&&/^\d+$/.test(value))effects.add(op==="+="?"Increases a game statistic by "+value:"Sets a game statistic to "+value);
    else if(/(?:cheat|debug)_?(?:enabled|mode|active|on)/i.test(name)&&value==="True"&&op==="=")effects.add("Enables a cheat/debug mode flag");
  }
  return [...effects].slice(0,3).join("; ")||undefined;
}
function galleryFinding(line:string,context:string,file:string,lineNumber:number):GalleryReference|undefined{
  const kind=galleryUnlock.test(line)?"unlock":/\bReplay\s*\(|\brenpy\.replay\s*\(/i.test(line)?"replay":/\bGallery\s*\(|\b(?:screen|label)\s+\w*gallery\w*\b|\bpersistent\.\w*gallery\w*/i.test(line)?"gallery":undefined;
  if(accessControl.test(line+" "+context+" "+file))return undefined;
  const galleryContext=!!kind||/(?:gallery|replay)/i.test(file+" "+context);
  if(!galleryContext)return undefined;
  if(/\b(?:renpy\.)?(?:seen_image|seen_label|seen_audio)\s*\(|\.\s*unlock(?:_image)?\s*\(/i.test(line))return {file,line:lineNumber,kind:kind??"gallery",mechanism:"seen",summary:"May depend on previously seen content or standard gallery unlock calls"};
  if(/\bpersistent\.[A-Za-z_]\w*/.test(line)&&/\b(?:if|condition|unlocked|gallery|replay)\b|gallery_|_gallery/i.test(line))return {file,line:lineNumber,kind:kind??"gallery",mechanism:"persistent",summary:"Persistent game data appears involved in gallery progression"};
  if(/\b(?:condition|unlocked)\s*\(|\b(?:if|elif)\s+.*(?:unlock|gallery|replay)/i.test(line))return {file,line:lineNumber,kind:kind??"gallery",mechanism:"condition",summary:"Custom gallery condition detected; requires game-specific verification"};
  if(kind)return {file,line:lineNumber,kind,mechanism:"menu",summary:kind==="unlock"?"Possible built-in unlock feature":kind==="replay"?"Replay feature reference":"Gallery feature reference"};
  return undefined;
}
export function scanRenpyText(source:string,file:string){
  const cheats:CheatCandidate[]=[],gallery:GalleryReference[]=[];
  const galleryFields:GalleryFieldEvidence[]=[];
  const fieldNames=new Set<string>();
  const galleryObjects=new Set<string>();
  const excludedFile=accessControl.test(file+" "+source);
  let resultsLimited=false;
  const lines=source.split(/\r?\n/).map(withoutComment);
  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    if(!line.trim())continue;
    const context=lines.slice(Math.max(0,index-6),Math.min(lines.length,index+5)).join("\n");
    const galleryContext=galleryUnlock.test(file+" "+context);
    for(const m of excludedFile?[]:line.matchAll(comparisons)){
      const menu=menuContext(lines,index);
      const body=branchBody(lines,index);
      const cheatContext=codeContext.test(file+" "+context+" "+(menu?.name??""));
      const variable=m[1]??m[6],code=m[3]??m[5];
      if(!codePattern.test(code)||/^(?:true|false|none|null|password|cheatcode|yourcode)$/i.test(code))continue;
      const explicit=explicitCheat.test(variable);
      if(!explicit&&!(genericInput.test(variable)&&cheatContext))continue;
      if(accessControl.test(variable+" "+file+" "+context+" "+body+" "+(menu?.text??"")))continue;
      if(cheats.length>=MAX_RESULTS){resultsLimited=true;break;}
      const effect=effectOf(body);
      cheats.push({code,file,line:index+1,purpose:galleryContext||effect?.includes("gallery/replay")?"gallery":"cheat",reason:explicit?"Explicit cheat/gallery code comparison":"Code comparison in a cheat/gallery context",effect,entry:menu&&codeContext.test(menu.name)?menu.name:undefined});
    }
    // Recognise direct declarations and known Gallery API calls in readable
    // source, without guessing object identities from unrelated method names.
    if(!excludedFile){
      const declared=/^\s*(?:(?:define|default)\s+|\$\s*)?([A-Za-z_]\w{0,79})\s*=\s*Gallery\(\s*\)\s*$/.exec(line);
      if(declared&&galleryObjects.size<100)galleryObjects.add(declared[1]);
    }
    let ref=galleryFinding(line,context,file,index+1);
    if(!ref&&!excludedFile){
      const call=/^\s*(?:\$\s*)?([A-Za-z_]\w{0,79})\.(button|image|condition|allprior|unlock|unlock_image)\s*\(/.exec(line);
      if(call&&galleryObjects.has(call[1])){
        const method=call[2];
        ref={file,line:index+1,kind:"gallery",mechanism:method==="condition"?"condition":/^(?:allprior|unlock|unlock_image)$/.test(method)?"seen":"menu",summary:"Standard Ren’Py Gallery API reference"};
      }
    }
    // Read-only evidence, not a decision about which values to change.
    // Inspect custom field names in explicitly gallery-related conditions.
    if(!excludedFile&&/\bpersistent\./.test(line)&&!accessControl.test(context)){
      const scope=menuContext(lines,index);
      const galleryScope=/(?:gallery|replay)/i.test(file+" "+(scope?.name??"")+" "+context);
      const condition=/\b(?:if|elif|condition|unlocked|locked|sensitive|Replay)\b/i.test(line);
      if(galleryScope&&condition){
        for(const match of line.matchAll(/\bpersistent\.([A-Za-z_][A-Za-z0-9_]{0,79})\b/g)){
          const name=match[1];
          if(accessControl.test(name)||fieldNames.has(name)||name.startsWith("__"))continue;
          if(galleryFields.length>=100){resultsLimited=true;break;}
          fieldNames.add(name);galleryFields.push({name,file,line:index+1});
        }
      }
    }
    if(ref){
      if(retainGallery(gallery,ref))resultsLimited=true;
    }
  }
  return {cheats,gallery:sortGallery(gallery),galleryFields,resultsLimited};
}
async function readBounded(file:string,size:number,limit=MAX_SOURCE){
  const handle=await open(file,"r");
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size!==size||size>limit)return undefined;
    const buffer=Buffer.alloc(size);
    let offset=0;
    while(offset<size){const result=await handle.read(buffer,offset,size-offset,offset);if(!result.bytesRead)return undefined;offset+=result.bytesRead;}
    const after=await handle.stat();
    if(after.size!==size||after.mtimeMs!==info.mtimeMs)return undefined;
    return buffer;
  }finally{await handle.close();}
}
export async function scanRenpySource(root:string):Promise<RenpySourceReport>{
  const info=await lstat(root);
  if(!info.isDirectory()||info.isSymbolicLink())throw Error("Unsafe game source folder.");
  const canonical=await realpath(root);
  const report:RenpySourceReport={sources:0,compiled:0,archives:0,archivesRead:0,compiledRead:0,compiledExcluded:0,partial:false,resultsLimited:false,saveDirectory:{values:[],uncertain:false},galleryFields:[],galleryTrace:[],galleryDiagnostics:{menuScopes:0,inputScopes:0,actionScopes:0,excludedScopes:0,unsupportedScopes:0,menuIndicatorFiles:0,outsideIndicatorFiles:0,uncertainIndicatorFiles:0},traceLimited:false,cheats:[],gallery:[]};
  const compatibility={standardGalleryFiles:0,customScreenFiles:0,mixedGalleryFiles:0,namedGalleryLabelFiles:0,replayFiles:0,compiledGalleryFiles:0,rpc2Files:0,legacyCompiledFiles:0,sourceFilesFound:0,limitSkips:0,readFailures:0,linkedPaths:0,traversalLimited:false};
  report.compatibility=compatibility;
  let visited=0,total=0,packedTotal=0,traceBytes=0;
  const traceSources:TraceSource[]=[];
  const pending=[canonical],seen=new Set<string>();
  function add(findings:ReturnType<typeof scanRenpyText>,compiled=false){
    if(findings.resultsLimited)report.resultsLimited=true;
    if(!compiled)for(const field of findings.galleryFields){
      if(report.galleryFields.some(x=>x.name===field.name))continue;
      if(report.galleryFields.length>=100){report.resultsLimited=true;break;}
      report.galleryFields.push(field);
    }
    for(const hit of findings.cheats){
      const key=hit.code+"|"+hit.purpose;
      if(seen.has(key)){
        const i=report.cheats.findIndex(x=>x.code===hit.code&&x.purpose===hit.purpose);
        if(i>=0&&!compiled&&(!report.cheats[i].line||(!report.cheats[i].effect&&hit.effect)))report.cheats[i]=hit;
        continue;
      }
      if(report.cheats.length>=MAX_RESULTS){report.resultsLimited=true;break;}
      seen.add(key);report.cheats.push(compiled?{...hit,line:0,reason:hit.reason+" (compiled expression; not decompiled)"}:hit);
    }
    for(const ref of findings.gallery){
      if(retainGallery(report.gallery,compiled?{...ref,line:0}:ref))report.resultsLimited=true;
    }
  }
  function inspect(data:Buffer,file:string){
    if(/\.rpyc$/i.test(file)){
      const {expressions,restricted}=inspectCompiledExpressions(data,accessControl);
      if(restricted)report.compiledExcluded=(report.compiledExcluded??0)+1;
      if(data.subarray(0,10).toString("ascii")==="RENPY RPC2")compatibility.rpc2Files++;
      else compatibility.legacyCompiledFiles++;
      let galleryEvidence=false;
      for(const expression of expressions){
        const findings=scanRenpyText(expression,file);
        if(restricted)findings.cheats=[];
        if(findings.gallery.length)galleryEvidence=true;
        add(findings,true);
      }
      if(galleryEvidence)compatibility.compiledGalleryFiles++;
      report.compiledRead++;
      return;
    }
    if(data.includes(0))throw Error("Binary source");
    const source=data.toString("utf8");
    const evidence=saveDirectoryEvidence(source);
    for(const name of evidence.values){
      if(!report.saveDirectory.values.includes(name)){
        if(report.saveDirectory.values.length<20)report.saveDirectory.values.push(name);
        else report.saveDirectory.uncertain=true;
      }
    }
    if(evidence.uncertain)report.saveDirectory.uncertain=true;
    // Aggregate feature-family evidence only. No new code candidates, source
    // values, identifiers or conditions are emitted by this pass.
    // Skip ambiguous multiline strings and access-controlled files.
    if(!accessControl.test(file+" "+source)&&! /'''|"""/.test(source)){
      const clean=source.split(/\r?\n/).map(withoutComment).join("\n");
      const standard=/^\s*(?:(?:define|default)\s+|\$\s*)?[A-Za-z_]\w*\s*=\s*Gallery\(\s*\)\s*$/m.test(clean);
      const custom=/^screen\s+\w*(?:gallery|replay|memories)\w*\s*(?:\([^)\n]*\))?\s*:/im.test(clean);
      const replay=/\b(?:Replay|renpy\.replay)\s*\(/.test(clean);
      if(standard)compatibility.standardGalleryFiles++;
      if(custom&&!standard)compatibility.customScreenFiles++;
      if(custom&&standard)compatibility.mixedGalleryFiles++;
      if(/^label[ \t]+\w*(?:gallery|replay|memories)\w*[ \t]*(?:\([^)\n]*\))?[ \t]*:/im.test(clean))compatibility.namedGalleryLabelFiles++;
      if(replay)compatibility.replayFiles++;
    }
    add(scanRenpyText(source,file));report.sources++;
    if(traceBytes+data.length<=16*1024*1024&&traceSources.length<500){
      traceSources.push({file,source});traceBytes+=data.length;
    }else report.traceLimited=true;
  }
  async function archive(file:string,relative:string){
    if(report.archives>32){report.partial=true;compatibility.limitSkips++;return;}
    const handle=await open(file,"r");
    try{
      const entries=await readRpaIndex(handle);
      report.archivesRead++;
      for(const entry of entries){
        if(/\.rpyc$/i.test(entry.name))report.compiled++;
        else compatibility.sourceFilesFound++;
        if(entry.bytes>MAX_PACKED_SCRIPT||packedTotal+entry.bytes>MAX_TOTAL||report.sources+report.compiledRead>=MAX_FILES){report.partial=true;compatibility.limitSkips++;continue;}
        try{
          const data=await readRpaScript(handle,entry);
          packedTotal+=data.length;
          inspect(data,relative+" :: "+entry.name);
        }catch{report.partial=true;compatibility.readFailures++;}
      }
    }finally{await handle.close();}
  }
  function finish(){
    const traced=traceGalleryMenus(traceSources);
    report.galleryTrace=traced.evidence;
    report.galleryDiagnostics=traced.diagnostics;
    sortGallery(report.gallery);
    report.traceLimited||=traced.limited;
    for(const hit of traced.hits){
      const old=report.cheats.findIndex(x=>x.code===hit.code&&x.purpose===hit.purpose);
      if(old>=0){report.cheats[old]=hit;continue;}
      if(report.cheats.length>=MAX_RESULTS){report.resultsLimited=true;break;}
      report.cheats.push(hit);
    }
    return report;
  }
  while(pending.length){
    const dir=pending.pop()!;
    try{
    if(!same(await realpath(dir),dir)){report.partial=true;compatibility.linkedPaths++;continue;}
    for await(const entry of await opendir(dir)){
      if(++visited>MAX_ENTRIES){report.partial=true;compatibility.traversalLimited=true;return finish();}
      const file=path.join(dir,entry.name),rel=path.relative(canonical,file);
      try{
        const stat=await lstat(file);
        if(stat.isSymbolicLink()){report.partial=true;compatibility.linkedPaths++;continue;}
        if(stat.isDirectory()){
          if(!/^(?:saves?|cache|screenshots|tl|translations?)$/i.test(entry.name))pending.push(file);
          continue;
        }
        if(!stat.isFile())continue;
        if(/\.rpa$/i.test(entry.name)){
          report.archives++;
          if(!same(await realpath(file),file)){report.partial=true;compatibility.linkedPaths++;continue;}
          await archive(file,rel);continue;
        }
        const compiled=/\.rpyc$/i.test(entry.name);
        if(compiled)report.compiled++;
        if(!compiled&&!/\.rpy$/i.test(entry.name))continue;
        if(!compiled)compatibility.sourceFilesFound++;
        const limit=compiled?MAX_PACKED_SCRIPT:MAX_SOURCE;
        if(stat.size>limit||total+stat.size>MAX_TOTAL||report.sources+report.compiledRead>=MAX_FILES){report.partial=true;compatibility.limitSkips++;continue;}
        if(!same(await realpath(file),file)){report.partial=true;compatibility.linkedPaths++;continue;}
        const data=await readBounded(file,stat.size,limit);
        if(data===undefined){report.partial=true;compatibility.readFailures++;continue;}
        total+=stat.size;
        inspect(data,rel);
      }catch{report.partial=true;compatibility.readFailures++;}
    }
    }catch{report.partial=true;compatibility.readFailures++;}
  }
  return finish();
}
