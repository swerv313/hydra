import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseExecutable, isGameExecutableCandidate, scanZipExecutables } from "./zip-executable.ts";

test("single game is suggested even alongside known helpers", () => {
  assert.equal(chooseExecutable(["Game.exe","UnityCrashHandler64.exe","_CommonRedist/vcredist_x64.exe","unins000.exe"]),"Game.exe");
  assert.equal(chooseExecutable(["folder\\Game.EXE","folder\\crashpad_handler.exe"]),"folder\\Game.EXE");
  assert.equal(chooseExecutable(["Game.exe","GameDX12.exe"]),null);
  assert.equal(chooseExecutable(["setup.exe","uninstall.exe","_redist/dxsetup.exe"]),null);
  assert.equal(chooseExecutable([]),null);
  assert.equal(isGameExecutableCandidate("Game.txt"),false);
  assert.equal(isGameExecutableCandidate("support/launcher.exe"),false);
  assert.equal(isGameExecutableCandidate("Game/Adventure.exe"),true);
});

test("scan nested ZIP files without following directory links", async () => {
  const root = await mkdtemp(join(tmpdir(),"hydra-exe-test-"));
  try {
    const game = join(root,"game");
    const outside = join(root,"outside");
    await mkdir(game); await mkdir(outside);
    await writeFile(join(game,"Game.exe"),"fixture");
    await mkdir(join(game,"redist"));
    await writeFile(join(game,"redist","vcredist_x64.exe"),"fixture");
    await writeFile(join(outside,"Other.exe"),"fixture");
    await symlink(outside,join(game,"linked"),"junction");
    const first = await scanZipExecutables(game);
    assert.equal(first.suggested,"Game.exe");
    assert.equal(first.candidates.length,2);
    await writeFile(join(game,"Alternative.exe"),"fixture");
    assert.equal((await scanZipExecutables(game)).suggested,null);
    assert.deepEqual(await scanZipExecutables(join(root,"missing")),{candidates:[],suggested:null});
  } finally { await rm(root,{recursive:true,force:true}); }
});
