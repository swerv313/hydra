import { tokens } from "./renpy-packed-data.ts";

export type StoredField={name:string;kind:"boolean"|"integer"|"none"|"string"|"dictionary"|"list"|"tuple"|"set"|"opaque";value?:boolean|number};
export type StateInspection={structure:"persistent-state"|"plain-dictionary"|"unsupported";fields:StoredField[];diagnostic:string};
type Node={kind:StoredField["kind"]|"global"|"instance";value?:string|number|boolean;fields?:Map<string,Node>;state?:Node;empty?:boolean;className?:string};
const mark=Symbol("pickle-mark");
const opaque=():Node=>({kind:"opaque"});
const LIMIT=100000;
const persistentClass="renpy.persistent\nPersistent";

// This is a bounded symbolic stack walk, not an unpickler. No globals are
// resolved, constructors or reducers invoked, or Python objects instantiated.
// Only literal values associated with selected names in the final root state
// dictionary are surfaced. Arbitrary objects and reducers remain opaque.
export function inspectState(data:Buffer,names:readonly string[]):StateInspection{
  const wanted=new Set(names.slice(0,100));
  const stack:(Node|typeof mark)[]=[],memo=new Map<number,Node>();
  const pop=():Node=>{const n=stack.pop();if(!n||n===mark)throw Error("Invalid symbolic stack");return n;};
  const top=():Node=>{const n=stack.at(-1);if(!n||n===mark)throw Error("Invalid symbolic stack");return n;};
  const group=():Node[]=>{
    const i=stack.lastIndexOf(mark);if(i<0)throw Error("Missing symbolic marker");
    const a=stack.splice(i+1) as Node[];stack.pop();return a;
  };
  const dict=():Node=>({kind:"dictionary",fields:new Map()});
  const set=(d:Node,items:Node[])=>{
    if(items.length%2)throw Error("Invalid dictionary pairs");
    if(d.kind==="opaque"||d.kind==="instance")return;
    if(d.kind!=="dictionary"||!d.fields)throw Error("Unsupported dictionary target");
    for(let i=0;i<items.length;i+=2){
      const key=items[i];
      if(key.kind==="string"&&typeof key.value==="string"&&wanted.has(key.value))d.fields.set(key.value,items[i+1]);
    }
  };
  const tuple=(n:number):Node=>{for(let i=0;i<n;i++)pop();return {kind:"tuple",empty:n===0};};
  const append=(n:Node)=>{if(!["list","set","opaque","instance"].includes(n.kind))throw Error("Unsupported collection target");n.empty=false;};
  try{
    for(const {op,value} of tokens(data,{opaqueIntegers:true})){
      if(stack.length>LIMIT||memo.size>LIMIT)throw Error("Symbolic inspection complexity limit");
      switch(op){
        case 0x80:case 0x95:break;
        case 0x28:stack.push(mark);break;
        case 0x4e:stack.push({kind:"none"});break;
        case 0x88:case 0x89:stack.push({kind:"boolean",value:op===0x88});break;
        case 0x4b:case 0x4d:case 0x4a:case 0x8a:case 0x8b:
          stack.push(typeof value==="number"?{kind:"integer",value}:opaque());break;
        case 0x49:case 0x4c:{
          if(op===0x49&&(value==="00"||value==="01"))stack.push({kind:"boolean",value:value==="01"});
          else{
            const s=String(value).replace(/L$/,""),n=Number(s);
            stack.push(/^-?\d+$/.test(s)&&Number.isSafeInteger(n)?{kind:"integer",value:n}:opaque());
          }break;
        }
        case 0x58:case 0x8c:case 0x8d:case 0x56:stack.push({kind:"string",value:typeof value==="string"?value:""});break;
        case 0x53:{
          const s=typeof value==="string"&&/^(['"])[A-Za-z_][A-Za-z0-9_]{0,79}\1$/.test(value)?value.slice(1,-1):undefined;
          stack.push(s===undefined?opaque():{kind:"string",value:s});break;
        }
        case 0x55:case 0x54:stack.push(Buffer.isBuffer(value)?{kind:"string",value:value.toString("utf8")}:opaque());break;
        case 0x43:case 0x42:case 0x8e:case 0x96:case 0x46:case 0x47:stack.push(opaque());break;
        case 0x7d:stack.push(dict());break;
        case 0x64:{const a=group(),d=dict();set(d,a);stack.push(d);break;}
        case 0x73:{const v=pop(),k=pop();set(top(),[k,v]);break;}
        case 0x75:{const a=group();set(top(),a);break;}
        case 0x5d:stack.push({kind:"list",empty:true});break;
        case 0x6c:stack.push({kind:"list",empty:group().length===0});break;
        case 0x8f:stack.push({kind:"set",empty:true});break;
        case 0x91:stack.push({kind:"set",empty:group().length===0});break;
        case 0x29:stack.push({kind:"tuple",empty:true});break;
        case 0x74:stack.push({kind:"tuple",empty:group().length===0});break;
        case 0x85:case 0x86:case 0x87:stack.push(tuple(op-0x84));break;
        case 0x61:pop();append(top());break;
        case 0x65:case 0x90:group();append(top());break;
        case 0x71:case 0x72:case 0x94:case 0x70:{
          const i=op===0x94?memo.size:Number(value);if(!Number.isSafeInteger(i)||i<0||i>LIMIT)throw Error("Invalid symbolic memo");
          memo.set(i,top());break;
        }
        case 0x68:case 0x6a:case 0x67:{const n=memo.get(Number(value));if(!n)throw Error("Unknown symbolic memo entry");stack.push(n);break;}
        case 0x30:if(stack.pop()===undefined)throw Error("Invalid symbolic stack");break;
        case 0x31:group();break;
        case 0x32:stack.push(top());break;
        case 0x63:stack.push({kind:"global",value:typeof value==="string"?value:""});break;
        case 0x93:{
          const name=pop(),module=pop();
          stack.push(name.kind==="string"&&module.kind==="string"?{kind:"global",value:module.value+"\n"+name.value}:opaque());break;
        }
        case 0x81:{
          const args=pop(),cls=pop();
          stack.push(cls.kind==="global"&&cls.value===persistentClass&&args.kind==="tuple"&&args.empty?{kind:"instance",className:persistentClass}:opaque());break;
        }
        case 0x92:pop();pop();pop();stack.push(opaque());break;
        case 0x52:pop();pop();stack.push(opaque());break;
        case 0x62:{
          const state=pop(),object=top();
          if(object.kind==="instance"&&object.className===persistentClass&&!object.state&&state.kind==="dictionary")object.state=state;
          else{object.kind="opaque";object.state=undefined;object.fields=undefined;object.value=undefined;}
          break;
        }
        case 0x69:case 0x6f:group();stack.push(opaque());break;
        case 0x50:case 0x82:case 0x83:case 0x84:stack.push(opaque());break;
        case 0x51:pop();stack.push(opaque());break;
        case 0x97:stack.push(opaque());break;
        case 0x98:top();break;
        case 0x2e:{
          if(stack.length!==1)throw Error("Ambiguous symbolic root");
          const root=pop();
          const structure=root.kind==="dictionary"?"plain-dictionary":root.kind==="instance"&&root.className===persistentClass&&root.state?.kind==="dictionary"?"persistent-state":"unsupported";
          const fields=structure==="plain-dictionary"?root.fields:structure==="persistent-state"?root.state?.fields:undefined;
          if(!fields)return {structure:"unsupported",fields:[],diagnostic:"Root state is not a recognised plain dictionary or Ren’Py Persistent state."};
          const out:StoredField[]=[];
          for(const [name,node] of fields){
            const kind=node.kind==="global"||node.kind==="instance"?"opaque":node.kind;
            out.push({name,kind,...(kind==="boolean"&&typeof node.value==="boolean"||kind==="integer"&&typeof node.value==="number"?{value:node.value as boolean|number}:{})});
          }
          return {structure,fields:out.sort((a,b)=>a.name.localeCompare(b.name)),diagnostic:"Literal state evidence only; game behaviour and unlock conditions remain unverified."};
        }
        default:throw Error("Unsupported symbolic operation");
      }
    }
  }catch{
    return {structure:"unsupported",fields:[],diagnostic:"Object structure could not be safely resolved by the symbolic inspector."};
  }
  return {structure:"unsupported",fields:[],diagnostic:"No complete symbolic root found."};
}
