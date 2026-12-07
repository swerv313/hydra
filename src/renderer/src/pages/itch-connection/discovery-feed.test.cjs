const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");

test("reads scoped prices, descriptions, images and category metadata from RSS", async () => {
  const { parseFeed } = await import("./discovery-feed.ts");
  const { window } = new JSDOM();
  global.document = window.document;
  global.DOMParser = window.DOMParser;
  try {
    const xml = `<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
      <title>Space</title><link>https://creator.itch.io/space</link>
      <category>Puzzle</category><category>Space travel</category>
      <media:thumbnail url="https://img.itch.zone/cover.png"/>
      <description><![CDATA[<p>Fly &amp; explore</p><p>the stars</p><script>ignore</script><img src="https://img.itch.zone/scene.png"><img src="https://other.test/image">]]></description>
    </item></channel></rss>`;
    const [game] = parseFeed(xml, "browse/popular/price-free?2");
    assert.equal(game.price, "Free");
    assert.equal(game.genre, "Puzzle");
    assert.deepEqual(game.tags, ["Space travel"]);
    assert.equal(game.description, "Fly & explore the stars");
    assert.deepEqual(game.screenshots, ["https://img.itch.zone/scene.png"]);
    assert.equal(parseFeed(xml, "browse/popular")[0].price, "");
    assert.equal(
      parseFeed(
        xml.replace("Space</title>", "Space [$2]</title>"),
        "browse/popular/price-free"
      )[0].price,
      "$2"
    );
  } finally {
    delete global.DOMParser;
    delete global.document;
    window.close();
  }
});

test("legacy cache entries survive enrichment and sparser feed refreshes", async () => {
  const { readSaved, mergeSaved, CACHE_KEY } = await import(
    "./discovery-cache.ts"
  );
  const old = {
    title: "Space",
    url: "https://artist.itch.io/space",
    price: "$0.00",
    genre: "Puzzle",
    description: "Fly",
  };
  const { window } = new JSDOM("", { url: "https://hydra.test" });
  global.localStorage = window.localStorage;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify([old]));
    const saved = readSaved();
    assert.deepEqual(saved[0].screenshots, []);
    assert.equal(saved[0].price, "Free");
    const updated = mergeSaved(saved, [
      { ...saved[0], url: old.url + "/", price: "", tags: ["Space"] },
    ]);
    assert.equal(updated.length, 1);
    assert.equal(updated[0].price, "Free");
    assert.deepEqual(updated[0].tags, ["Space"]);
    assert.equal(
      mergeSaved(updated, [{ ...updated[0], price: "$1" }])[0].price,
      "$1"
    );
  } finally {
    delete global.localStorage;
    window.close();
  }
});


test("catalogue migration keeps the old cache until the database transaction commits", async () => {
  const { loadSavedCatalogue, persistSavedCatalogue, CACHE_KEY } = await import("./discovery-cache.ts");
  const { window } = new JSDOM("", { url: "https://hydra.test" });
  global.localStorage = window.localStorage;
  let snapshot;
  let failWrite = true;
  let failRead = false;
  global.indexedDB = {
    open() {
      const request = {};
      request.result = {
        close() {},
        transaction(_store, mode) {
          const tx = {
            objectStore() {
              return {
                get() {
                  const result = { result: snapshot };
                  queueMicrotask(() => failRead ? tx.onabort() : tx.oncomplete());
                  return result;
                },
                put(value) {
                  queueMicrotask(() => {
                    if (failWrite) tx.onabort();
                    else { snapshot = structuredClone(value); tx.oncomplete(); }
                  });
                },
              };
            },
          };
          assert.ok(mode === "readonly" || mode === "readwrite");
          return tx;
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify([{title:"Legacy",url:"https://artist.itch.io/game",price:"$0"}]));
    const loaded = await loadSavedCatalogue();
    assert.equal(loaded.entries.length,1);
    assert.equal(loaded.entries[0].price,"Free");
    assert.equal(await persistSavedCatalogue(loaded.entries),false);
    assert.ok(localStorage.getItem(CACHE_KEY));
    failWrite = false;
    const enriched = {...loaded.entries[0], description:"x".repeat(3000), tags:["Puzzle"], screenshots:["https://img.itch.zone/scene.png"]};
    assert.equal(await persistSavedCatalogue([enriched]),true);
    assert.equal(localStorage.getItem(CACHE_KEY),null);
    const restored = await loadSavedCatalogue();
    assert.deepEqual(restored.entries,[enriched]);
    failRead = true;
    assert.equal((await loadSavedCatalogue()).warning,true);
    assert.deepEqual(snapshot,[enriched]);
  } finally {
    delete global.indexedDB;
    delete global.localStorage;
    window.close();
  }
});


test("custom tag export and import round trip without duplicates or account data", async () => {
  const { parseTagFile, serializeTags, mergeTags, readCustomTags, saveCustomTags, CUSTOM_TAG_KEY } = await import("./custom-tags.ts");
  const { window } = new JSDOM("", {url:"https://hydra.test"});
  global.localStorage = window.localStorage;
  try {
    const tags = mergeTags([{slug:"pixel-art",label:"Pixel Art"}],[{slug:"pixel-art",label:"Duplicate"},{slug:"2d",label:"2D"}]);
    assert.equal(tags.length,2);
    assert.equal(tags.find(t=>t.slug==="pixel-art").label,"Pixel Art");
    assert.equal(saveCustomTags(tags),true);
    assert.deepEqual(readCustomTags(),tags);
    assert.deepEqual(parseTagFile(serializeTags(tags)),tags);
    const exported = JSON.parse(localStorage.getItem(CUSTOM_TAG_KEY));
    assert.deepEqual(Object.keys(exported),["format","version","tags"]);
    assert.throws(()=>parseTagFile(JSON.stringify({...exported,tags:[{slug:"../search",label:"Bad"}]})));
    assert.throws(()=>parseTagFile(JSON.stringify({...exported,tags:[{slug:"okay",label:"\u0000bad"}]})));
    assert.throws(()=>parseTagFile(JSON.stringify({...exported,version:99})));
    assert.deepEqual(readCustomTags(),tags);
  } finally {
    delete global.localStorage;
    window.close();
  }
});
