import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { lstat, realpath, open } from "node:fs/promises";
import path from "node:path";
import { tokens } from "./renpy-packed-data.ts";

const MAX_INPUT=16*1024**2,MAX_OUTPUT=32*1024**2;
export type PersistentInspection={format:"zlib-pickle"|"unrecognised";trailingData:boolean;bytes:number;sha256:string;matchedFields:string[];fieldCount:number};
export function inspectPersistent(data:Buffer,fields:readonly string[]):PersistentInspection{
  if(!data.length||data.length>MAX_INPUT)throw Error("Persistent file exceeds inspection limits.");
  const basic={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};
  const wanted=new Set(fields.filter(s=>/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(s)).slice(0,100));
  try{
    // Node exposes the compressed stream's consumed byte count. Trailing data
    // may contain Ren'Py save-token signatures. Do not change or validate them.
    const result=inflateSync(data,{info:true,maxOutputLength:MAX_OUTPUT}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};
    if(!Buffer.isBuffer(result.buffer)||!Number.isSafeInteger(result.engine.bytesWritten)||result.engine.bytesWritten<1||result.engine.bytesWritten>data.length)throw Error("Invalid compressed stream");
    const matches=new Set<string>();
    for(const {op,value} of tokens(result.buffer)){
      if(![0x58,0x8c,0x8d,0x55,0x54].includes(op))continue;
      const s=typeof value==="string"?value:Buffer.isBuffer(value)?value.toString("utf8"):"";
      if(wanted.has(s))matches.add(s);
    }
    return {...basic,format:"zlib-pickle",trailingData:result.engine.bytesWritten<data.length,matchedFields:[...matches].sort(),fieldCount:wanted.size};
  }catch{
    return {...basic,format:"unrecognised",trailingData:false,matchedFields:[],fieldCount:wanted.size};
  }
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
