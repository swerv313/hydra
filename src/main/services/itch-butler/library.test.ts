import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY_PAGE_SIZE, parseOwnedPage, validLibraryRequest } from "./library.ts";

test("owned library exposes only necessary fields and deduplicates", () => {
  const game = { id: 3, title: "Fixture game", owned: true, apiKey: "fixture-secret", installedAt: "2026-01-01T00:00:00Z" };
  const result = parseOwnedPage({ records: [game, game, { id: 4, title: "Not owned", owned: false }], stale: true }, 0);
  assert.deepEqual(result, { games: [{ id: 3, title: "Fixture game", installed: true }], nextOffset: null, stale: true });
});
test("pagination uses raw record count and validates input", () => {
  const records = Array.from({length: LIBRARY_PAGE_SIZE}, (_, i) => ({ id: i + 1, title: "Fixture", owned: true }));
  assert.equal(parseOwnedPage({ records }, 50).nextOffset, 100);
  assert.throws(() => parseOwnedPage({}, 0));
  assert.equal(validLibraryRequest(3, 0), true);
  assert.equal(validLibraryRequest(3, -1), false);
  assert.equal(validLibraryRequest("3", 0), false);
});
