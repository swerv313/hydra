import { test } from "node:test";
import assert from "node:assert/strict";
import { BrowserDownloadState, matchingDownloadListing, backgroundDownloadStatus } from "./browser-download-state.ts";

test("download progress, speed and ETA derive from received bytes", () => {
  const jobs = new BrowserDownloadState();
  const id = jobs.begin("Game.zip",1000,1000,undefined,"https://creator.itch.io/game");
  assert.equal(jobs.snapshot[0].listingUrl,"https://creator.itch.io/game");
  jobs.update(id,200,1000,false,2000);
  assert.equal(jobs.current?.received,200);
  assert.equal(jobs.current?.bps,200);
  assert.equal(jobs.current?.eta,4);
  jobs.update(id,300,1000,true,3000);
  assert.equal(jobs.current?.phase,"interrupted");
  assert.equal(jobs.current?.bps,0);
  assert.equal(jobs.current?.eta,null);
  jobs.update(id,1000,1000,false,4000);
  jobs.setPhase(id,"downloaded","Complete",{zipReady:true});
  assert.equal(jobs.dismiss(id),false);
  jobs.setPhase(id,"extracting","Extracting",{zipReady:false});
  assert.equal(jobs.dismiss(id),false);
  jobs.setPhase(id,"installed","Ready",{objectId:"game-id"});
  assert.equal(jobs.current?.objectId,"game-id");
  const second = jobs.begin("Other.zip",0);
  jobs.update(id,0,1000);
  assert.equal(jobs.current?.id,second);
  assert.equal(jobs.current?.listingUrl,undefined);
  assert.equal(jobs.current?.received,0);
  assert.equal(jobs.snapshot.length,2);
  assert.equal(jobs.dismiss(id),true);
});

test("history is bounded and exposes no mutable internal records", () => {
  const jobs = new BrowserDownloadState();
  for(let i=0;i<25;i++) {
    const id = jobs.begin("Game "+i,100);
    jobs.setPhase(id,"cancelled","Cancelled");
  }
  assert.equal(jobs.snapshot.length,20);
  const first = jobs.snapshot[0];
  first.title = "changed";
  assert.equal(jobs.current?.title,"Game 24");
});

test("listing metadata must match the current official game URL and trusted image host", () => {
  const listing = {url:"https://creator.itch.io/game",title:"Game",cover:"https://img.itch.zone/a.png"};
  assert.deepEqual(matchingDownloadListing(listing,listing.url),{title:"Game",cover:listing.cover});
  assert.deepEqual(matchingDownloadListing(listing,listing.url+"/download/123"),{title:"Game",cover:listing.cover});
  assert.equal(matchingDownloadListing(listing,"https://creator.itch.io/game-other"),undefined);
  assert.equal(matchingDownloadListing(listing,"https://other.itch.io/game"),undefined);
  assert.equal(matchingDownloadListing(listing,"https://itch.io/"),undefined);
  assert.deepEqual(matchingDownloadListing({...listing,cover:"https://example.com/a.png"},listing.url),{title:"Game",cover:undefined});
});

test("background startup waits for delayed file offers and only accepts a new matching download", () => {
  const listing = "https://creator.itch.io/game";
  const old = {id:"previous",listingUrl:listing};
  const unrelated = {id:"other",listingUrl:"https://creator.itch.io/other"};
  const fresh = {id:"new",listingUrl:listing};
  assert.equal(backgroundDownloadStatus(old,"previous",listing,true,true,true,11000,60000),"waiting");
  assert.equal(backgroundDownloadStatus(unrelated,"previous",listing,true,true,true,59000,60000),"waiting");
  assert.equal(backgroundDownloadStatus(fresh,"previous",listing,true,false,true,60000,60000),"received");
  assert.equal(backgroundDownloadStatus(old,"previous",listing,true,true,true,60000,60000),"fallback");
  assert.equal(backgroundDownloadStatus(old,"previous",listing,false,true,true,100,60000),"fallback");
  assert.equal(backgroundDownloadStatus(old,"previous",listing,true,false,true,100,60000),"fallback");
  assert.equal(backgroundDownloadStatus(old,"previous",listing,true,true,false,100,60000),"fallback");
});
