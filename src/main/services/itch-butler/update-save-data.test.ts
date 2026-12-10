import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { preserveUpdateData, isSavePath, isRenpyProgramFile } from "./update-save-data.ts";

async function fixture(run:(oldRoot:string,oldExe:string,newRoot:string,newExe:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),"hydra-update-test-"));
  try{
    const oldRoot=join(root,"old"),newRoot=join(root,"new");
    const oldExe=join(oldRoot,"Game-1.0","Game.exe"),newExe=join(newRoot,"Game-1.1","Game.exe");
    for(const exe of [oldExe,newExe]){
      await mkdir(join(dirname(exe),"renpy"),{recursive:true});
      await mkdir(join(dirname(exe),"game","saves"),{recursive:true});
      await writeFile(exe,"exe");
      await writeFile(join(dirname(exe),"game","options.rpy"),'define config.save_directory = "Game-123"');
    }
    await run(oldRoot,oldExe,newRoot,newExe);
  }finally{await rm(root,{recursive:true,force:true});}
}
test("update migrates standard saves and persistent data across renamed game folders",async()=>{
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    const old=dirname(oldExe),next=dirname(newExe);
    await writeFile(join(old,"game","saves","slot-1.save"),"saved progress");
    await writeFile(join(old,"game","saves","persistent"),"unlocks");
    await writeFile(join(next,"game","saves","slot-1.save"),"bundled empty slot");
    await writeFile(join(old,"game","old.rpa"),"obsolete");
    await writeFile(join(next,"game","new.rpa"),"new code");
    await writeFile(join(old,"game","custom-data.json"),"user data");
    const result=await preserveUpdateData(oldRoot,oldExe,newRoot,newExe,new AbortController().signal);
    await result.verify();
    assert.equal(await readFile(join(next,"game","saves","slot-1.save"),"utf8"),"saved progress");
    assert.equal(await readFile(join(next,"game","saves","persistent"),"utf8"),"unlocks");
    assert.equal(await readFile(join(next,"game","custom-data.json"),"utf8"),"user data");
    await assert.rejects(readFile(join(next,"game","old.rpa")));
    assert.equal(await readFile(join(old,"game","saves","slot-1.save"),"utf8"),"saved progress");
  });
});
test("unknown conflicting data stops the update and keeps original",async()=>{
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    await writeFile(join(dirname(oldExe),"game","profile.json"),"old");
    await writeFile(join(dirname(newExe),"game","profile.json"),"new");
    await assert.rejects(preserveUpdateData(oldRoot,oldExe,newRoot,newExe,new AbortController().signal),/conflicts/);
    assert.equal(await readFile(join(dirname(oldExe),"game","profile.json"),"utf8"),"old");
  });
});
test("save directory changes stop replacement and save classification takes priority",async()=>{
  assert.equal(isSavePath("game/saves/test.rpa"),true);
  assert.equal(isRenpyProgramFile("game/saves/test.rpa"),false);
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    await writeFile(join(dirname(newExe),"game","options.rpy"),'define config.save_directory = "different"');
    await assert.rejects(preserveUpdateData(oldRoot,oldExe,newRoot,newExe,new AbortController().signal),/save directory changed/i);
  });
});
test("changed local save after staging prevents cleanup",async()=>{
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    const save=join(dirname(oldExe),"game","saves","slot.save");
    await writeFile(save,"old");
    const result=await preserveUpdateData(oldRoot,oldExe,newRoot,newExe,new AbortController().signal);
    await writeFile(save,"new");
    await assert.rejects(result.verify(),/changed/i);
  });
});

test("canonical ancestor aliases do not invalidate safe save copies",async()=>{
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    const alias=await mkdtemp(join(tmpdir(),"hydra-update-alias-"));
    try{
      const linked=join(alias,"redirected");
      await symlink(dirname(oldRoot),linked,"junction");
      const from=join(linked,"old"),to=join(linked,"new");
      await writeFile(join(dirname(oldExe),"game","saves","slot.save"),"progress");
      const result=await preserveUpdateData(from,join(from,"Game-1.0","Game.exe"),to,join(to,"Game-1.1","Game.exe"),new AbortController().signal);
      await result.verify();
      assert.equal(await readFile(join(dirname(newExe),"game","saves","slot.save"),"utf8"),"progress");
    }finally{await rm(alias,{recursive:true,force:true});}
  });
});

test("beta backup contains verified migrated data, not a second game installation",async()=>{
  await fixture(async(oldRoot,oldExe,newRoot,newExe)=>{
    const save=join(dirname(oldExe),"game","saves","slot.save");
    await writeFile(save,"progress");
    await writeFile(join(dirname(oldExe),"game","old.rpa"),"old assets");
    const result=await preserveUpdateData(oldRoot,oldExe,newRoot,newExe,new AbortController().signal);
    const backup=await result.backup(join(dirname(oldRoot),"backups"));
    const manifest=JSON.parse(await readFile(join(backup,"manifest.json"),"utf8"));
    assert.equal(manifest.entries.length,1);
    assert.equal(await readFile(join(backup,manifest.entries[0].file),"utf8"),"progress");
    assert.match(manifest.entries[0].sha256,/^[a-f0-9]{64}$/);
    await assert.rejects(result.backup(join(oldRoot,"backup")),/overlaps/);
    await result.verify();
  });
});
