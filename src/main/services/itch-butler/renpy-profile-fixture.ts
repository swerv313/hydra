import { deflateSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createSaveProfile, verifyStoredProfile } from "./renpy-save-profile.ts";
import { inspectPersistent } from "./renpy-persistent-inspect.ts";

const sceneNames=["fixture_scene_red","fixture_scene_green","fixture_scene_blue"] as const;
const fieldNames=[...sceneNames,"fixture_story_chapter"];
const saveBytes=Buffer.from("Synthetic Hydra QA story save. Not a playable save.\n");
type DemoState={scenes:boolean[];chapter:number};
type Check={label:string;pass:boolean};
export type ProfileFixtureResult={checks:Check[];before:number;after:number;chapterBefore:number;chapterAfter:number};

// A fixed, synthetic schema only. This is not a serializer for arbitrary
// games, and never accepts a path or bytes from a real game.
function encodeDemo(state:DemoState){
  const items:Buffer[]=[Buffer.from([0x80,0x02,0x63]),Buffer.from("renpy.persistent\nPersistent\n"),Buffer.from([0x29,0x81,0x7d,0x28])];
  function key(name:string){
    const b=Buffer.from(name),length=Buffer.alloc(4);length.writeUInt32LE(b.length);
    items.push(Buffer.from([0x58]),length,b);
  }
  for(const [i,name] of sceneNames.entries()){
    key(name);items.push(Buffer.from([state.scenes[i]?0x88:0x89]));
  }
  key("fixture_story_chapter");
  const integer=Buffer.alloc(5);integer[0]=0x4a;integer.writeInt32LE(state.chapter,1);items.push(integer,Buffer.from([0x75,0x62,0x2e]));
  return deflateSync(Buffer.concat(items));
}
function readDemo(data:Buffer):DemoState{
  const result=inspectPersistent(data,fieldNames);
  if(result.format!=="zlib-pickle"||result.trailingData||result.state?.structure!=="persistent-state")throw Error("Unexpected synthetic fixture format.");
  const fields=result.state.fields;
  const chapter=fields.find(f=>f.name==="fixture_story_chapter");
  if(chapter?.kind!=="integer"||typeof chapter.value!=="number")throw Error("Missing fixture story value.");
  const scenes=sceneNames.map(name=>{
    const field=fields.find(f=>f.name===name);
    if(field?.kind!=="boolean"||typeof field.value!=="boolean")throw Error("Missing fixture scene value.");
    return field.value;
  });
  return {chapter:chapter.value,scenes};
}
const count=(state:DemoState)=>state.scenes.filter(Boolean).length;
export async function runProfileFixture(parent:string):Promise<ProfileFixtureResult>{
  const root=await mkdtemp(path.join(await realpath(parent),"gallery-fixture-"));
  try{
    const source=path.join(root,"synthetic-source"),originals=path.join(root,"originals"),staged=path.join(root,"generated-source"),generated=path.join(root,"generated"),exports=path.join(root,"exports");
    await Promise.all([source,originals,staged,generated,exports].map(folder=>mkdir(folder)));
    const originalBytes=encodeDemo({scenes:[true,false,false],chapter:2});
    await writeFile(path.join(source,"persistent"),originalBytes,{flag:"wx"});
    await writeFile(path.join(source,"1-1.save"),saveBytes,{flag:"wx"});
    const original=await createSaveProfile(source,originals);
    const verified=await verifyStoredProfile(originals,original.id);
    const originalData=await readFile(path.join(verified.folder,"persistent"));
    const before=readDemo(originalData);
    // Simulate the authorised progression change for the fixture schema.
    const desired:DemoState={scenes:before.scenes.map(()=>true),chapter:before.chapter};
    await writeFile(path.join(staged,"persistent"),encodeDemo(desired),{flag:"wx"});
    await writeFile(path.join(staged,"1-1.save"),await readFile(path.join(verified.folder,"1-1.save")),{flag:"wx"});
    const result=await createSaveProfile(staged,generated);
    const copy=await verifyStoredProfile(generated,result.id);
    const after=readDemo(await readFile(path.join(copy.folder,"persistent")));
    const exported=await createSaveProfile(copy.folder,exports);
    const exportCopy=await verifyStoredProfile(exports,exported.id);
    const imported=readDemo(await readFile(path.join(exportCopy.folder,"persistent")));
    const originalStill=await verifyStoredProfile(originals,original.id);
    const checks:Check[]=[
      {label:"Original fixture profile checksum verified",pass:originalStill.summary.status==="recorded"&&originalData.equals(originalBytes)&&originalBytes.equals(await readFile(path.join(originalStill.folder,"persistent")))},
      {label:"Synthetic original gallery has one of three entries",pass:count(before)===1},
      {label:"Separate generated profile contains three of three entries",pass:count(after)===3&&copy.summary.status==="recorded"&&copy.folder!==verified.folder},
      {label:"Story chapter unchanged",pass:before.chapter===after.chapter&&after.chapter===2},
      {label:"Separate story save copied byte-for-byte",pass:saveBytes.equals(await readFile(path.join(copy.folder,"1-1.save")))},
      {label:"Exported profile reopens and verifies",pass:exportCopy.summary.status==="recorded"&&count(imported)===3&&imported.chapter===before.chapter&&saveBytes.equals(await readFile(path.join(exportCopy.folder,"1-1.save")))},
      {label:"Synthetic source files unchanged",pass:originalBytes.equals(await readFile(path.join(source,"persistent")))&&saveBytes.equals(await readFile(path.join(source,"1-1.save")))}
    ];
    const damaged=await readFile(path.join(exportCopy.folder,"persistent"));damaged[0]^=1;
    await writeFile(path.join(exportCopy.folder,"persistent"),damaged);
    let refused=false;try{await verifyStoredProfile(exports,exported.id);}catch{refused=true;}
    checks.push({label:"Corrupted test export rejected",pass:refused});
    return {checks,before:count(before),after:count(after),chapterBefore:before.chapter,chapterAfter:after.chapter};
  }finally{await rm(root,{recursive:true,force:true});}
}
