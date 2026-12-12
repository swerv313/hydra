import { test } from "node:test";
import assert from "node:assert/strict";
import { splitFeedTitle, canonicalGameUrl } from "./discovery-metadata.ts";
test("extracts known price, genre and platforms", () => {
  assert.deepEqual(splitFeedTitle("Example [$8.99] [Adventure] [Windows] [macOS]"), { title: "Example", price: "$8.99", discount: "", genre: "Adventure", platforms: ["Windows", "macOS"] });
  assert.deepEqual(splitFeedTitle("Example [0% Off] [$19.99] [Linux]"), { title: "Example", price: "$19.99", discount: "0% Off", genre: "", platforms: ["Linux"] });
});
test("preserves unknown bracketed title content", () => {
  assert.equal(splitFeedTitle("Example [Chapter 2] [Free] [Windows]").title, "Example [Chapter 2]");
  assert.equal(splitFeedTitle("Example").price, "");
  assert.equal(splitFeedTitle("Example [Free]").price, "Free");
});
test("only canonical itch game URLs may match ownership", () => {
  assert.equal(canonicalGameUrl("https://creator.itch.io/game/"), "https://creator.itch.io/game");
  assert.equal(canonicalGameUrl("https://creator.itch.io.evil.test/game"), "");
  assert.equal(canonicalGameUrl("https://creator.itch.io/game?secret=x"), "");
});

test("a zero-dollar listing is free", () => {
  assert.equal(splitFeedTitle("Example [$0.00]").price, "Free");
  assert.equal(splitFeedTitle("Example [$0.99]").price, "$0.99");
});
