import { spawn } from "node:child_process";
import { open, mkdir, statfs, lstat } from "node:fs/promises";
import { win32, dirname, join } from "node:path";

export type SevenZipFormat = "rar" | "7z";
export type ArchiveItem = {name:string;size:number;directory:boolean;crc?:number};
const MAX_LIST_BYTES = 32*1024*1024;
const MAX_ENTRIES = 50000;
const bad = (message:string): never => { throw new Error(message); };
const invalid = () => bad("Archive metadata is invalid or unsupported.");
function fields(block:string) {
  const result = new Map<string,string>();
  for(const line of block.split("\n")) {
    const match = /^([A-Za-z][A-Za-z0-9 /_-]*) = (.*)$/.exec(line);
    if (!match || result.has(match[1])) invalid();
    result.set(match![1],match![2]);
  }
  return result;
}
function size(value:string|undefined):number {
  if (value===undefined || !/^\d{1,16}$/.test(value)) return invalid();
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<0) return invalid();
  return n;
}
function safeName(value:string|undefined) {
  if (!value) return invalid();
  const name=value.replace(/\\/g,"/");
  if(name.length>240||name.startsWith("/")||name.endsWith("/")) return bad("Archive contains an unsafe or overly long path.");
  for(const part of name.split("/")) {
    if(!part||part==="."||part===".."||/[<>:"|?*\u0000-\u001f\u007f]/.test(part)||/[. ]$/.test(part)||/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part)) return bad("Archive contains an unsafe path or filename.");
  }
  return name;
}
export function parseArchiveListing(listing:string,format:SevenZipFormat,maxExpanded:number):ArchiveItem[] {
  const normalized=listing.replace(/\r\n/g,"\n");
  if(normalized.includes("\r")||normalized.includes("\u0000")) invalid();
  const separator="\n----------\n";
  const at=normalized.indexOf(separator);
  if(at<0||normalized.indexOf(separator,at+separator.length)>=0) invalid();
  const header=normalized.slice(0,at);
  const types=[...header.matchAll(/^Type = (.+)$/gm)].map(m=>m[1]);
  if(types.length!==1||(format==="7z"?types[0]!=="7z":!["Rar","Rar5"].includes(types[0]))) bad("Archive contents do not match the selected format.");
  if(/^Characteristics = .*\b(?:Volume|FirstVolume)\b.*$/mi.test(header)||/^Volumes = (?!1$).+$/m.test(header)||/^Multivolume = \+$/m.test(header)||/^Offset = (?!0$).+$/m.test(header)||/^Tail Size = (?!0$).+$/m.test(header)) bad("Multi-part, embedded or trailing-data archives are unsupported.");
  const body=normalized.slice(at+separator.length).replace(/\n+$/,"");
  if(!body) invalid();
  const blocks=body.split(/\n\n+/);
  if(blocks.length>MAX_ENTRIES) bad("Archive exceeds the 50,000-entry safety limit.");
  const seen=new Map<string,boolean>();
  const items:ArchiveItem[]=[];
  let total=0;
  for(const block of blocks) {
    if(!block.startsWith("Path = ")) invalid();
    const meta=fields(block);
    const name=safeName(meta.get("Path"));
    if(meta.get("Encrypted")!=="-") bad("Password-protected archives are unsupported.");
    for(const [key,value] of meta) {
      if(/(?:link|reparse|alternate stream|split before|split after|^anti$)/i.test(key)&&value!==""&&value!=="-"&&value!=="0") bad("Archive contains a link, special file or split entry.");
    }
    const attr=meta.get("Attributes")??"";
    // Windows attribute flags, optionally followed by a POSIX mode.
    // Reject all other POSIX file types (links, sockets, devices, etc.).
    if(!/^(?:[A-Z._]*)(?:\s*[d-][rwxstST-]{9})?$/.test(attr)||/L/.test(attr.split(" ")[0])) bad("Archive contains unsupported file attributes.");
    const unix=/(?:^|\s)([d-])[rwxstST-]{9}$/.exec(attr)?.[1];
    const folder=meta.get("Folder");
    if(folder!==undefined&&folder!=="+"&&folder!=="-") invalid();
    const directory=folder==="+"||attr.split(" ")[0].includes("D")||unix==="d";
    if((folder==="-"&&directory)||(unix==="-"&&directory)) invalid();
    const bytes=size(meta.get("Size"));
    if(directory&&bytes!==0) invalid();
    if(!directory&&bytes>0&&!/^[0-9A-Fa-f]{8}$/.test(meta.get("CRC")??"")) bad("Archive file has no verifiable CRC32.");
    const key=name.toLowerCase();
    if(seen.has(key)) bad("Archive contains duplicate or conflicting entry names.");
    seen.set(key,directory);
    if(bytes>maxExpanded-total) bad("Archive exceeds the 100 GiB expanded-size limit.");
    total+=bytes;
    const crc=meta.get("CRC");
    items.push({name,size:bytes,directory,crc:crc&&/^[0-9A-Fa-f]{8}$/.test(crc)?Number.parseInt(crc,16):undefined});
  }
  for(const item of items) {
    const parts=item.name.toLowerCase().split("/");
    for(let i=1;i<parts.length;i++) if(seen.get(parts.slice(0,i).join("/"))===false) bad("Archive contains conflicting file and folder paths.");
  }
  return items;
}

const crcTable=Uint32Array.from({length:256},(_,index)=>{
  let value=index;
  for(let i=0;i<8;i++) value=(value&1)?(0xedb88320^(value>>>1)):(value>>>1);
  return value>>>0;
});
function crcUpdate(crc:number,chunk:Buffer) {
  for(let i=0;i<chunk.length;i++) crc=crcTable[(crc^chunk[i])&255]^(crc>>>8);
  return crc;
}

async function runStream(executable:string,args:string[],deadline:number,consume:(chunk:Buffer)=>Promise<void>,signal?:AbortSignal) {
  signal?.throwIfAborted();
  const remaining=deadline-Date.now();
  if(remaining<=0) bad("Archive extraction exceeded its time limit.");
  const child=spawn(executable,args,{shell:false,windowsHide:true,cwd:dirname(executable),stdio:["ignore","pipe","ignore"]});
  const done=new Promise<number|null>(resolve=>{
    child.once("error",()=>resolve(null));
    child.once("close",resolve);
  });
  const abort=()=>child.kill();
  signal?.addEventListener("abort",abort,{once:true});
  if(signal?.aborted) abort();
  const timer=setTimeout(()=>child.kill(),remaining);
  try {
    for await(const chunk of child.stdout) { signal?.throwIfAborted(); await consume(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)); }
    signal?.throwIfAborted();
    if(await done!==0) bad("7-Zip could not verify this archive or entry. Password-protected, damaged and multi-part archives are unsupported.");
  } finally {
    signal?.removeEventListener("abort",abort);
    clearTimeout(timer);
    if(child.exitCode===null&&child.signalCode===null) child.kill();
    await done;
  }
}

export async function extractSevenZip(executable:string,source:string,destination:string,format:SevenZipFormat,maxArchive:number,maxExpanded:number,timeout:number,onProgress?:(written:number,total:number)=>void,signal?:AbortSignal) {
  signal?.throwIfAborted();
  if(!win32.isAbsolute(executable)||!(await lstat(executable)).isFile()) bad("Bundled 7-Zip is unavailable.");
  const input=await open(source,"r");
  try {
    const info=await input.stat();
    if(!info.isFile()||info.size<=0||info.size>maxArchive) bad("Archive exceeds the compressed-size limit or is invalid.");
    const signature=Buffer.alloc(8);
    await input.read(signature,0,8,0);
    const magic=signature.toString("hex");
    if(format==="7z"?!magic.startsWith("377abcaf271c"):!magic.startsWith("526172211a0700")&& !magic.startsWith("526172211a070100")) bad("Archive signature does not match the selected format.");
    const deadline=Date.now()+timeout;
    const chunks:Buffer[]=[];
    let length=0;
    const type=format==="7z"?"-t7z":"-t*";
    await runStream(executable,["l",type,"-slt","-sccUTF-8","-spd","-bsp0","--",source],deadline,async chunk=>{
      length+=chunk.length;
      if(length>MAX_LIST_BYTES) bad("Archive listing exceeds the safety limit.");
      chunks.push(chunk);
    },signal);
    const items=parseArchiveListing(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)),format,maxExpanded);
    const total=items.reduce((sum,item)=>sum+item.size,0);
    const reserve=1024**3+items.length*65536;
    let written=0;
    const checkSpace=async()=>{
      const disk=await statfs(destination,{bigint:true});
      if(disk.bavail*disk.bsize<BigInt(total-written+reserve)) bad("Not enough free disk space to extract this archive.");
    };
    await checkSpace();
    onProgress?.(0,total);
    let lastReport=Date.now();
    for(const item of items) {
      signal?.throwIfAborted();
      if(Date.now()>=deadline) bad("Archive extraction exceeded its time limit.");
      const target=join(destination,...item.name.split("/"));
      if(item.directory) {await mkdir(target,{recursive:true});continue;}
      await mkdir(dirname(target),{recursive:true});
      const output=await open(target,"wx");
      let count=0;
      let crc=0xffffffff;
      let nextCheck=0;
      try {
        // Never allow the external decoder to create paths, links or files.
        // Its stdout is limited to the single preflighted entry and byte count.
        await runStream(executable,["x",type,"-so","-spd","-ssc","-r-","-bso0","-bsp0","-bse2","-i!"+item.name.replace(/\//g,"\\"),"--",source],deadline,async chunk=>{
          if(chunk.length>item.size-count||chunk.length>maxExpanded-written) bad("Archive entry exceeds its declared size.");
          if(written>=nextCheck) {await checkSpace();nextCheck=written+256*1024**2;}
          let offset=0;
          while(offset<chunk.length) {
            const result=await output.write(chunk,offset,chunk.length-offset,null);
            if(!result.bytesWritten) bad("Could not write extracted file.");
            offset+=result.bytesWritten;
          }
          crc=crcUpdate(crc,chunk);
          count+=chunk.length;written+=chunk.length;
          const now=Date.now();
          if(now-lastReport>=250 || written===total) { lastReport=now;onProgress?.(written,total); }
        },signal);
        if(count!==item.size) bad("Archive entry does not match its declared size.");
        if(item.crc!==undefined&&((crc^0xffffffff)>>>0)!==item.crc) bad("Archive entry failed its CRC32 integrity check.");
      } finally {await output.close();}
    }
    signal?.throwIfAborted();
    if(written!==total) bad("Archive expanded size does not match its metadata.");
    onProgress?.(written,total);
  } finally {await input.close();}
}
