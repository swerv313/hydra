import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planZipTransfer, copyZipTransfer } from "./zip-transfer-files.ts";

test("copy nested installation and report byte progress without removing source", async () => {
  const root = await mkdtemp(join(tmpdir(),"hydra-zip-transfer-"));
  try {
    const source = join(root,"source"), dest = join(root,"dest");
    await mkdir(source); await mkdir(dest); await mkdir(join(source,"game")); await mkdir(join(source,"game","empty"));
    await writeFile(join(source,"game","Game.exe"),"game");
    await writeFile(join(source,".hydra-itch-install-marker"),"marker");
    const controller = new AbortController();
    const plan = await planZipTransfer(source,controller.signal);
    assert.equal(plan.total,10);
    const progress: number[] = [];
    await copyZipTransfer(source,dest,plan,controller.signal,value=>progress.push(value));
    assert.equal(progress.at(-1),10);
    assert.equal(await readFile(join(dest,"game","Game.exe"),"utf8"),"game");
    assert.equal(await readFile(join(dest,".hydra-itch-install-marker"),"utf8"),"marker");
    assert.equal(await readFile(join(source,"game","Game.exe"),"utf8"),"game");
    await assert.rejects(copyZipTransfer(source,dest,plan,controller.signal,()=>{}));
    controller.abort();
    await assert.rejects(planZipTransfer(source,controller.signal));
    await symlink(dest,join(source,"link"),"junction");
    await assert.rejects(planZipTransfer(source,new AbortController().signal),/link/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
