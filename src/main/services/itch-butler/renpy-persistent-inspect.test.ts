import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { compareGalleryLocations, inspectPersistent } from "./renpy-persistent-inspect.ts";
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

const fixtures=[
"eJwVjk2qwzAMBvffSbwq/ouTXKBQ6OotvDWpI4LBTUTs19LbVwUtRgINo1bWiNtSK52fxOexndQa2OCmNVqsy7lRKnsHW9yd13ayLoTZ6tlNPjgZN/qgR+/MGCZrjB/CXR5fpZVOK9ghp/T4L7WXPSU0EpWHUpUHxP4+wAFLPHYCj1g6T/jjWQTP0rJ0aKic8rFSbqD9B3I0UPHx6fQLtZBIcRthh87Gi8AMuLqLoOwB7fIFu+5CrQ==",
"eJwdTrtuwjAUDeXVuC++gK6ekBMbJ2xsFRILTF6QBeYqspQm3PjSioGRf+o/9SfqIp3h6Lx0rphwM0mSpNrXNXQXe+raqoMQsLcSgpk0WvW+q8D6hvBhLZXIy1xqvcjFQpZKywhZKC0KJbNCl3mWqbleMzOOzS8fPMER+87aw9nX5BtrWQBiOOA7HHLTjyn6bnF0Z20DOAbCxy2mZhCFTx8cMu6sa4/gAoPmnzB84mYY7cOFIOCzGd1fxvUMXwhft/j2sUynP5vf2zvh5Dz7A6AHPk4=",
"eJxdTjsOwjAUSz9QGv4XgLUTEjdgY4YpC4poeKoilRY3KagDEgtIcCLuxCUIHfFgWbZl+eZfwRIxYYxl+zynqpGnqswqMgbeU8TOz/dVRlIXFv5ryv7gicjxWRtt6YBASZnWOre6kJIbshzhDp1EBK5kLyW6rSoLQkR39LaIReiMozYKXElVHkgZTsVPcPRFx4VpY8lgILrtFze9xPCB0Rbj9SqevTef+/yBSb34AvdXNmc=",
"eJxrYK4tZNCIEGBgYEhPzMlJLaqMLyjKTy9KLS4uZOyM4ASK5yQWpafGZ+aVFDJ1CTKgAcYIdiBZllmcWZKaUsicnFSamVOSmVfMVZxawlXIElvIqhHBDFRRUp5fyAZm5eelFrKnthZyBBVyRrAABXIzi5MLuZxZkypLUosLud0dOOV2BL5ulW8r5CnVAwDf2SoY",
"eJxrYJmawwABtVM0egTSE3NyUosq4wuK8tOLUouLp3T2cOYkFqWnxmfmlUzpEmRAA4w97GWZxZklqSlT+oH6mUvK86f0MOfnpU6Z0MOSm1mcPMWZNamyJLV4irsDp9yOwNet8m1TSvUAYMsmaA==",
"eJxrYJ2awwABtVM0egTSE3NyUosq4wuK8tOLUouLp3T2cOYkFqWnxmfmlUzpEmRAA4w97GWZxZklqSlT+oH6mUvK86f0MOfnpU6Z0MOSm1mcPMWZNamyJLV4irsDp9yOwNet8m1TSvUAYUEmaQ=="
];
test("reads real CPython protocol 0–5 fixture tokens with large integers, sets and bytes",()=>{
  for(const [i,fixture] of fixtures.entries()){
    const report=inspectPersistent(Buffer.from(fixture,"base64"),["gallery_progress"]);
    assert.equal(report.stage,"complete","protocol "+i+": "+report.diagnostic);
    assert.deepEqual(report.matchedFields,["gallery_progress"]);
    assert.equal(report.protocol,i<2?null:i);
  }
});
test("distinguishes unknown headers, broken compression and broken pickle",()=>{
  assert.equal(inspectPersistent(Buffer.from("unknown"),[]).stage,"header");
  assert.equal(inspectPersistent(Buffer.from([0x78,0x9c,0xff]),[]).stage,"compression");
  const bad=inspectPersistent(Buffer.concat([deflateSync(Buffer.from([0xff])),Buffer.from("tail")]),[]);
  assert.equal(bad.stage,"pickle");
  assert.equal(bad.trailingData,true);
  assert.match(bad.diagnostic,/0xff/);
  assert.equal(inspectPersistent(raw,[]).format,"raw-pickle");
});

test("reads literal boolean values from a plain dictionary",()=>{
  const before=deflateSync(raw),report=inspectPersistent(before,["gallery_progress"]);
  assert.equal(report.state?.structure,"plain-dictionary");
  assert.deepEqual(report.state?.fields,[{name:"gallery_progress",kind:"boolean",value:false}]);
});
test("recognises symbolic Persistent state without constructing or importing the object",()=>{
  // Protocol 2: GLOBAL class, EMPTY_TUPLE, NEWOBJ, state dictionary, BUILD, STOP.
  const fixture=Buffer.concat([Buffer.from([0x80,2,0x63]),Buffer.from("renpy.persistent\nPersistent\n"),Buffer.from([0x29,0x81]),raw.subarray(2,-1),Buffer.from([0x62,0x2e])]);
  const signedLike=Buffer.concat([deflateSync(fixture),Buffer.from("synthetic trailing data")]);
  const report=inspectPersistent(signedLike,["gallery_progress"]);
  assert.equal(report.trailingData,true);
  assert.equal(report.state?.structure,"persistent-state");
  assert.deepEqual(report.state?.fields,[{name:"gallery_progress",kind:"boolean",value:false}]);
});
test("does not confuse a matching value with a root field or execute arbitrary globals",()=>{
  const fixture=Buffer.concat([Buffer.from([0x80,2,0x5d,0x58]),size,key,Buffer.from([0x61,0x2e])]);
  const report=inspectPersistent(deflateSync(fixture),["gallery_progress"]);
  assert.deepEqual(report.matchedFields,["gallery_progress"]);
  assert.equal(report.state?.structure,"unsupported");
  assert.deepEqual(report.state?.fields,[]);
  const opaque=Buffer.concat([Buffer.from([0x80,2,0x63]),Buffer.from("builtins\nprint\n"),Buffer.from([0x29,0x52,0x2e])]);
  assert.equal(inspectPersistent(deflateSync(opaque),[]).state?.structure,"unsupported");
});

function galleryFixture(value: number, tail = "") {
  const dict = Buffer.from(raw.subarray(2, -1));
  dict[dict.length - 2] = value;
  const payload = Buffer.concat([
    Buffer.from([0x80, 2, 0x63]), Buffer.from("renpy.persistent\nPersistent\n"),
    Buffer.from([0x29, 0x81]), dict, Buffer.from([0x62, 0x2e]),
  ]);
  return inspectPersistent(Buffer.concat([deflateSync(payload), Buffer.from(tail)]), ["gallery_progress"]);
}

test("compares verified location snapshots without exposing values or digests", () => {
  const local = galleryFixture(0x89);
  assert.deepEqual(compareGalleryLocations(local, galleryFixture(0x89)), {
    identical: true, compared: 0, differences: [],
  });
  assert.deepEqual(compareGalleryLocations(local, galleryFixture(0x88)), {
    identical: false, compared: 1, differences: ["gallery_progress"],
  });
});

test("different trailing bytes alone do not imply changed gallery fields", () => {
  assert.deepEqual(compareGalleryLocations(galleryFixture(0x89), galleryFixture(0x89, "tail")), {
    identical: false, compared: 1, differences: [],
  });
});

test("missing or unresolved data never creates a gallery difference", () => {
  const local = galleryFixture(0x89);
  assert.equal(compareGalleryLocations(local, undefined), undefined);
  for (const other of [galleryFixture(0x4e), inspectPersistent(raw, ["gallery_progress"]), inspectPersistent(Buffer.from("unknown"), [])]) {
    assert.deepEqual(compareGalleryLocations(local, other), {
      identical: false, compared: 0, differences: [],
    });
  }
});
