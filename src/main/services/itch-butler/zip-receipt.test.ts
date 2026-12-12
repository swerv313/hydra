import { test } from "node:test";
import assert from "node:assert/strict";
import { inside, samePath, isManagedZipRoot } from "./zip-receipt.ts";

test("only dedicated generated Windows install directories qualify", () => {
  const root = "D:\\Games\\itch-example-A1b2C3";
  assert.equal(isManagedZipRoot(root, root + "\\game\\Game.exe"), true);
  assert.equal(samePath(root, root.toLowerCase()), true);
  assert.equal(inside(root, root), false);
  assert.equal(inside(root, root + "-other\\Game.exe"), false);
  assert.equal(inside(root, root + "\\..\\Other\\Game.exe"), false);
  assert.equal(inside(root, "C:\\Game.exe"), false);
  assert.equal(inside(root, "Game.exe"), false);
  assert.equal(isManagedZipRoot("D:\\Games", root + "\\Game.exe"), false);
  assert.equal(isManagedZipRoot("D:\\", root + "\\Game.exe"), false);
  assert.equal(isManagedZipRoot(root, root + "\\file.txt"), false);
});
