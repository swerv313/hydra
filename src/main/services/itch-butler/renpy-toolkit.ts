import path from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { gamesSublevel, levelKeys } from "@main/level";
import { verifiedReceipt, managedZipTransfers, isZipUninstalling } from "./zip-uninstall";
import { samePath, inside } from "./zip-receipt";
import { scanRenpySource } from "./renpy-source-scan";

const fail=(message:string)=>({ok:false as const,message});
export async function scanInstalledRenpyGame(id:unknown){
  if(typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))return fail("Invalid Library game.");
  const lock="custom:"+id;
  if(isZipUninstalling()||managedZipTransfers.size)return fail("Finish other game file operations first.");
  managedZipTransfers.add(lock);
  try{
    const game=await gamesSublevel.get(levelKeys.game("custom",id));
    if(!game||game.isDeleted||game.shop!=="custom"||!game.executablePath||!game.itchListing)return fail("Install an itch.io game first.");
    const receipt=await verifiedReceipt(game.executablePath);
    if(!receipt)return fail("Hydra could not verify the original installation. Only Hydra-managed Windows installations are supported.");
    const root=path.dirname(receipt.executable);
    for(const folder of ["game","renpy"]){
      const candidate=path.join(root,folder),stat=await lstat(candidate).catch(()=>null);
      if(!stat?.isDirectory()||stat.isSymbolicLink()||!inside(receipt.folder,candidate)||!samePath(await realpath(candidate),candidate))return fail("A standard Ren’Py game layout was not detected.");
    }
    const report=await scanRenpySource(path.join(root,"game"));
    const current=await gamesSublevel.get(levelKeys.game("custom",id));
    const checked=await verifiedReceipt(receipt.executable);
    if(!current||current.isDeleted||!current.executablePath||!samePath(current.executablePath,receipt.executable)||checked?.token!==receipt.token)return fail("The installation changed during the scan. Try again.");
    return {ok:true as const,message:report.sources?"Source scan complete. Candidates are not verified in-game.":"No readable .rpy source files found. Compiled or archived code has not been inspected.",report};
  }catch{return fail("Could not scan this installation safely. No files were changed.");}
  finally{managedZipTransfers.delete(lock);}
}
