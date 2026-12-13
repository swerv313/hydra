import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inspectInstallation } from "./engines/index.ts";
import { createRegistry, type Installation } from "./engines/registry.ts";
import { renpyAdapter } from "./engines/renpy.ts";
import { scanRenpySource } from "./renpy-source-scan.ts";

async function fixture(run: (install: Installation) => Promise<void>) {
  const folder = await mkdtemp(
    path.join(await realpath(tmpdir()), "hydra-engine-")
  );
  const executable = path.join(folder, "Example.exe");
  try {
    await writeFile(executable, "inert fixture");
    await run({ folder, executable });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
async function renpy(root: string) {
  const game = path.join(root, "game");
  await mkdir(game, { recursive: true });
  await mkdir(path.join(root, "renpy"));
  return game;
}

test("detect returns serializable evidence and never calls the scanner", () =>
  fixture(async (install) => {
    await renpy(install.folder);
    let calls = 0;
    const run = createRegistry([
      {
        async detect(input) {
          const match = await renpyAdapter.detect(input);
          assert.ok(match && "scan" in match);
          return {
            ...match,
            scan: async () => {
              calls++;
              return match.scan();
            },
          };
        },
      },
    ]);
    const found = await run(install, "detect");
    assert.deepEqual(structuredClone(found), {
      ok: true,
      kind: "detected",
      engine: "renpy",
      capabilities: ["script-scan", "save-profiles"],
      evidence: "Ren’Py runtime and game folder",
    });
    assert.equal(calls, 0);
    assert.ok((await run(install, "scan")).ok);
    assert.equal(calls, 1);
  }));

test("registry and direct scanner return the same public candidates, limits and protected diagnostics", () =>
  fixture(async (install) => {
    const game = await renpy(install.folder);
    const source = path.join(game, "gallery.rpy");
    const original =
      'label cheat_menu:\n    if cheat_code == "DEMO42":\n        $ bonus = True';
    await writeFile(source, original);
    await writeFile(
      path.join(game, "warning.rpy"),
      'screen gallery_unlock():\n    textbutton "Unlock gallery" action Show("premium")'
    );
    await writeFile(path.join(game, "bad.rpa"), "invalid");
    const save = path.join(game, "saves", "persistent");
    await mkdir(path.dirname(save));
    await writeFile(save, "fixture");
    const direct = await scanRenpySource(game);
    const result = await inspectInstallation(install, "scan");
    assert.ok(
      result.ok && result.kind === "scanned" && result.engine === "renpy"
    );
    assert.deepEqual(result.report, direct);
    assert.deepEqual(
      result.report.cheats.map((c) => c.code),
      ["DEMO42"]
    );
    assert.ok(result.diagnostics.includes("partial"));
    assert.ok(result.diagnostics.includes("excluded"));
    assert.equal(await readFile(source, "utf8"), original);
    assert.equal(await readFile(save, "utf8"), "fixture");
  }));

test("unknown layouts and a lone DLL do not dispatch to Ren’Py", () =>
  fixture(async (install) => {
    await writeFile(path.join(install.folder, "UnityPlayer.dll"), "fixture");
    const result = await inspectInstallation(install, "scan");
    assert.ok(!result.ok && result.reason === "unknown");
    assert.equal("report" in result, false);
  }));

test("Unity evidence is unsupported and conflicting engines are ambiguous", () =>
  fixture(async (install) => {
    const data = path.join(install.folder, "Example_Data");
    await mkdir(data);
    await writeFile(path.join(install.folder, "UnityPlayer.dll"), "fixture");
    await writeFile(path.join(data, "globalgamemanagers"), "fixture");
    const unity = await inspectInstallation(install, "scan");
    assert.ok(
      !unity.ok && unity.reason === "unsupported" && unity.engine === "unity"
    );
    await renpy(install.folder);
    const conflict = await inspectInstallation(install, "scan");
    assert.ok(!conflict.ok && conflict.reason === "ambiguous");
    assert.equal(conflict.evidence.length, 2);
    assert.equal("report" in conflict, false);
  }));

test("ambiguous nested games never dispatch", () =>
  fixture(async (install) => {
    for (const name of ["A", "B"]) await renpy(path.join(install.folder, name));
    const result = await inspectInstallation(install, "scan");
    assert.ok(!result.ok && result.reason === "ambiguous");
  }));

test("missing, external and linked executable paths fail closed", () =>
  fixture(async (install) => {
    await renpy(install.folder);
    for (const executable of [
      path.join(install.folder, "missing.exe"),
      process.execPath,
      install.folder,
    ]) {
      const result = await inspectInstallation(
        { ...install, executable },
        "scan"
      );
      assert.ok(!result.ok && result.reason === "inaccessible");
    }
    const link = path.join(install.folder, "alias");
    await symlink(path.dirname(install.executable), link, "junction");
    const result = await inspectInstallation(
      { ...install, executable: path.join(link, "Example.exe") },
      "scan"
    );
    assert.ok(!result.ok && result.reason === "inaccessible");
  }));

test("unreadable competing evidence stops selection and hides error details", () =>
  fixture(async (install) => {
    await renpy(install.folder);
    const run = createRegistry([
      renpyAdapter,
      {
        async detect() {
          throw Error("private path");
        },
      },
    ]);
    const result = await run(install, "scan");
    assert.ok(!result.ok && result.reason === "inaccessible");
    assert.doesNotMatch(result.message, /private path/);
  }));

test("search limit is distinct from unsupported or unknown", () =>
  fixture(async (install) => {
    await mkdir(path.join(install.folder, ...Array(10).fill("deep")), {
      recursive: true,
    });
    const result = await inspectInstallation(install, "detect");
    assert.ok(!result.ok && result.reason === "limited");
  }));

test("loose-script entry limit distinguishes a complete search from truncation", () =>
  fixture(async (install) => {
    const game = path.join(install.folder, "game");
    await mkdir(game);
    for (let start = 0; start < 1000; start += 50) {
      await Promise.all(
        Array.from({ length: 50 }, (_, i) =>
          writeFile(path.join(game, String(start + i)), "")
        )
      );
    }
    const complete = await inspectInstallation(install, "detect");
    assert.ok(!complete.ok && complete.reason === "unknown");
    await writeFile(path.join(game, "overflow"), "");
    const truncated = await inspectInstallation(install, "scan");
    assert.ok(!truncated.ok && truncated.reason === "limited");
    assert.equal("report" in truncated, false);
  }));

test("nested layout depth limit prevents dispatch to a competing clear layout", () =>
  fixture(async (install) => {
    const boundary = path.join(install.folder, "A", "game", "a", "b", "c");
    await mkdir(path.join(boundary, "saves"), { recursive: true });
    const ignored = await inspectInstallation(install, "detect");
    assert.ok(!ignored.ok && ignored.reason === "unknown");
    await mkdir(path.join(boundary, "deeper"));
    await writeFile(path.join(boundary, "deeper", "script.rpy"), "pass");
    const truncated = await inspectInstallation(install, "detect");
    assert.ok(!truncated.ok && truncated.reason === "limited");
    await renpy(path.join(install.folder, "B"));
    const competing = await inspectInstallation(install, "scan");
    assert.ok(!competing.ok && competing.reason === "limited");
    assert.equal("report" in competing, false);
  }));

import { addCodeRecord, parseCodeRecords, removeCodeRecord } from "./engines/code-records.ts";
test("user-entered codes remain separate records and preserve exact text",()=>{
  const id="12345678-1234-1234-1234-123456789abc";
  const records=addCodeRecord([],id," Official demo ","Demo42!");
  assert.deepEqual(parseCodeRecords(JSON.stringify(records)),[{id,label:"Official demo",code:"Demo42!"}]);
  assert.throws(()=>addCodeRecord(records,id,"duplicate","Demo42!"));
  assert.throws(()=>addCodeRecord([],id,"bad","line\nbreak"));
  assert.deepEqual(removeCodeRecord(records,id),[]);
  assert.throws(()=>parseCodeRecords('{"bad":true}'));
  assert.throws(()=>parseCodeRecords(JSON.stringify([...records,...records])));
});
