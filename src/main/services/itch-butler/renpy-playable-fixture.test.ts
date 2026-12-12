import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { exportPlayableFixture } from "./renpy-playable-fixture.ts";
test("exports isolated demo projects with distinct save directories and fixed JSON profiles",async()=>{
  const root=await mkdtemp(path.join(await realpath(tmpdir()),"hydra-playable-qa-"));
  try{
    const a=await exportPlayableFixture(root),b=await exportPlayableFixture(root);
    assert.notEqual(a,b);
    const script=await readFile(path.join(a,"game","script.rpy"),"utf8");
    const other=await readFile(path.join(b,"game","script.rpy"),"utf8");
    assert.notEqual(script,other);
    assert.match(script,/define config\.save_directory = "HydraGalleryQA-/);
    assert.match(script,/renpy\.save_persistent\(\)/);
    assert.deepEqual(JSON.parse(await readFile(path.join(a,"game","original.json"),"utf8")),{schema:"hydra-gallery-qa-v1",red:true,green:false,blue:false});
    assert.deepEqual(JSON.parse(await readFile(path.join(a,"game","unlocked.json"),"utf8")),{schema:"hydra-gallery-qa-v1",red:true,green:true,blue:true});
  }finally{await rm(root,{recursive:true,force:true});}
});
