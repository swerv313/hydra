import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { saveDirectoryEvidence, findSaveLocations, createSaveProfile, listSaveProfiles, verifyStoredProfile, checkedProfileFolder, restoreSaveProfile } from "./renpy-save-profile.ts";
async function fixture(run:(root:string)=>Promise<void>){
  const root=await mkdtemp(path.join(await realpath(tmpdir()),"hydra-renpy-profile-"));
  try{await run(root);}finally{await rm(root,{recursive:true,force:true});}
}
test("only recognises static single-component save directory settings",()=>{
  assert.deepEqual(saveDirectoryEvidence('define config.save_directory = "Demo-123" # fixture'),{values:["Demo-123"],uncertain:false});
  for(const value of ['"../other"','"CON"','"bad."','"C:/other"','dynamic_name','None'])assert.equal(saveDirectoryEvidence("define config.save_directory = "+value).uncertain,true);
  assert.equal(saveDirectoryEvidence('# define config.save_directory = "NotActive"').values.length,0);
});
test("locates local and exact appdata saves without guessing unrelated game folders",()=>fixture(async root=>{
  const game=path.join(root,"game"),app=path.join(root,"appdata"),local=path.join(game,"saves"),roaming=path.join(app,"RenPy","Demo-123");
  await mkdir(local,{recursive:true});await mkdir(roaming,{recursive:true});await mkdir(path.join(app,"RenPy","Other"),{recursive:true});
  await writeFile(path.join(local,"1-1.save"),"fixture");await writeFile(path.join(roaming,"persistent"),"fixture");
  const found=await findSaveLocations(game,app,{values:["Demo-123"],uncertain:false});
  assert.deepEqual(found.map(x=>[x.id,x.files,x.persistent]),[["local",1,false],["appdata",1,true]]);
  assert.deepEqual((await findSaveLocations(game,app,{values:["Demo-123","Other"],uncertain:false})).map(x=>x.id),["local"]);
  assert.deepEqual((await findSaveLocations(game,app,{values:["Demo-123"],uncertain:true})).map(x=>x.id),["local"]);
}));
test("creates separate verified profile and manifest without altering original saves",()=>fixture(async root=>{
  const source=path.join(root,"saves"),parent=path.join(root,"profiles");
  await mkdir(source);await mkdir(parent);
  await writeFile(path.join(source,"1-1.save"),"fixture save");await writeFile(path.join(source,"persistent"),"fixture persistent");await writeFile(path.join(source,"other.txt"),"not a save");
  const result=await createSaveProfile(source,parent);
  assert.equal(result.files,2);
  const folder=path.join(parent,result.id);
  assert.deepEqual((await readdir(folder)).sort(),["1-1.save","manifest.json","persistent"]);
  const manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8"));
  assert.equal(manifest.kind,"original-copy");
  assert.equal(manifest.entries.length,2);
  await writeFile(path.join(folder,"persistent"),"changed copy");
  assert.equal(await readFile(path.join(source,"persistent"),"utf8"),"fixture persistent");
}));
test("refuses overlapping profile paths and cleans partial copy when idle check fails",()=>fixture(async root=>{
  const source=path.join(root,"saves"),parent=path.join(root,"profiles");
  await mkdir(source);await mkdir(parent);await writeFile(path.join(source,"persistent"),"fixture");
  await assert.rejects(createSaveProfile(source,source));
  let checks=0;
  await assert.rejects(createSaveProfile(source,parent,async()=>{if(++checks>=2)throw Error("Game running");}));
  assert.deepEqual(await readdir(parent),[]);
}));

test("history preserves all copies and labels old manifests without guessing their source",()=>fixture(async root=>{
  const source=path.join(root,"saves"),parent=path.join(root,"profiles");
  await mkdir(source);await mkdir(parent);await writeFile(path.join(source,"persistent"),"fixture");
  const old=await createSaveProfile(source,parent);
  const oldManifest=path.join(parent,old.id,"manifest.json");
  const manifest=JSON.parse(await readFile(oldManifest,"utf8"));delete manifest.origin;await writeFile(oldManifest,JSON.stringify(manifest));
  const a=await createSaveProfile(source,parent,async()=>{},"appdata");
  const b=await createSaveProfile(source,parent,async()=>{},"local");
  await mkdir(path.join(parent,"original-AbCd12"));await writeFile(path.join(parent,"original-AbCd12","persistent"),"legacy");
  const first=await listSaveProfiles(parent),second=await listSaveProfiles(parent);
  assert.equal(first.profiles.length,4);assert.deepEqual(first,second);
  assert.equal(first.profiles.find(x=>x.id===old.id)?.origin,"unknown");
  assert.equal(first.profiles.find(x=>x.id===a.id)?.origin,"appdata");
  assert.equal(first.profiles.find(x=>x.id===b.id)?.origin,"local");
  assert.equal(first.profiles.find(x=>x.id==="original-AbCd12")?.status,"legacy-import");
  assert.equal((await verifyStoredProfile(parent,a.id)).summary.status,"recorded");
  await writeFile(path.join(parent,a.id,"persistent"),"altered");
  await assert.rejects(verifyStoredProfile(parent,a.id));
  await assert.rejects(checkedProfileFolder(parent,"../saves"));
  assert.equal(await readFile(path.join(source,"persistent"),"utf8"),"fixture");
}));

test("restores a recorded backup and retains newer unrelated saves and a reversible safety copy",()=>fixture(async root=>{
  const live=path.join(root,"live"),parent=path.join(root,"profiles");
  await mkdir(live);await mkdir(parent);
  await writeFile(path.join(live,"persistent"),"old persistent");
  const original=await createSaveProfile(live,parent,async()=>{},"local");
  await writeFile(path.join(live,"persistent"),"new persistent");
  await writeFile(path.join(live,"2-1.save"),"new slot");
  await writeFile(path.join(live,"notes.txt"),"untouched");
  await assert.rejects(restoreSaveProfile(parent,original.id,live,"appdata"));
  const restored=await restoreSaveProfile(parent,original.id,live,"local");
  assert.equal(restored.restored,1);
  assert.equal(await readFile(path.join(live,"persistent"),"utf8"),"old persistent");
  assert.equal(await readFile(path.join(live,"2-1.save"),"utf8"),"new slot");
  const safety=await verifyStoredProfile(parent,restored.safetyId);
  assert.equal(await readFile(path.join(safety.folder,"persistent"),"utf8"),"new persistent");
  await restoreSaveProfile(parent,restored.safetyId,live,"local");
  assert.equal(await readFile(path.join(live,"persistent"),"utf8"),"new persistent");
  assert.equal(await readFile(path.join(live,"notes.txt"),"utf8"),"untouched");
  await verifyStoredProfile(parent,original.id);
}));

test("persistent-only capture keeps story slots untouched during activation and preserves original bytes",()=>fixture(async root=>{
  const live=path.join(root,"live"),parent=path.join(root,"profiles");
  await mkdir(live);await mkdir(parent);
  const original=Buffer.from([0x78,0x9c,1,2,3,0,255]);
  await writeFile(path.join(live,"persistent"),original);
  await writeFile(path.join(live,"persistent.bak"),"original backup bytes");
  await writeFile(path.join(live,"1-1.save"),"old story");
  const capture=await createSaveProfile(live,parent,async()=>{},"local","persistent-only");
  assert.equal(capture.files,2);
  const verified=await verifyStoredProfile(parent,capture.id);
  assert.equal(verified.summary.purpose,"persistent-only");
  assert.deepEqual((await readdir(verified.folder)).sort(),["manifest.json","persistent","persistent.bak"]);
  await writeFile(path.join(live,"persistent"),"new progress");
  await writeFile(path.join(live,"1-1.save"),"new story");
  const restored=await restoreSaveProfile(parent,capture.id,live,"local");
  assert.deepEqual(await readFile(path.join(live,"persistent")),original);
  assert.equal(await readFile(path.join(live,"1-1.save"),"utf8"),"new story");
  const safety=await verifyStoredProfile(parent,restored.safetyId);
  assert.equal(safety.summary.purpose,"full");
  assert.equal(await readFile(path.join(safety.folder,"persistent"),"utf8"),"new progress");
}));
