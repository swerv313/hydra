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
import { compiledExpressions } from "./renpy-packed-data.ts";

// Fixtures produced by Python pickle protocol 4 and zlib using the documented RPA-3 and RPC2 layouts.
// All strings and archive members are synthetic test data.
const rpcFixture=Buffer.from("UkVOUFkgUlBDMgEAAAAiAAAAOwAAAAAAAAAAAAAAAAAAAHica2CZqsMAAbFTNHokkjNSE0vik/NTUhVsbRWUAhydvV1dTIyUpvRwuifm5KQWVWpoTknVAwCJaw9/","base64");
const archiveFixture=Buffer.from("UlBBLTMuMCAwMDAwMDAwMDAwMDAwMGE2IGRlYWRiZWVmCmlmIGNoZWF0X2NvZGUgPT0gIkFSQ0hJVkU0MiI6CiAgICBwYXNzClJFTlBZIFJQQzIBAAAAIgAAADsAAAAAAAAAAAAAAAAAAAB4nGtgmarDAAGxUzR6JJIzUhNL4pPzU1IVbG0VlAIcnb1dXUyMlKb0cLon5uSkFlVqaE5J1QMAiWsPf3ica2CZ6skAAbVTNHq4kjNSE0uK9YoKKqfETuliPbtv7T2GLtYTIMqZYUr7lMQezvTE3FSQgmSwimUQFZtAVAYzUEGpHgAOkyGC","base64");
test("reads compiled expressions without executing pickle",()=>{
  assert.deepEqual(compiledExpressions(rpcFixture),['cheat_code == "PACKED42"',"Gallery()"]);
  assert.throws(()=>compiledExpressions(Buffer.from("broken")));
});
test("scans RPA source and RPC2 compiled entries directly without extraction",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-packed-scan-"));
  try{
    const archive=path.join(root,"scripts.rpa");
    await writeFile(archive,archiveFixture);
    const report=await scanRenpySource(root);
    assert.equal(report.archivesRead,1);
    assert.equal(report.compiledRead,1);
    assert.equal(report.sources,1);
    assert.deepEqual(report.cheats.map(x=>x.code).sort(),["ARCHIVE42","PACKED42"]);
    assert.equal(report.cheats.find(x=>x.code==="PACKED42")?.line,0);
    assert.ok(report.gallery.some(x=>x.kind==="gallery"));
    assert.deepEqual(await readFile(archive),archiveFixture);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("describes literal effects and identifies the existing cheat menu",()=>{
  const r=scanRenpyText('label cheat_menu:\n    $ code = renpy.input("Enter cheat code")\n    if code == "DEMO42":\n        $ money += 1000\n    elif code == "DEMO43":\n        $ energy = 100\n',"cheats.rpy");
  assert.equal(r.cheats[0]?.entry,"cheat_menu");
  assert.equal(r.cheats[0]?.effect,"Adds 1000 to an in-game currency variable");
  assert.equal(r.cheats[1]?.effect,"Sets a game statistic to 100");
});
test("classifies gallery progression evidence without changing flags",()=>{
  const r=scanRenpyText('screen gallery():\n    if persistent.gallery_open:\n        text "Gallery"\n    $ g.condition("persistent.gallery_open")\n    $ g.unlock("demo_image")\n    $ renpy.seen_label("demo_scene")',"gallery.rpy");
  assert.ok(r.gallery.some(x=>x.mechanism==="persistent"));
  assert.ok(r.gallery.some(x=>x.mechanism==="seen"));
});
test("does not report codes from payment-dependent branch bodies",()=>{
  const r=scanRenpyText('label cheat_menu:\n    if cheat_code == "FIXTURE42":\n        $ premium = True\n        $ money = 1000',"cheats.rpy");
  assert.equal(r.cheats.length,0);
});
test("reports result truncation separately from file coverage",()=>{
  const r=scanRenpyText(Array.from({length:110},(_,i)=>"screen gallery_"+i+"():").join("\n"),"gallery.rpy");
  assert.equal(r.gallery.length,100);
  assert.equal(r.resultsLimited,true);
});

test("reports gallery field name evidence without treating it as a writable value",()=>{
  const r=scanRenpyText('screen gallery():\n    if persistent.gallery_progress:\n        text "Gallery"',"gallery.rpy");
  assert.deepEqual(r.galleryFields,[{name:"gallery_progress",file:"gallery.rpy",line:2}]);
  const restricted=scanRenpyText('screen gallery():\n    if persistent.gallery_progress:\n        text "Gallery"\n    if premium:\n        pass',"gallery.rpy");
  assert.equal(restricted.galleryFields.length,0);
});

test("reports custom gallery condition field names without inferring values",()=>{
  const r=scanRenpyText('screen gallery():\n    if persistent.chapters_done:\n        text "Example"\n    if persistent._seen_images:\n        pass',"gallery.rpy");
  assert.deepEqual(r.galleryFields.map(x=>x.name),["chapters_done","_seen_images"]);
});

import { traceGalleryMenus } from "./renpy-gallery-trace.ts";
const demoMenu={file:"ui/gallery.rpy",source:'screen gallery():\n    textbutton "Unlock gallery" action Call("bonus_entry")'};
const demoHandler={file:"logic/bonus.rpy",source:'label bonus_entry:\n    $ reply = renpy.input("Enter code").strip()\n    if reply.lower() == "demo42":\n        $ persistent.gallery_open = True\n        $ renpy.save_persistent()'};
test("traces a gallery button across files to a simple ordinary gameplay literal",()=>{
  const result=traceGalleryMenus([demoMenu,demoHandler]);
  assert.equal(result.hits.length,1);
  assert.equal(result.hits[0].code,"demo42");
  assert.equal(result.hits[0].entry,"gallery");
  assert.equal(result.hits[0].file,"logic/bonus.rpy");
  assert.equal(result.evidence[0].status,"linked");
});
test("follows static call chains and named literal definitions",()=>{
  const r=traceGalleryMenus([demoMenu,{file:"logic/entry.rpy",source:'label bonus_entry:\n    call bonus_check'},{file:"logic/check.rpy",source:'define demo_value = "DEMO99"\nlabel bonus_check:\n    $ response = renpy.input("Code")\n    if response == demo_value:\n        $ persistent.replay_open = True'}]);
  assert.equal(r.hits[0]?.code,"DEMO99");
  assert.equal(r.evidence.length,2);
});
test("traces simple function actions but refuses protected effects and ambiguous targets",()=>{
  const menu={file:"gallery.rpy",source:'screen gallery():\n    textbutton "Unlock gallery" action Function(bonus_check)'};
  const valid={file:"bonus.rpy",source:'init python:\n    def bonus_check():\n        answer = renpy.input("Code")\n        if answer == "DEMO88":\n            persistent.gallery_open = True'};
  assert.equal(traceGalleryMenus([menu,valid]).hits[0]?.code,"DEMO88");
  assert.equal(traceGalleryMenus([menu,valid,{...valid,file:"duplicate.rpy"}]).hits.length,0);
  assert.equal(traceGalleryMenus([menu,{...valid,source:valid.source+"\n            persistent.premium = True"}]).hits.length,0);
  assert.equal(traceGalleryMenus([menu,{...valid,source:valid.source+"\n            unknown_operation()"}]).hits.length,0);
  assert.equal(traceGalleryMenus([menu,{...valid,source:valid.source.replace('answer = renpy.input("Code")','answer = "unrelated"')}]).hits.length,0);
});
test("integrates cross-file trace in the installed source scanner",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-renpy-trace-"));
  try{
    await writeFile(path.join(root,"gallery.rpy"),demoMenu.source);
    await writeFile(path.join(root,"bonus.rpy"),demoHandler.source);
    const report=await scanRenpySource(root);
    assert.equal(report.cheats.find(x=>x.code==="demo42")?.entry,"gallery");
    assert.equal(report.galleryTrace[0]?.target,"bonus_entry");
    assert.equal(await readFile(path.join(root,"bonus.rpy"),"utf8"),demoHandler.source);
  }finally{await rm(root,{recursive:true,force:true});}
});

const screenDemo = [
  "screen gallery():",
  '    default answer = ""',
  '    input value ScreenVariableInputValue("answer")',
  '    if answer.strip() == "DEMO42":',
  '        textbutton "Unlock gallery" action SetField(persistent, "gallery_open", True)',
].join("\n");

test("links a screen-bound gallery input to a guarded gameplay button", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hydra-gallery-screen-"));
  try {
    await writeFile(path.join(root, "gallery.rpy"), screenDemo);
    const report = await scanRenpySource(root);
    const hit = report.cheats.find(item => item.code === "DEMO42");
    assert.equal(hit?.entry, "gallery");
    assert.equal(hit?.line, 4);
    assert.match(hit?.effect ?? "", /Button sets/);
    assert.equal(await readFile(path.join(root, "gallery.rpy"), "utf8"), screenDemo);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test("screen tracing requires a matching input and one ordinary gallery action", () => {
  for (const source of [
    screenDemo.replace('Value("answer")', 'Value("other")'),
    screenDemo.replace("gallery_open", "other_setting"),
    screenDemo.replace("Unlock gallery", "Unlock premium gallery"),
    screenDemo.replace("True)", "False)"),
    screenDemo + "\n        timer 1 action Function(other)",
    screenDemo.replace("    if answer", "screen gallery_unlock():\n    if answer"),
  ]) {
    assert.deepEqual(traceGalleryMenus([{file: "gallery.rpy", source}]).hits, []);
  }
});

test("retains later unlock menu references after the general reference cap",()=>{
  const source=Array.from({length:130},(_,i)=>"screen gallery_"+i+"():").join("\n")+"\nscreen unlock_gallery():\n    text \"Unlock gallery\"";
  const report=scanRenpyText(source,"gallery.rpy");
  assert.equal(report.gallery.length,100);
  assert.equal(report.resultsLimited,true);
  assert.equal(report.gallery[0].kind,"unlock");
  assert.ok(report.gallery.some(x=>x.line===131));
});
test("retains unlock references across installed source files",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-renpy-ranking-"));
  try{
    await writeFile(path.join(root,"a_gallery.rpy"),Array.from({length:120},(_,i)=>"screen gallery_"+i+"():").join("\n"));
    await writeFile(path.join(root,"z_gallery.rpy"),"screen unlock_gallery():\n    textbutton \"Unlock gallery\" action Show(\"demo_input\")");
    const report=await scanRenpySource(root);
    assert.equal(report.gallery.length,100);
    assert.equal(report.gallery[0].kind,"unlock");
    assert.ok(report.gallery.some(x=>x.file==="z_gallery.rpy"));
  }finally{await rm(root,{recursive:true,force:true});}
});
test("menu diagnostics report aggregate evidence without exposing protected source",()=>{
  const r=traceGalleryMenus([
    {file:"gallery.rpy",source:'screen gallery():\n    textbutton "Unlock gallery" action Show("bonus")\n    input value ScreenVariableInputValue("answer")\n    text "premium"'},
    {file:"replay.rpy",source:'screen replay():\n    text "Unlock gallery"\n    input:\n        length 20'}
  ]);
  assert.deepEqual(r.diagnostics,{menuScopes:2,inputScopes:2,actionScopes:1,excludedScopes:1,unsupportedScopes:0,menuIndicatorFiles:1,outsideIndicatorFiles:0,uncertainIndicatorFiles:0});
  assert.equal(r.hits.length,0);
  assert.equal(r.evidence.length,0);
});

test("distinguishes warning placement without making excluded codes available",()=>{
  const separate=screenDemo+"\n\nscreen account_settings():\n    text \"premium\"";
  const direct=screenDemo.replace("Unlock gallery","Unlock premium gallery");
  const unknown=screenDemo+"\n# premium\n\"\"\"ambiguous multiline source\"\"\"";
  const report=traceGalleryMenus([
    {file:"gallery.rpy",source:separate},
    {file:"replay.rpy",source:direct},
    {file:"gallery_extra.rpy",source:unknown}
  ]);
  assert.equal(report.diagnostics.excludedScopes,3);
  assert.equal(report.diagnostics.menuIndicatorFiles,1);
  assert.equal(report.diagnostics.outsideIndicatorFiles,1);
  assert.equal(report.diagnostics.uncertainIndicatorFiles,1);
  assert.deepEqual(report.hits,[]);
  assert.deepEqual(report.evidence,[]);
  assert.ok(!JSON.stringify(report).includes("DEMO42"));
});
test("keeps ordinary gameplay tracing functional alongside excluded files",()=>{
  const report=traceGalleryMenus([
    {file:"gallery.rpy",source:screenDemo},
    {file:"other_gallery.rpy",source:screenDemo.replace("Unlock gallery","Unlock premium gallery").replace("DEMO42","BLOCKED42")}
  ]);
  assert.equal(report.hits.length,1);
  assert.equal(report.hits[0].code,"DEMO42");
  assert.equal(report.diagnostics.menuIndicatorFiles,1);
  assert.ok(!JSON.stringify(report).includes("BLOCKED42"));
});

test("recognises standard gallery methods on a directly declared Gallery object",()=>{
  const r=scanRenpyText('init python:\n    photos = Gallery()\n    photos.button("example")\n    photos.image("example")\n    photos.allprior()\n    unrelated.button("other")',"extras.rpy");
  assert.ok(r.gallery.some(x=>x.line===3&&x.summary==="Standard Ren’Py Gallery API reference"));
  assert.ok(r.gallery.some(x=>x.line===5&&x.mechanism==="seen"));
  assert.ok(!r.gallery.some(x=>x.line===6));
});
test("does not disclose literal codes from a file with distant access-control indicators",()=>{
  const source='label cheat_menu:\n    if cheat_code == "DEMO42":\n        pass\n'+Array(20).fill("    pass").join("\n")+'\nlabel premium_menu:\n    pass';
  assert.deepEqual(scanRenpyText(source,"extras.rpy").cheats,[]);
});

import { deflateSync } from "node:zlib";
function compiledStringFixture(strings:string[]){
  const raw=Buffer.concat([Buffer.from([0x80,4,0x5d,0x28]),...strings.map(s=>{
    const b=Buffer.from(s);return Buffer.concat([Buffer.from([0x8c,b.length]),b]);
  }),Buffer.from([0x65,0x2e])]);
  return deflateSync(raw);
}
test("recognises compiled seen-content references and withholds candidates when access warnings appear elsewhere",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-compiled-evidence-"));
  try{
    const file=path.join(root,"gallery.rpyc");
    await writeFile(file,compiledStringFixture(['renpy.seen_label("demo")','cheat_code == "DEMO42"','premium']));
    const report=await scanRenpySource(root);
    assert.equal(report.compiledRead,1);
    assert.equal(report.compiledExcluded,1);
    assert.ok(report.gallery.some(x=>x.mechanism==="seen"));
    assert.deepEqual(report.cheats,[]);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("reports gallery families and compiled format coverage without exposing restricted source",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-compatibility-"));
  try{
    await writeFile(path.join(root,"standard.rpy"),'init python:\n    photos = Gallery()\n    photos.button("demo")');
    await writeFile(path.join(root,"custom.rpy"),'screen memories():\n    text "Memories"\n    textbutton "Replay" action Replay("demo")');
    await writeFile(path.join(root,"restricted.rpy"),'screen gallery():\n    text "premium"');
    await writeFile(path.join(root,"legacy.rpyc"),compiledStringFixture(['Gallery()']));
    await writeFile(path.join(root,"rpc.rpyc"),rpcFixture);
    await writeFile(path.join(root,"broken.rpyc"),"not compressed");
    const report=await scanRenpySource(root);
    assert.deepEqual(report.compatibility,{standardGalleryFiles:1,customScreenFiles:1,mixedGalleryFiles:0,namedGalleryLabelFiles:0,replayFiles:1,compiledGalleryFiles:2,rpc2Files:1,legacyCompiledFiles:1,sourceFilesFound:3,limitSkips:0,readFailures:1,linkedPaths:0,traversalLimited:false});
    assert.equal(report.partial,true);
    assert.equal(report.compiledRead,2);
  }finally{await rm(root,{recursive:true,force:true});}
});
test("counts oversized loose source as a limit skip, not a read failure",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-coverage-"));
  try{
    await writeFile(path.join(root,"huge.rpy"),Buffer.alloc(2*1024*1024+1));
    const report=await scanRenpySource(root);
    assert.equal(report.sources,0);
    assert.equal(report.compatibility?.sourceFilesFound,1);
    assert.equal(report.compatibility?.limitSkips,1);
    assert.equal(report.compatibility?.readFailures,0);
    assert.equal(report.partial,true);
  }finally{await rm(root,{recursive:true,force:true});}
});
test("compiled byte strings can trigger conservative access exclusion without expanding extraction",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-warning-"));
  try{
    const code=Buffer.from('cheat_code == "DEMO42"');
    const warning=Buffer.from("premium");
    const raw=Buffer.concat([Buffer.from([0x80,4,0x5d,0x28,0x8c,code.length]),code,Buffer.from([0x43,warning.length]),warning,Buffer.from([0x65,0x2e])]);
    await writeFile(path.join(root,"demo.rpyc"),deflateSync(raw));
    const report=await scanRenpySource(root);
    assert.equal(report.compiledRead,1);
    assert.equal(report.compiledExcluded,1);
    assert.deepEqual(report.cheats,[]);
  }finally{await rm(root,{recursive:true,force:true});}
});

import { groupGalleryFindings, filterGalleryGroups, describeScanCoverage } from "../../../shared/renpy-findings.ts";
import type { GalleryReference } from "../../../shared/renpy-report";

test("groups matching retained source and compiled references without losing evidence",()=>{
  const ref=(file:string,line:number,kind:GalleryReference["kind"]="gallery"):GalleryReference=>({file,line,kind,mechanism:"menu",summary:"Feature reference"});
  const refs=[ref("ui\\gallery.rpy",2),ref("ui\\gallery.rpy",12),ref("ui/gallery.rpyc",0),ref("other/gallery.rpyc",0),ref("scripts.rpa :: ui/gallery.rpyc",0),ref("ui/gallery.rpyc",0,"replay")];
  const groups=groupGalleryFindings(refs);
  assert.equal(groups.length,4);
  assert.deepEqual(groups[0].source.map(x=>x.line),[2,12]);
  assert.equal(groups[0].compiled.length,1);
  assert.equal(groups.flatMap(g=>[...g.source,...g.compiled]).length,refs.length);
  assert.equal(filterGalleryGroups(groups,"UI/GALLERY.RPYC","gallery","menu","both").length,1);
  assert.equal(filterGalleryGroups(groups,"","replay","all","compiled").length,1);
  assert.equal(filterGalleryGroups(groups,"","gallery","seen","all").length,0);
  assert.equal(filterGalleryGroups(groups,"scripts.rpa","all","all","compiled").length,1);
});
test("distinguishes file coverage from retention and trace limits",()=>{
  const report={partial:false,resultsLimited:true,traceLimited:false,sources:102,compiled:102,compiledRead:102,archives:1,archivesRead:1};
  const status=describeScanCoverage(report);
  assert.match(status.coverage,/All discovered/);
  assert.match(status.results,/capped/);
  assert.match(status.trace,/not reached/);
  assert.match(describeScanCoverage({...report,compiledRead:101}).coverage,/Partial/);
  assert.match(describeScanCoverage({...report,traceLimited:true}).trace,/incomplete/);
});
test("counts mixed gallery API and named screen evidence plus named labels, excluding restricted files",async()=>{
  const root=await mkdtemp(path.join(tmpdir(),"hydra-gallery-family-"));
  try{
    await writeFile(path.join(root,"mixed.rpy"),'init python:\n    photos = Gallery()\nscreen memories():\n    text "Example"\nlabel gallery_demo:\n    pass');
    await writeFile(path.join(root,"blocked.rpy"),'label gallery_demo:\n    text "premium"');
    const report=await scanRenpySource(root);
    assert.equal(report.compatibility?.standardGalleryFiles,1);
    assert.equal(report.compatibility?.customScreenFiles,0);
    assert.equal(report.compatibility?.mixedGalleryFiles,1);
    assert.equal(report.compatibility?.namedGalleryLabelFiles,1);
  }finally{await rm(root,{recursive:true,force:true});}
});
