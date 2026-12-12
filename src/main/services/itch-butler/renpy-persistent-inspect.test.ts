import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { inspectPersistent } from "./renpy-persistent-inspect.ts";
// Synthetic pickle protocol 2 dictionary with a single key and boolean.
// No Python runtime or game data is required.
const key=Buffer.from("gallery_progress");
const size=Buffer.alloc(4);size.writeUInt32LE(key.length);
const raw=Buffer.concat([Buffer.from([0x80,2,0x7d,0x58]),size,key,Buffer.from([0x89,0x73,0x2e])]);
test("inspects only requested string tokens without evaluating pickle",()=>{
  const data=deflateSync(raw),before=Buffer.from(data);
  const report=inspectPersistent(data,["gallery_progress","unknown_field"]);
  assert.equal(report.format,"zlib-pickle");
  assert.deepEqual(report.matchedFields,["gallery_progress"]);
  assert.equal(report.fieldCount,2);
  assert.equal(report.trailingData,false);
  assert.deepEqual(data,before);
});
test("reports trailing bytes without interpreting or modifying them",()=>{
  const data=Buffer.concat([deflateSync(raw),Buffer.from("synthetic signature bytes")]);
  const report=inspectPersistent(data,["gallery_progress"]);
  assert.equal(report.format,"zlib-pickle");
  assert.equal(report.trailingData,true);
});
test("unrecognised or malformed data yields no claimed matches",()=>{
  assert.equal(inspectPersistent(Buffer.from("not a pickle"),["gallery_progress"]).format,"unrecognised");
  assert.equal(inspectPersistent(deflateSync(Buffer.from([0xff])),["gallery_progress"]).format,"unrecognised");
});
