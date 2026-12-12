import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyRenpySave, allowedRenpySave } from "./renpy-save-copy.ts";
test("creates independent verified copies without altering the source",async()=>{
  const root=await mkdtemp(path.join(await import("node:fs/promises").then(m=>m.realpath(tmpdir())),"hydra-save-copy-"));
  try{
    const source=path.join(root,"persistent");
    const parent=path.join(root,"profiles");
    await writeFile(source,"original fixture");
    const a=await copyRenpySave(source,parent);
    const b=await copyRenpySave(source,parent);
    assert.equal(a.sha256,b.sha256);
    assert.equal(a.bytes,16);
    const folders=await readdir(parent);
    assert.equal(folders.length,2);
    await writeFile(path.join(parent,folders[0],"persistent"),"changed copy");
    assert.equal(await readFile(source,"utf8"),"original fixture");
    assert.equal(await readFile(path.join(parent,folders[1],"persistent"),"utf8"),"original fixture");
  }finally{await rm(root,{recursive:true,force:true});}
});
test("rejects non-save files and directories",async()=>{
  assert.equal(allowedRenpySave("1-1-LT1.save"),true);
  assert.equal(allowedRenpySave("persistent.bak"),true);
  assert.equal(allowedRenpySave("../bad.save"),false);
  assert.equal(allowedRenpySave("script.rpy"),false);
  const root=await mkdtemp(path.join(tmpdir(),"hydra-save-invalid-"));
  try{
    const directory=path.join(root,"fake.save");
    await mkdir(directory);
    await assert.rejects(copyRenpySave(directory,path.join(root,"profiles")));
  }finally{await rm(root,{recursive:true,force:true});}
});
