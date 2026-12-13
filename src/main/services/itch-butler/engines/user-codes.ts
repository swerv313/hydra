import { safeStorage } from "electron";
import { randomUUID } from "node:crypto";
import { db, gamesSublevel, levelKeys } from "@main/level";
import type { ToolkitCodeResult } from "../../../../shared/toolkit-codes";
import { addCodeRecord, parseCodeRecords, removeCodeRecord, validCodeId } from "./code-records";

const store=db.sublevel<string,string>("toolkit-user-codes",{valueEncoding:"utf8"});
const pending=new Set<string>();
const fail=(message:string):ToolkitCodeResult=>({ok:false,message});

export async function manageUserCodes(request:unknown):Promise<ToolkitCodeResult>{
  if(!request||typeof request!=="object")return fail("Invalid code request.");
  const r=request as Record<string,unknown>;
  if(!validCodeId(r.objectId)||(r.action!=="list"&&r.action!=="add"&&r.action!=="remove"))return fail("Invalid code request.");
  const id=r.objectId;
  if(pending.has(id))return fail("Another code operation is in progress.");
  pending.add(id);
  try{
    const game=await gamesSublevel.get(levelKeys.game("custom",id));
    if(!game||game.isDeleted||game.shop!=="custom"||!game.itchListing||game.itchUpdateFixture)return fail("Select an itch.io Library game.");
    // Windows DPAPI only; never fall back to cleartext or Linux basic_text.
    if(process.platform!=="win32"||!safeStorage.isEncryptionAvailable())return fail("Encrypted code storage is unavailable on this device.");
    const encrypted=await store.get(id);
    if(encrypted!==undefined&&(typeof encrypted!=="string"||encrypted.length>65536))return fail("Stored code data could not be read.");
    let codes=encrypted===undefined?[]:parseCodeRecords(safeStorage.decryptString(Buffer.from(encrypted,"base64")));
    if(r.action==="add"){
      try{codes=addCodeRecord(codes,randomUUID(),r.label,r.code);}
      catch(error){return fail(error instanceof Error?error.message:"Invalid code.");}
    }else if(r.action==="remove"){
      try{codes=removeCodeRecord(codes,r.id);}
      catch{return fail("Invalid code entry.");}
    }
    if(r.action!=="list"){
      if(codes.length)await store.put(id,safeStorage.encryptString(JSON.stringify(codes)).toString("base64"));
      else await store.del(id);
    }
    return {ok:true,codes};
  }catch{return fail("Could not read or save encrypted codes.");}
  finally{pending.delete(id);}
}
