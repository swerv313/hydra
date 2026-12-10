import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { scanRenpyText, scanRenpySource } from "./renpy-source-scan.ts";

test("finds literal developer cheat and gallery code comparisons",()=>{
  const a=scanRenpyText('label cheat_menu:\n    if cheat_code == "TESTCODE42":\n        $ bonus = True\n',"cheats.rpy");
  assert.equal(a.cheats[0]?.code,"TESTCODE42");
  assert.equal(a.cheats[0]?.line,2);
  assert.equal(a.cheats[0]?.purpose,"cheat");
  const b=scanRenpyText('label unlock_gallery:\n    $ code = renpy.input("Enter gallery code")\n    if "GALLERY123" == code:\n        $ persistent.gallery_unlocked = True\n',"gallery.rpy");
  assert.equal(b.cheats[0]?.code,"GALLERY123");
  assert.equal(b.cheats[0]?.purpose,"gallery");
  assert.ok(b.gallery.some(item=>item.kind==="unlock"));
});
test("ignores comments, unrelated comparisons, and payment or auth strings",()=>{
  const source='# if cheat_code == "COMMENT123":\nif username == "someone":\nif code == "UNRELATED":\nif subscription_code == "PAID123":';
  assert.equal(scanRenpyText(source,"script.rpy").cheats.length,0);
  assert.equal(scanRenpyText('if cheat_code == "PAID123":\n    $ premium = True',"cheats.rpy").cheats.length,0);
  assert.equal(scanRenpyText('if cheat_code == computed_value:',"cheats.rpy").cheats.length,0);
  assert.equal(scanRenpyText('screen gallery():\n    $ g = Gallery()\n    $ renpy.replay("scene")',"gallery.rpy").gallery.length,3);
});
test("scans loose source without modifying scripts or opening compiled/archived code",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-renpy-scan-"));
  try{
    const script='if cheat_code == "HELLO123":\n    pass';
    await writeFile(path.join(root,"cheats.rpy"),script);
    await writeFile(path.join(root,"script.rpyc"),"if cheat_code == 'BINARY123'");
    await writeFile(path.join(root,"archive.rpa"),"if cheat_code == 'ARCHIVE123'");
    await mkdir(path.join(root,"saves"));
    await writeFile(path.join(root,"saves","fake.rpy"),"if cheat_code == 'SAVE123'");
    const report=await scanRenpySource(root);
    assert.equal(report.sources,1);
    assert.equal(report.compiled,1);
    assert.equal(report.archives,1);
    assert.deepEqual(report.cheats.map(x=>x.code),["HELLO123"]);
    assert.equal(await readFile(path.join(root,"cheats.rpy"),"utf8"),script);
  }finally{await rm(root,{recursive:true,force:true});}
});
test("linked folders are skipped",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-renpy-links-"));
  try{
    const source=path.join(root,"game"),outside=path.join(root,"outside");
    await mkdir(source);await mkdir(outside);
    await writeFile(path.join(outside,"other.rpy"),"if cheat_code == 'OUTSIDE123'");
    await symlink(outside,path.join(source,"link"),"junction");
    const report=await scanRenpySource(source);
    assert.equal(report.partial,true);
    assert.equal(report.sources,0);
    assert.equal(report.cheats.length,0);
  }finally{await rm(root,{recursive:true,force:true});}
});
