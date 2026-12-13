import { inspectState } from "./renpy-persistent-state.ts";
import type { StateInspection } from "./renpy-persistent-state.ts";
import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { lstat, realpath, open } from "node:fs/promises";
import path from "node:path";
import { tokens } from "./renpy-packed-data.ts";

const MAX_INPUT=16*1024**2,MAX_OUTPUT=32*1024**2;
export type PersistentInspection={format:"zlib-pickle"|"raw-pickle"|"unrecognised";container:"zlib"|"raw"|"unknown";stage:"complete"|"compression"|"pickle"|"header";diagnostic:string;protocol:number|null;decodedBytes:number;trailingData:boolean;bytes:number;sha256:string;matchedFields:string[];fieldCount:number;state?:StateInspection};
function isZlib(data:Buffer){
  return data.length>=2&&(data[0]&15)===8&&(data[0]>>4)<=7&&((data[0]<<8)|data[1])%31===0;
}
export function inspectPersistent(data:Buffer,fields:readonly string[]):PersistentInspection{
  if(!data.length||data.length>MAX_INPUT)throw Error("Persistent file exceeds inspection limits.");
  const wanted=new Set(fields.filter(s=>/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(s)).slice(0,100));
  const report:PersistentInspection={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex"),format:"unrecognised",container:"unknown",stage:"header",diagnostic:"No supported zlib header or binary pickle marker found.",protocol:null,decodedBytes:0,trailingData:false,matchedFields:[],fieldCount:wanted.size};
  let decoded:Buffer;
  if(isZlib(data)){
    report.container="zlib";report.stage="compression";
    try{
      const result=inflateSync(data,{info:true,maxOutputLength:MAX_OUTPUT}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};
      if(!Buffer.isBuffer(result.buffer)||!Number.isSafeInteger(result.engine.bytesWritten)||result.engine.bytesWritten<1||result.engine.bytesWritten>data.length)throw Error("Invalid compressed stream");
      decoded=result.buffer;report.trailingData=result.engine.bytesWritten<data.length;
    }catch(error){
      const code=(error as NodeJS.ErrnoException).code;
      report.diagnostic=code==="ERR_BUFFER_TOO_LARGE"?"Decompressed file exceeds the inspection size limit.":code==="Z_NEED_DICT"?"Compressed stream needs an unsupported preset dictionary.":"Zlib header recognised, but decompression failed.";
      return report;
    }
  }else if(data[0]===0x80){
    report.container="raw";decoded=data;
  }else return report;
  report.decodedBytes=decoded.length;
  report.protocol=decoded[0]===0x80&&decoded.length>=2?decoded[1]:null;
  report.stage="pickle";
  try{
    const matches=new Set<string>();
    // Only walk tokens. Large integer payloads are opaque bytes, never values.
    // Do not evaluate objects, globals, reductions or persistent IDs.
    for(const {op,value} of tokens(decoded,{opaqueIntegers:true})){
      let s="";
      if([0x58,0x8c,0x8d,0x55,0x54,0x56].includes(op)){
        s=typeof value==="string"?value:Buffer.isBuffer(value)?value.toString("utf8"):"";
      }else if(op===0x53&&typeof value==="string"&&/^(['"])[A-Za-z_][A-Za-z0-9_]{0,79}\1$/.test(value)){
        s=value.slice(1,-1);
      }
      if(wanted.has(s))matches.add(s);
    }
    report.format=report.container==="zlib"?"zlib-pickle":"raw-pickle";
    report.stage="complete";
    report.diagnostic="Token inspection completed. Object structure and values were not evaluated.";
    report.matchedFields=[...matches].sort();
    report.state=inspectState(decoded,[...wanted]);
  }catch(error){
    // The tokenizer only emits fixed diagnostic messages and numeric opcode offsets.
    report.diagnostic=error instanceof Error?error.message:"Unsupported pickle data.";
  }
  return report;
}
export async function inspectPersistentFile(folder:string,fields:readonly string[]){
  const file=path.join(folder,"persistent");
  const stat=await lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>MAX_INPUT||path.relative(file,await realpath(file))!=="")throw Error("Persistent file is unavailable or exceeds safe inspection limits.");
  const handle=await open(file,"r");
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.size!==stat.size||before.mtimeMs!==stat.mtimeMs)throw Error("Persistent file changed.");
    const data=Buffer.alloc(before.size);
    let offset=0;
    while(offset<data.length){
      const {bytesRead}=await handle.read(data,offset,data.length-offset,offset);
      if(!bytesRead)throw Error("Persistent file changed.");
      offset+=bytesRead;
    }
    const after=await handle.stat();
    if(after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw Error("Persistent file changed.");
    return inspectPersistent(data,fields);
  }finally{await handle.close();}
}

// Reuse the two bounded reads. Never send file hashes or raw values to the UI.
export function compareGalleryLocations(
  local: PersistentInspection | undefined,
  appdata: PersistentInspection | undefined
) {
  if (!local || !appdata) return undefined;
  const identical = local.sha256 === appdata.sha256;
  const differences: string[] = [];
  let compared = 0;
  if (
    !identical &&
    local.stage === "complete" && appdata.stage === "complete" &&
    local.state?.structure === "persistent-state" &&
    appdata.state?.structure === "persistent-state"
  ) {
    const other = new Map(appdata.state.fields.map(field => [field.name, field]));
    for (const field of local.state.fields) {
      const match = other.get(field.name);
      if (field.value === undefined || match?.value === undefined || field.kind !== match.kind) continue;
      compared++;
      if (field.value !== match.value) differences.push(field.name);
    }
  }
  return { identical, compared, differences };
}
