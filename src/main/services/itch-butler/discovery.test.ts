import { test } from "node:test";
import assert from "node:assert/strict";
import { getItchDiscovery, resolveDiscoveryUrl } from "./discovery.ts";

test("Free browse requests retain filters and page across canonical redirects", async (t) => {
  const selector = "browse/top-rated/platform-linux/price-free?2";
  const requested = resolveDiscoveryUrl(selector);
  assert.equal(
    requested,
    "https://itch.io/games/top-rated/price-free/platform-linux.xml?page=2"
  );
  const canonical = "/games/top-rated/platform-linux/free.xml?page=2";
  const mock = t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.href === requested)
      return new Response(null, {
        status: 301,
        headers: { location: canonical },
      });
    assert.equal(url.href, "https://itch.io" + canonical);
    return new Response("<rss></rss>");
  });
  assert.equal((await getItchDiscovery(selector)).ok, true);
  assert.equal(mock.mock.callCount(), 2);
});

test("redirects cannot drop Free or leave itch.io", async (t) => {
  for (const location of [
    "/games.xml",
    "https://other.example/games/free.xml",
  ]) {
    const mock = t.mock.method(
      globalThis,
      "fetch",
      async () => new Response(null, { status: 302, headers: { location } })
    );
    assert.equal(
      (await getItchDiscovery("browse/popular/price-free")).ok,
      false
    );
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
});

test("Free handles the alternative browse spelling only for a missing route", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    urls.push(url.href);
    return urls.length === 1
      ? new Response(null, { status: 404 })
      : new Response("<rss></rss>");
  });
  assert.equal(
    (await getItchDiscovery("browse/popular/price-free?3")).ok,
    true
  );
  assert.deepEqual(urls, [
    "https://itch.io/games/price-free.xml?page=3",
    "https://itch.io/games/free.xml?page=3",
  ]);
});

test("Free respects access restrictions", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 403 })
  );
  assert.equal(
    (await getItchDiscovery("browse/popular/price-free?4")).ok,
    false
  );
  assert.equal(mock.mock.callCount(), 1);
});
