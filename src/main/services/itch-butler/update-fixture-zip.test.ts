import assert from "node:assert/strict";
import { test } from "node:test";
import { makeFixtureZip,fixtureFiles } from "./update-fixture-zip.ts";
import { captureRelease,chooseMatchingUpdate } from "./release-identity.ts";
test("local test releases are deterministic ZIP archives with complete file entries",()=>{
  const zip=makeFixtureZip(1);
  assert.deepEqual(zip,makeFixtureZip(1));
  const files=fixtureFiles(1);
  let offset=0;
  for(const [filename,data] of files){
    assert.equal(zip.readUInt32LE(offset),0x04034b50);
    assert.equal(zip.readUInt32LE(offset+18),data.length);
    const length=zip.readUInt16LE(offset+26);
    assert.equal(zip.toString("utf8",offset+30,offset+30+length),filename);
    const start=offset+30+length;
    assert.deepEqual(zip.subarray(start,start+data.length),data);
    offset=start+data.length;
  }
  assert.equal(zip.readUInt32LE(offset),0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length-12),files.length);
  assert.equal(zip.readUInt32LE(zip.length-6),offset);
  assert.notDeepEqual(makeFixtureZip(0),zip);
  assert.throws(()=>makeFixtureZip(-1));
});
test("fixture releases match the real version selector across consecutive updates",()=>{
  const row=(revision:number)=>({name:"HydraFixture-v1."+revision+".0-win.zip",version:"1."+revision+".0",translated:false,languages:[]});
  let installed=captureRelease(row(0).name)!;
  for(let revision=1;revision<=3;revision++){
    const latest=chooseMatchingUpdate(installed,[row(revision)]);
    assert.ok(latest);
    assert.equal(latest.version,"1."+revision+".0");
    installed=latest;
  }
});
