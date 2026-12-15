import { test } from "node:test";
import assert from "node:assert/strict";
import { BrowserZipAutoInstall } from "./browser-zip-auto-install.ts";

test("only an opted-in successful ZIP download issues a one-use install token", () => {
  const mode = new BrowserZipAutoInstall();
  mode.arm(false); mode.begin(); mode.finish(true);
  assert.equal(mode.pendingId,undefined);
  mode.arm(true);
  assert.equal(mode.armedForInstall,true);
  mode.begin();
  assert.equal(mode.armedForInstall,false);
  assert.equal(mode.downloadingForInstall,true);
  mode.finish(true);
  const id = mode.pendingId;
  assert.ok(id);
  assert.equal(mode.downloadingForInstall,false);
  assert.equal(mode.claim("wrong"),false);
  assert.equal(mode.pendingId,id);
  assert.equal(mode.claim(id),true);
  assert.equal(mode.claim(id),false);
});

test("cancelled, failed, non-ZIP and closed downloads do not auto install", () => {
  const mode = new BrowserZipAutoInstall();
  mode.arm(true); mode.begin(); mode.finish(false);
  assert.equal(mode.pendingId,undefined);
  mode.arm(true); mode.begin(); mode.reset(); mode.finish(true);
  assert.equal(mode.pendingId,undefined);
  mode.arm(true); mode.begin(); mode.finish(true);
  const previous = mode.pendingId;
  mode.reset();
  assert.equal(mode.claim(previous),false);
  mode.arm(true); mode.begin(); mode.finish(true);
  assert.equal(mode.claim(),true);
  assert.equal(mode.pendingId,undefined);
  mode.arm(true); mode.arm(false); mode.begin(); mode.finish(true);
  assert.equal(mode.pendingId,undefined);
});
