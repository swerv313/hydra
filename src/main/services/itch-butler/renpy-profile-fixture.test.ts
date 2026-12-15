import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, realpath, rm, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { runProfileFixture } from "./renpy-profile-fixture.ts";
test("synthetic profile generation, verification and export workflow",async()=>{
  const root=await mkdtemp(path.join(await realpath(tmpdir()),"hydra-gallery-qa-"));
  try{
    await writeFile(path.join(root,"unrelated.txt"),"preserve");
    const result=await runProfileFixture(root);
    assert.equal(result.checks.length,8);
    for(const check of result.checks)assert.equal(check.pass,true,check.label);
    assert.equal(result.before,1);assert.equal(result.after,3);
    assert.equal(result.chapterBefore,result.chapterAfter);
    assert.deepEqual(await readdir(root),["unrelated.txt"]);
    assert.equal(await readFile(path.join(root,"unrelated.txt"),"utf8"),"preserve");
  }finally{await rm(root,{recursive:true,force:true});}
});
