import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BUTLER_PACKAGE, verifyArchive } from "./package-info.ts";
test("official archive is version pinned", () => {
  assert.equal(BUTLER_PACKAGE.url, "https://github.com/itchio/butler/releases/download/v15.32.0/butler-windows-amd64.zip");
  assert.match(BUTLER_PACKAGE.sha256, /^[0-9a-f]{64}$/);
});
test("archive verification rejects modified content", () => {
  const bytes = Buffer.from("fixture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(verifyArchive(bytes, digest), true);
  assert.equal(verifyArchive(Buffer.from("modified"), digest), false);
  assert.equal(verifyArchive(bytes, "invalid"), false);
  assert.equal(verifyArchive(Buffer.alloc(0), createHash("sha256").digest("hex")), false);
});
