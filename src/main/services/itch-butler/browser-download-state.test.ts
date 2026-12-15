import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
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

test("download history survives restart, preserves installed identity and supports persistent dismissal", () => {
  const root = mkdtempSync(join(tmpdir(),"hydra-history-"));
  const file = join(root,"history.json");
  try {
    const jobs = new BrowserDownloadState(file);
    const objectId = randomUUID();
    const first = jobs.begin("Installed game",100,Date.now(),"https://img.itch.zone/game.png","https://creator.itch.io/game");
    jobs.update(first,100,100);
    jobs.setPhase(first,"installed","Ready",{objectId});
    const cancelled = jobs.begin("Cancelled game",500);
    jobs.setPhase(cancelled,"cancelled","Cancelled");
    const failed = jobs.begin("Failed game",500);
    jobs.setPhase(failed,"failed","Download failed");
    const restored = new BrowserDownloadState(file);
    assert.deepEqual(restored.snapshot.map(job=>job.phase),["failed","cancelled","installed"]);
    assert.equal(restored.snapshot[2].objectId,objectId);
    assert.equal(restored.snapshot[2].cover,"https://img.itch.zone/game.png");
    assert.equal(restored.snapshot[2].listingUrl,"https://creator.itch.io/game");
    assert.equal(restored.snapshot[2].received,100);
    assert.equal(restored.dismiss(cancelled),true);
    assert.deepEqual(new BrowserDownloadState(file).snapshot.map(job=>job.id),[failed,first]);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("restoring live or ready jobs never resumes downloading or restores installation permission", () => {
  const root = mkdtempSync(join(tmpdir(),"hydra-history-"));
  const file = join(root,"history.json");
  try {
    for (const phase of ["downloading","interrupted","confirming","extracting","detecting","registering","downloaded","failed"] as const) {
      const jobs = new BrowserDownloadState(file);
      const id = jobs.begin("Game",200);
      jobs.update(id,50,200);
      jobs.setPhase(id,phase,"Last status",{zipReady:phase==="downloaded"||phase==="failed"});
      const restored = new BrowserDownloadState(file).current!;
      assert.equal(restored.phase,phase==="downloaded"?"downloaded":"failed");
      assert.equal(restored.zipReady,false);
      assert.equal(restored.bps,0);
      assert.equal(restored.eta,null);
      assert.equal(restored.received,50);
      assert.match(restored.message,/closing|restarting/);
    }
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("history is bounded and rejects malformed records, untrusted URLs and unsupported fields", () => {
  const root = mkdtempSync(join(tmpdir(),"hydra-history-"));
  const file = join(root,"history.json");
  try {
    const jobs = new BrowserDownloadState(file);
    for(let i=0;i<25;i++) {
      const id = jobs.begin("Game "+i,100);
      jobs.setPhase(id,"cancelled","Cancelled");
    }
    assert.equal(new BrowserDownloadState(file).snapshot.length,20);
    const valid = {id:randomUUID(),title:"Saved",phase:"downloaded",message:"Complete",received:100,total:100,zipReady:true,cover:"https://untrusted.example/a.png",listingUrl:"https://creator.itch.io/game?token=secret",archivePath:"C:/private/archive.zip",token:"secret"};
    writeFileSync(file,JSON.stringify({version:1,entries:[valid,valid,{...valid,id:"bad"},{...valid,id:randomUUID(),phase:"unknown"}]}));
    const restored = new BrowserDownloadState(file);
    assert.equal(restored.snapshot.length,1);
    assert.equal(restored.current?.cover,undefined);
    assert.equal(restored.current?.listingUrl,undefined);
    assert.equal(restored.current?.zipReady,false);
    assert.equal("archivePath" in restored.current!,false);
    const id = restored.begin("New",1);
    restored.setPhase(id,"cancelled","Cancelled");
    assert.doesNotMatch(readFileSync(file,"utf8"),/archivePath|token=secret|untrusted\.example/);
    writeFileSync(file,"{broken");
    assert.equal(new BrowserDownloadState(file).snapshot.length,0);
    writeFileSync(file,JSON.stringify({version:999,entries:[valid]}));
    assert.equal(new BrowserDownloadState(file).snapshot.length,0);
    writeFileSync(file," ".repeat(600*1024));
    assert.equal(new BrowserDownloadState(file).snapshot.length,0);
  } finally {rmSync(root,{recursive:true,force:true});}
});


test("extraction progress is separate from download history and rejects stale updates", () => {
  const jobs = new BrowserDownloadState();
  const id = jobs.begin("Game.zip",100,0);
  jobs.update(id,100,100,false,1000);
  jobs.setPhase(id,"extracting","Extracting");
  jobs.updateExtraction(id,0,1000,2000);
  jobs.updateExtraction(id,200,1000,3000);
  assert.equal(jobs.current?.received,100);
  assert.equal(jobs.current?.total,100);
  assert.equal(jobs.current?.extracted,200);
  assert.equal(jobs.current?.expandedTotal,1000);
  assert.equal(jobs.current?.bps,200);
  assert.equal(jobs.current?.eta,4);
  jobs.updateExtraction(id,100,1000,4000);
  jobs.updateExtraction(id,800,900,4000);
  assert.equal(jobs.current?.extracted,200);
  jobs.setPhase(id,"extracting","Cancelling extraction…");
  jobs.updateExtraction(id,900,1000,4500);
  assert.equal(jobs.current?.extracted,200);
  jobs.setPhase(id,"cancelled","Cancelled",{zipReady:true});
  jobs.updateExtraction(id,900,1000,5000);
  assert.equal(jobs.current?.extracted,undefined);
  assert.equal(jobs.current?.received,100);
  assert.equal(jobs.current?.zipReady,true);
  assert.equal(jobs.current?.bps,0);
  jobs.setPhase(id,"extracting","Retry");
  jobs.updateExtraction(id,0,1000,6000);
  assert.equal(jobs.current?.extracted,0);
});


test("queue preserves active progress, waiting identity, order and bounded history", () => {
  const jobs = new BrowserDownloadState();
  const active = jobs.begin("Active",1000,1000);
  const first = jobs.enqueue("First")!;
  const second = jobs.enqueue("Second")!;
  assert.deepEqual(jobs.snapshot.map(job=>job.id),[active,first,second]);
  jobs.update(active,200,1000,false,2000);
  assert.equal(jobs.current?.received,200);
  assert.equal(jobs.dismiss(first),false);
  assert.equal(jobs.setQueuedPhase(second,"cancelled","Removed"),true);
  assert.equal(jobs.current?.id,active);
  jobs.setPhase(active,"installed","Ready");
  assert.equal(jobs.setQueuedPhase(first,"starting","Preparing"),true);
  assert.equal(jobs.begin("First",100,3000,undefined,undefined,first),first);
  assert.equal(jobs.current?.phase,"downloading");
  assert.equal(jobs.snapshot.filter(job=>job.id===first).length,1);
  jobs.setPhase(first,"downloaded","Ready",{zipReady:true});
  const waiting=Array.from({length:5},(_,i)=>jobs.enqueue("Waiting "+i));
  assert.ok(waiting.every(Boolean));
  assert.equal(jobs.enqueue("Overflow"),undefined);
  assert.equal(jobs.current?.zipReady,true);
  assert.equal(jobs.snapshot.length,8);
});

test("queued requests are recorded but never automatically resumed after restart", () => {
  const root=mkdtempSync(join(tmpdir(),"hydra-queue-"));
  try {
    const file=join(root,"history.json");
    const jobs=new BrowserDownloadState(file);
    const waiting=jobs.enqueue("Waiting")!;
    const starting=jobs.enqueue("Starting")!;
    jobs.setQueuedPhase(starting,"starting","Opening");
    const restored=new BrowserDownloadState(file);
    assert.equal(restored.snapshot.length,2);
    assert.ok(restored.snapshot.every(job=>job.phase==="failed"&&!job.zipReady));
    assert.ok(restored.snapshot.some(job=>job.id===waiting));
    assert.ok(restored.snapshot.some(job=>job.id===starting));
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("parallel transfers track independent speed, ETA, pause and archives",()=>{
  const jobs=new BrowserDownloadState();
  const first=jobs.enqueue("First",undefined,"https://creator.itch.io/first",true)!;
  jobs.setQueuedPhase(first,"starting","Preparing");
  jobs.begin("First",1000,1000,undefined,"https://creator.itch.io/first",first,true);
  const second=jobs.enqueue("Second",undefined,"https://creator.itch.io/second",true)!;
  jobs.setQueuedPhase(second,"starting","Preparing");
  jobs.begin("Second",2000,1000,undefined,"https://creator.itch.io/second",second,true);
  jobs.update(first,250,1000,false,2000);
  jobs.update(second,500,2000,false,2000);
  assert.equal(jobs.get(first)?.bps,250);
  assert.equal(jobs.get(second)?.bps,500);
  assert.equal(jobs.get(first)?.eta,3);
  assert.equal(jobs.get(second)?.eta,3);
  jobs.setTransferPaused(first,true,true,2000);
  jobs.update(first,400,1000,false,3000);
  jobs.update(second,1000,2000,false,3000);
  assert.equal(jobs.get(first)?.phase,"paused");
  assert.equal(jobs.get(first)?.received,250);
  assert.equal(jobs.get(first)?.bps,0);
  assert.equal(jobs.get(second)?.received,1000);
  jobs.setTransferPaused(first,false,true,4000);
  jobs.update(first,500,1000,false,5000);
  assert.equal(jobs.get(first)?.bps,250);
  jobs.setPhase(first,"downloaded","Ready",{zipReady:true});
  jobs.setPhase(second,"downloaded","Ready",{zipReady:true});
  const third=jobs.begin("Third",100,5000);
  assert.equal(jobs.get(first)?.zipReady,true);
  assert.equal(jobs.get(second)?.zipReady,true);
  jobs.setPhase(first,"extracting","Extracting",{zipReady:false});
  jobs.updateExtraction(first,0,1000,5000);
  jobs.updateExtraction(first,250,1000,6000);
  jobs.update(third,50,100,false,6000);
  assert.equal(jobs.get(first)?.bps,250);
  assert.equal(jobs.get(third)?.bps,50);
  assert.equal(jobs.get(second)?.zipReady,true);
  jobs.setPhase(first,"installed","Ready");
  assert.equal(jobs.get(second)?.phase,"downloaded");
});
test("history trimming keeps active and ready archives",()=>{
  const jobs=new BrowserDownloadState();
  const active=jobs.begin("Active",100);
  const ready=jobs.begin("Ready",100);
  jobs.setPhase(ready,"downloaded","Ready",{zipReady:true});
  for(let i=0;i<30;i++){
    const id=jobs.begin("History "+i,1);
    jobs.setPhase(id,"cancelled","Cancelled");
  }
  assert.equal(jobs.snapshot.length,20);
  assert.equal(jobs.get(active)?.phase,"downloading");
  assert.equal(jobs.get(ready)?.zipReady,true);
});

test("interrupted updates never instruct users to install a duplicate game",()=>{
  const root=mkdtempSync(join(tmpdir(),"hydra-update-history-"));
  try{
    const file=join(root,"history.json"),jobs=new BrowserDownloadState(file);
    const id=jobs.enqueue("Update",undefined,"https://creator.itch.io/game",true,true)!;
    jobs.setQueuedPhase(id,"starting","Preparing");
    jobs.begin("Update",100,Date.now(),undefined,"https://creator.itch.io/game",id,true);
    jobs.setPhase(id,"extracting","Extracting");
    const restored=new BrowserDownloadState(file).get(id)!;
    assert.equal(restored.phase,"failed");
    assert.equal(restored.isUpdate,true);
    assert.equal(restored.zipReady,false);
    assert.match(restored.message,/retry Update game/);
    assert.doesNotMatch(restored.message,/Install downloaded archive/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
