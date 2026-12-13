import type { SavedToolkitCode } from "../../../../shared/toolkit-codes";

const validText=(value:unknown,max:number):value is string=>
  typeof value==="string"&&value.length>0&&value.length<=max&&value.trim().length>0&&!/[\x00-\x1f\x7f]/.test(value);
export const validCodeId=(id:unknown):id is string=>
  typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export function parseCodeRecords(raw:string):SavedToolkitCode[]{
  if(raw.length>24000)throw Error("Invalid stored code data.");
  const records:unknown=JSON.parse(raw);
  if(!Array.isArray(records)||records.length>20)throw Error("Invalid stored code data.");
  const ids=new Set<string>();
  for(const item of records){
    if(!item||!validCodeId(item.id)||!validText(item.label,80)||!validText(item.code,256)||ids.has(item.id))throw Error("Invalid stored code data.");
    ids.add(item.id);
  }
  return records.map(({id,label,code})=>({id,label,code}));
}
export function addCodeRecord(records:SavedToolkitCode[],id:string,label:unknown,code:unknown):SavedToolkitCode[]{
  if(!validCodeId(id)||!validText(label,80)||!validText(code,256))throw Error("Enter a label and code without line breaks.");
  if(records.length>=20)throw Error("Maximum 20 saved codes per game.");
  if(records.some(x=>x.code===code))throw Error("This code is already saved for this game.");
  return [...records,{id,label:label.trim(),code}];
}
export function removeCodeRecord(records:SavedToolkitCode[],id:unknown):SavedToolkitCode[]{
  if(!validCodeId(id))throw Error("Invalid code entry.");
  return records.filter(x=>x.id!==id);
}
