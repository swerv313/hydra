import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY_PAGE_SIZE, parseOwnedPage, validLibraryRequest, parseOwnedDetails, safeItchUrl, catalogueGameIdentity, matchCatalogueOwnedGame } from "./library.ts";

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

test("details expose allowlisted metadata only", () => {
  const data = { game: { id: 3, title: "Fixture", shortText: "Short description", user: { displayName: "Creator", apiKey: "secret" }, platforms: { windows: "all", osx: "amd64", linux: "invalid" }, url: "https://creator.itch.io/fixture", coverUrl: "https://img.itch.zone/example.png", credentials: "secret" }};
  const details = parseOwnedDetails(data, 3);
  assert.equal(details.developer, "Creator");
  assert.deepEqual(details.platforms, ["windows", "osx"]);
  assert.equal(details.cover, "https://img.itch.zone/example.png");
  assert.equal(JSON.stringify(details).includes("secret"), false);
  assert.throws(() => parseOwnedDetails(data, 4));
});
test("untrusted artwork and game links are rejected", () => {
  assert.equal(safeItchUrl("https://img.itch.zone.evil.test/x", true), undefined);
  assert.equal(safeItchUrl("https://user:pass@img.itch.zone/x", true), undefined);
  assert.equal(safeItchUrl("file:///C:/x", true), undefined);
  assert.equal(safeItchUrl("https://creator.itch.io/game?token=secret"), undefined);
  const result = parseOwnedPage({ records: [{ id: 3, title: "Fixture", owned: true, cover: "https://img.itch.zone/example.png" }] }, 0);
  assert.equal(result.games[0].cover, "https://img.itch.zone/example.png");
});


test("catalogue install lookup requires verified ID and exact listing URL", () => {
  const url = "https://creator.itch.io/fixture-game";
  const details = { game: { id: 3, title: "Same title", url } };
  assert.equal(catalogueGameIdentity(url + "/"), url);
  assert.equal(matchCatalogueOwnedGame(details, 3, url), true);
  assert.equal(matchCatalogueOwnedGame(details, 4, url), false);
  assert.equal(matchCatalogueOwnedGame(details, 3, "https://another.itch.io/fixture-game"), false);
  assert.equal(matchCatalogueOwnedGame(details, 3, "https://creator.itch.io/other-game"), false);
  for (const invalid of [url + "?secret=1", url + "/download", url + "#fragment", "https://creator.itch.io.evil.test/fixture-game", "https://user:pass@creator.itch.io/fixture-game", "https://itch.io/games", "file:///game.exe"]) {
    assert.equal(catalogueGameIdentity(invalid), undefined);
    assert.equal(matchCatalogueOwnedGame(details, 3, invalid), false);
  }
});
