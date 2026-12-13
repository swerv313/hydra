import { inflateSync } from "node:zlib";
import type { FileHandle } from "node:fs/promises";

const MiB=1024*1024;
export const MAX_PACKED_SCRIPT=4*MiB;
const MAX_PICKLE=16*MiB,MAX_OPS=500000;
type Token={op:number;value?:string|number|Buffer};
export function* tokens(data:Buffer,options:{opaqueIntegers?:boolean}={}):Generator<Token>{
  let pos=0,count=0;
  const take=(n:number)=>{if(!Number.isSafeInteger(n)||n<0||n>data.length-pos)throw Error("Truncated pickle");const b=data.subarray(pos,pos+n);pos+=n;return b;};
  const u8=()=>take(1)[0],u32=()=>take(4).readUInt32LE(),u64=()=>{const n=take(8).readBigUInt64LE();if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error("Oversized pickle value");return Number(n);};
  const line=()=>{const end=data.indexOf(10,pos);if(end<0)throw Error("Truncated pickle line");return take(end-pos+1).subarray(0,-1).toString("utf8");};
  const text=(n:number)=>take(n).toString("utf8");
  const long=(n:number)=>{if(n>8){if(options.opaqueIntegers){take(n);return undefined;}throw Error("Oversized integer");}const b=take(n);let v=0n;for(let i=n-1;i>=0;i--)v=(v<<8n)|BigInt(b[i]);if(n&&b[n-1]&128)v-=1n<<BigInt(8*n);if(v>BigInt(Number.MAX_SAFE_INTEGER)||v<BigInt(Number.MIN_SAFE_INTEGER)){if(options.opaqueIntegers)return undefined;throw Error("Oversized integer");}return Number(v);};
  while(pos<data.length){
    if(++count>MAX_OPS)throw Error("Pickle operation limit");
    const op=u8();let value:Token["value"];
    switch(op){
      case 0x80:value=u8();if(value>5)throw Error("Unknown pickle protocol");break;
      case 0x95:{const n=u64();if(n>data.length-pos)throw Error("Invalid frame");break;}
      case 0x4b:case 0x71:case 0x68:value=u8();break;
      case 0x4d:value=take(2).readUInt16LE();break;
      case 0x4a:value=take(4).readInt32LE();break;
      case 0x72:case 0x6a:value=u32();break;
      case 0x8a:value=long(u8());break;
      case 0x8b:value=long(u32());break;
      case 0x58:value=text(u32());break;
      case 0x8c:value=text(u8());break;
      case 0x8d:value=text(u64());break;
      case 0x55:case 0x43:value=take(u8());break;
      case 0x54:case 0x42:value=take(u32());break;
      case 0x8e:case 0x96:value=take(u64());break;
      case 0x49:case 0x4c:case 0x46:case 0x50:case 0x53:case 0x56:case 0x70:case 0x67:value=line();break;
      case 0x63:case 0x69:{const module=line(),name=line();value=module+"\n"+name;break;}
      case 0x47:take(8);break;
      case 0x82:take(1);break;
      case 0x83:take(2);break;
      case 0x84:take(4);break;
      default:if(![0x28,0x29,0x2e,0x30,0x31,0x32,0x4e,0x51,0x52,0x61,0x62,0x64,0x65,0x6c,0x6f,0x73,0x74,0x75,0x5d,0x7d,0x81,0x85,0x86,0x87,0x88,0x89,0x8f,0x90,0x91,0x92,0x93,0x94,0x97,0x98].includes(op))throw Error("Unknown pickle opcode 0x"+op.toString(16).padStart(2,"0")+" at byte "+(pos-1));
    }
    yield {op,value};
    if(op===0x2e){if(pos!==data.length)throw Error("Trailing pickle data");return;}
  }
  throw Error("Missing pickle terminator");
}
type Data=number|string|Buffer|Data[]|Map<string,Data>|null;
const marker=Symbol("marker");
// Strict data-only index interpreter. No global references, object creation,
// callbacks, REDUCE, BUILD, or Python runtime are permitted.
function indexData(data:Buffer){
  const stack:(Data|typeof marker)[]=[],memo=new Map<number,Data>();
  const pop=():Data=>{const x=stack.pop();if(x===undefined||x===marker)throw Error("Invalid pickle stack");return x;};
  const top=():Data=>{const x=stack.at(-1);if(x===undefined||x===marker)throw Error("Invalid pickle stack");return x;};
  const marked=()=>{const i=stack.lastIndexOf(marker);if(i<0)throw Error("Missing pickle marker");const a=stack.splice(i+1) as Data[];stack.pop();return a;};
  const list=(x:Data)=>{if(!Array.isArray(x))throw Error("Invalid index list");return x;};
  const map=(x:Data)=>{if(!(x instanceof Map))throw Error("Invalid index map");return x;};
  const name=(x:Data)=>typeof x==="string"?x:Buffer.isBuffer(x)?x.toString("utf8"):(()=>{throw Error("Invalid index name");})();
  const set=(m:Map<string,Data>,a:Data[])=>{if(a.length%2)throw Error("Invalid index pairs");for(let i=0;i<a.length;i+=2){const k=name(a[i]);if(m.has(k))throw Error("Duplicate index key");m.set(k,a[i+1]);}};
  for(const {op,value} of tokens(data)){
    if(stack.length>100000||memo.size>100000)throw Error("Index complexity limit");
    switch(op){
      case 0x80:case 0x95:break;
      case 0x28:stack.push(marker);break;
      case 0x7d:stack.push(new Map());break;
      case 0x5d:case 0x29:stack.push([]);break;
      case 0x4e:stack.push(null);break;
      case 0x4b:case 0x4d:case 0x4a:case 0x8a:case 0x8b:case 0x58:case 0x8c:case 0x8d:case 0x55:case 0x54:case 0x43:case 0x42:case 0x8e:stack.push(value as Data);break;
      case 0x74:case 0x6c:stack.push(marked());break;
      case 0x85:case 0x86:case 0x87:{const a:Data[]=[];for(let i=0;i<op-0x84;i++)a.unshift(pop());stack.push(a);break;}
      case 0x61:{const x=pop();list(top()).push(x);break;}
      case 0x65:{const a=marked();for(const x of a)list(top()).push(x);break;}
      case 0x73:{const v=pop(),k=pop();set(map(top()),[k,v]);break;}
      case 0x75:{const a=marked();set(map(top()),a);break;}
      case 0x64:{const a=marked(),m=new Map<string,Data>();set(m,a);stack.push(m);break;}
      case 0x71:case 0x72:case 0x94:memo.set(op===0x94?memo.size:Number(value),top());break;
      case 0x68:case 0x6a:{const x=memo.get(Number(value));if(x===undefined)throw Error("Invalid memo reference");stack.push(x);break;}
      case 0x2e:if(stack.length!==1)throw Error("Invalid index result");return map(pop());
      default:throw Error("Unsupported or executable archive index opcode");
    }
  }
  throw Error("Incomplete index");
}
async function exact(handle:FileHandle,offset:number,length:number){
  const result=Buffer.alloc(length);let pos=0;
  while(pos<length){const r=await handle.read(result,pos,length-pos,offset+pos);if(!r.bytesRead)throw Error("Truncated archive");pos+=r.bytesRead;}
  return result;
}
export type PackedEntry={name:string;parts:{offset:number;length:number;prefix:Buffer}[];bytes:number};
export async function readRpaIndex(handle:FileHandle){
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size<32)throw Error("Invalid archive");
  const header=(await exact(handle,0,Math.min(128,stat.size))).toString("ascii").split("\n")[0];
  const m=/^RPA-([23])\.0 ([0-9a-f]{16})(?: ([0-9a-f]{8}))?$/i.exec(header);
  if(!m||m[1]==="3"&&!m[3]||m[1]==="2"&&m[3])throw Error("Unsupported archive header");
  const offset=parseInt(m[2],16),key=BigInt(m[3]?"0x"+m[3]:"0");
  if(!Number.isSafeInteger(offset)||offset<=header.length||offset>=stat.size||stat.size-offset>MAX_PICKLE)throw Error("Archive index exceeds limits");
  const raw=inflateSync(await exact(handle,offset,stat.size-offset),{maxOutputLength:MAX_PICKLE});
  const index=indexData(raw),entries:PackedEntry[]=[];
  if(index.size>100000)throw Error("Too many archive entries");
  for(const [name,value] of index){
    // Only read scripts; never extract filenames onto disk.
    if(!/\.(?:rpy|rpyc)$/i.test(name)||name.length>512||name.split(/[\\/]/).some(p=>!p||p===".."||p==="."||/[:\x00-\x1f]/.test(p)||/^(?:tl|translations?|saves?|cache)$/i.test(p)))continue;
    if(!Array.isArray(value)||value.length<1||value.length>128)throw Error("Invalid script entry");
    const parts:PackedEntry["parts"]=[];let bytes=0;
    for(const part of value){
      if(!Array.isArray(part)||part.length<2||part.length>3||typeof part[0]!=="number"||typeof part[1]!=="number")throw Error("Invalid archive tuple");
      const start=Number(BigInt(part[0])^key),length=Number(BigInt(part[1])^key);
      const prefix=part.length===2?Buffer.alloc(0):Buffer.isBuffer(part[2])?part[2]:typeof part[2]==="string"?Buffer.from(part[2],"latin1"):null;
      if(!prefix||prefix.length>4096||!Number.isSafeInteger(start)||!Number.isSafeInteger(length)||start<0||length<0||start>offset||length>offset-start)throw Error("Invalid archive bounds");
      bytes+=length+prefix.length;parts.push({offset:start,length,prefix});
    }
    entries.push({name,parts,bytes});
  }
  return entries;
}
export async function readRpaScript(handle:FileHandle,entry:PackedEntry){
  if(entry.bytes>MAX_PACKED_SCRIPT)throw Error("Packed script exceeds size limit");
  const parts:Buffer[]=[];
  for(const part of entry.parts){parts.push(part.prefix,await exact(handle,part.offset,part.length));}
  return Buffer.concat(parts,entry.bytes);
}
export function inspectCompiledExpressions(data:Buffer,warning?:RegExp){
  if(data.length>MAX_PACKED_SCRIPT)throw Error("Compiled script exceeds limit");
  let compressed=data;
  if(data.subarray(0,10).toString("ascii")==="RENPY RPC2"){
    let slot:Buffer|undefined;
    for(let pos=10;pos+12<=Math.min(1024,data.length);pos+=12){
      const n=data.readUInt32LE(pos),start=data.readUInt32LE(pos+4),length=data.readUInt32LE(pos+8);
      if(!n)break;
      if(!length||start<22||start>data.length||length>data.length-start)throw Error("Invalid compiled slot");
      if(n===1){slot=data.subarray(start,start+length);break;}
    }
    if(!slot)throw Error("Missing compiled script slot");
    compressed=slot;
  }
  const raw=inflateSync(compressed,{maxOutputLength:MAX_PICKLE});
  const expressions:string[]=[];
  let restricted=false;
  // Tokenize only: do not reconstruct AST objects, resolve globals or call Python.
  for(const {op,value} of tokens(raw)){
    if(![0x58,0x8c,0x8d,0x55,0x54].includes(op))continue;
    const s=typeof value==="string"?value:Buffer.isBuffer(value)?value.toString("utf8"):"";
    if(warning?.test(s))restricted=true;
    if(s.length<=32768&&/(?:==|Gallery\s*\(|Replay\s*\(|renpy\.replay|persistent\.\w*gallery|unlock[_ ]?gallery|\b(?:renpy\.)?(?:seen_label|seen_image|seen_audio)\s*\()/i.test(s))expressions.push(s);
    if(expressions.length>2000)throw Error("Too many compiled expressions");
  }
  return {expressions,restricted};
}
export function compiledExpressions(data:Buffer){return inspectCompiledExpressions(data).expressions;}
