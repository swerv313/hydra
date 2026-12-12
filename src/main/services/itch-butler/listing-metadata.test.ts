import { test } from "node:test";
import assert from "node:assert/strict";
import { listingArtwork, matchListingMetadata, mergeListingScreenshots, parseListingMetadata } from "./listing-metadata.ts";

const listing = {url:"https://creator.itch.io/game",title:"  Example game  ",creator:"Unverified name",description:"A puzzle game.",genre:"Puzzle",tags:["Puzzle","Casual","Puzzle"],platforms:["Windows"],cover:"https://img.itch.zone/cover.png",screenshots:["https://img.itch.zone/screen.png","https://img.itch.zone/cover.png","https://example.com/invalid.png"]};

test("preserves public title, creator, description, genre, tags and image references",()=>{
  const metadata = parseListingMetadata(listing);
  assert.deepEqual(metadata,{url:listing.url,title:"Example game",creator:"creator",description:"A puzzle game.",genre:"Puzzle",tags:["Puzzle","Casual"],platforms:["Windows"],cover:listing.cover,screenshots:["https://img.itch.zone/screen.png"]});
  assert.deepEqual(listingArtwork(metadata!),{icon:listing.cover,hero:"https://img.itch.zone/screen.png"});
  const restored = parseListingMetadata(JSON.parse(JSON.stringify(metadata)));
  assert.deepEqual(restored,metadata);
});

test("missing artwork falls back without fabricating images",()=>{
  const metadata = parseListingMetadata({url:listing.url,title:"Game"})!;
  assert.deepEqual(metadata.screenshots,[]);
  assert.deepEqual(listingArtwork(metadata),{icon:"",hero:""});
  assert.deepEqual(listingArtwork(parseListingMetadata({...listing,screenshots:[]})!),{icon:listing.cover,hero:listing.cover});
});

test("rejects unrelated listings, credentialed URLs, non-HTTPS images and private paths",()=>{
  assert.equal(matchListingMetadata(listing,listing.url+"/download/123")?.title,"Example game");
  assert.equal(matchListingMetadata(listing,listing.url+"/other"),undefined);
  assert.equal(matchListingMetadata(listing,"https://other.itch.io/game"),undefined);
  for(const url of ["https://creator.itch.io/game?token=private","https://creator.itch.io/game/download","https://creator.itch.io.evil.test/game","http://creator.itch.io/game","https://name:secret@creator.itch.io/game"]) {
    assert.equal(parseListingMetadata({...listing,url}),undefined);
  }
  const safe = parseListingMetadata({...listing,cover:"file:///C:/secret.png",screenshots:["https://img.itch.zone.evil.test/image.png","http://img.itch.zone/image.png","https://user:secret@img.itch.zone/image.png"]})!;
  assert.equal(safe.cover,undefined);
  assert.deepEqual(safe.screenshots,[]);
});

test("bounds stored text and lists and discards unexpected fields",()=>{
  const metadata = parseListingMetadata({...listing,title:"x".repeat(500),description:"y".repeat(5000),tags:Array.from({length:40},(_,i)=>"Tag "+i),platforms:Array.from({length:20},(_,i)=>"Platform "+i),downloadToken:"never stored"})!;
  assert.equal(metadata.title.length,200);
  assert.equal(metadata.description.length,3000);
  assert.equal(metadata.tags.length,20);
  assert.equal(metadata.platforms.length,8);
  assert.equal("downloadToken" in metadata,false);
});

test("screenshot refresh fills a missing gallery without changing other saved metadata",()=>{
  const metadata = parseListingMetadata({...listing,screenshots:[]})!;
  const url = "https://img.itch.zone/new-screen.png";
  const refreshed = mergeListingScreenshots(metadata,listing.url,[url,url,listing.cover,"https://other.example/screen.png"]);
  assert.deepEqual(refreshed,{...metadata,screenshots:[url]});
  assert.equal(mergeListingScreenshots(refreshed,listing.url,[]),refreshed);
  assert.equal(mergeListingScreenshots(metadata,"https://other.itch.io/game",[url]),metadata);
  assert.equal(mergeListingScreenshots(metadata,listing.url+"/download",[url]),metadata);
  assert.equal(mergeListingScreenshots(metadata,listing.url+"?private=x",[url]),metadata);
  assert.equal(mergeListingScreenshots(metadata,listing.url,Array.from({length:10},(_,i)=>"https://img.itch.zone/"+i+".png")).screenshots.length,6);
});
