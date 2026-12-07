import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, realpath, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readInstallParent, rememberInstallParent, validateInstallParent } from "./zip-install-preferences.ts";

test("remembered folder survives reloading and can be replaced", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(),"hydra-zip-pref-")));
  try {
    const file = join(root,"preference.json");
    const first = join(root,"first");
    const second = join(root,"second");
    await mkdir(first); await mkdir(second);
    assert.equal(await readInstallParent(file),undefined);
    assert.equal(await rememberInstallParent(file,first),true);
    assert.equal(await readInstallParent(file),first);
    assert.equal(await rememberInstallParent(file,second),true);
    assert.equal(await readInstallParent(file),second);
    await rm(second,{recursive:true});
    assert.equal(await readInstallParent(file),undefined);
    await writeFile(file,"{broken");
    assert.equal(await readInstallParent(file),undefined);
    assert.equal(await validateInstallParent("relative"),undefined);
    const link = join(root,"linked");
    await symlink(first,link,"junction");
    assert.equal(await validateInstallParent(link),undefined);
  } finally { await rm(root,{recursive:true,force:true}); }
});
