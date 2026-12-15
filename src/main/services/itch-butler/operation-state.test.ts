import { test } from "node:test";
import assert from "node:assert/strict";
import { validAction, parseProgress } from "./operation-state.ts";
test("operation allowlist", () => {
  assert.equal(validAction("install"), true);
  assert.equal(validAction("update"), true);
  assert.equal(validAction("anythingElse"), false);
});
test("bounded progress", () => {
  assert.deepEqual(parseProgress({ progress: 1.2, bps: -1, eta: Infinity }), { progress: 1, bps: 0, eta: 0 });
  assert.deepEqual(parseProgress({ progress: .5, bps: 512, eta: 30 }), { progress: .5, bps: 512, eta: 30 });
});
