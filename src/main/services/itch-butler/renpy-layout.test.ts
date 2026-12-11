import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { locateRenpyGame } from "./renpy-layout.ts";
async function fixture(run:(root:string)=>Promise<void>){
  const root=await mkdtemp(path.join(await realpath(tmpdir()),"hydra-layout-"));
  try{await run(root);}finally{await rm(root,{recursive:true,force:true});}
}
async function standard(root:string){
  await mkdir(path.join(root,"game"),{recursive:true});
  await mkdir(path.join(root,"renpy"),{recursive:true});
}
test("recognises nested executable below RenPy root",()=>fixture(async root=>{
  const game=path.join(root,"Title"),exe=path.join(game,"lib","windows","Title.exe");
  await standard(game);await mkdir(path.dirname(exe),{recursive:true});await writeFile(exe,"fixture");
  const result=await locateRenpyGame(root,exe);
  assert.ok(result.ok);if(result.ok)assert.equal(result.folder,path.join(game,"game"));
}));
test("recognises separate launcher and unique nested game",()=>fixture(async root=>{
  const exe=path.join(root,"launcher.exe"),game=path.join(root,"release","Title");
  await writeFile(exe,"fixture");await standard(game);
  const result=await locateRenpyGame(root,exe);
  assert.ok(result.ok);if(result.ok)assert.equal(result.folder,path.join(game,"game"));
}));
test("accepts loose script evidence without sibling runtime",()=>fixture(async root=>{
  const exe=path.join(root,"Title.exe");await writeFile(exe,"fixture");await mkdir(path.join(root,"game"));await writeFile(path.join(root,"game","script.rpyc"),"fixture");
  assert.equal((await locateRenpyGame(root,exe)).ok,true);
}));
test("rejects unrelated and ambiguous layouts",()=>fixture(async root=>{
  const exe=path.join(root,"launcher.exe");await writeFile(exe,"fixture");
  assert.equal((await locateRenpyGame(root,exe)).ok,false);
  await standard(path.join(root,"A"));await standard(path.join(root,"B"));
  assert.equal((await locateRenpyGame(root,exe)).ok,false);
}));
