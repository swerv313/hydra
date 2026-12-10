import { test } from "node:test";
import assert from "node:assert/strict";
import { captureRelease, confirmRelease, evaluateRelease, compareVersions, safeReleaseNotes, archiveSlug, recoverLegacyRelease, localVersionFromText, chooseMatchingUpdate } from "./release-identity.ts";
const row=(name:string,version?:string,language?:string)=>({name,version,translated:!!language,languages:language?[language]:[]});
test("new archive versions compare numerically and keep matching release families",()=>{
  const installed=captureRelease("Puzzle-v1.9-win.zip")!;
  assert.equal(installed.version,"1.9");
  assert.equal(installed.family,"puzzle win");
  assert.equal(compareVersions("1.9","1.10"),-1);
  const result=evaluateRelease(installed,[row("Puzzle-v1.10-win.zip"),row("Puzzle-v4.0-mac.zip"),row("Puzzle-v5.0-win-Chinese-translation.zip",undefined,"chinese"),row("Puzzle-v6.0-win-beta.zip")],123);
  assert.equal(result.status,"available");
  assert.equal(result.latestVersion,"1.10");
  assert.equal(result.checkedAt,123);
  assert.equal(evaluateRelease(installed,[row("Puzzle-v1.9.0-win.zip")]).status,"current");
});
test("missing, conflicting or ambiguous versions do not invent updates",()=>{
  assert.equal(captureRelease("Puzzle.zip"),undefined);
  assert.equal(captureRelease("Puzzle-v1.0.zip",[row("Puzzle-v1.0.zip","2.0")]),undefined);
  assert.equal(captureRelease("Puzzle-v1.0-beta.zip"),undefined);
  assert.equal(evaluateRelease(undefined,[row("Puzzle-v2.0.zip")]).status,"unknown");
  const installed=captureRelease("Puzzle-v1.0.zip")!;
  assert.equal(evaluateRelease(installed,[row("Puzzle-v2.0.zip"),row("Puzzle-v2.0.0.zip")]).status,"unknown");
  assert.equal(evaluateRelease(installed,[row("Puzzle-v0.9.zip")]).status,"unknown");
  assert.equal(evaluateRelease(installed,[row("Puzzle-v2.0-Android.zip")]).status,"unknown");
});
test("explicit release metadata and confirmed legacy baselines work without changing the archive",()=>{
  const installed=captureRelease("Puzzle.zip",[row("Puzzle.zip","1.0")])!;
  assert.equal(installed.version,"1.0");
  assert.equal(evaluateRelease(installed,[row("Puzzle.zip","1.1")]).status,"available");
  assert.equal(confirmRelease("Puzzle-v1.0.zip","2.0","original"),undefined);
  assert.equal(confirmRelease("../Puzzle.zip","1.0","original"),undefined);
  const legacy=confirmRelease("Puzzle.zip","0.9","original")!;
  assert.equal(legacy.source,"confirmed");
  assert.equal(evaluateRelease(legacy,[row("Puzzle.zip","1.0")]).status,"available");
});
test("language variants remain separate and notes cannot point outside the listing",()=>{
  const installed=captureRelease("Puzzle-v1.0-Chinese.zip",[row("Puzzle-v1.0-Chinese.zip",undefined,"chinese")])!;
  assert.equal(installed.language,"chinese");
  assert.equal(evaluateRelease(installed,[row("Puzzle-v9.0.zip"),row("Puzzle-v1.1-Chinese.zip",undefined,"chinese")]).latestVersion,"1.1");
  assert.equal(evaluateRelease(installed,[row("Puzzle-v2.0-Chinese.zip",undefined,"russian")]).status,"unknown");
  const url="https://creator.itch.io/puzzle";
  assert.deepEqual(safeReleaseNotes(url,{title:"Release notes",url:url+"/devlog/123/release"}),{title:"Release notes",url:url+"/devlog/123/release"});
  assert.equal(safeReleaseNotes(url,{title:"Bad",url:"https://example.com/devlog/123"}),undefined);
  assert.equal(safeReleaseNotes(url,{title:"Bad",url:url+"-other/devlog/123"}),undefined);
});

test("older installations recover a retained original archive without using the current public version",()=>{
  const archive="Puzzle-v1.2-win.zip";
  const root="itch-"+archiveSlug(archive)+"-abc123";
  const recovered=recoverLegacyRelease(root,[archive],[],[],[row("Puzzle-v2.0-win.zip")]);
  assert.equal(recovered?.version,"1.2");
  assert.equal(recovered?.source,"recovered");
  assert.equal(evaluateRelease(recovered,[row("Puzzle-v2.0-win.zip")]).status,"available");
});
test("truncated root needs local corroboration, and conflicting version evidence stays unknown",()=>{
  const archive="download-VeryLongGameName-v1.2-win.zip";
  const root="itch-"+archiveSlug(archive)+"-abc123";
  assert.equal(recoverLegacyRelease(root,[archive],[],[],[row("VeryLongGameName-v3.0-win.zip")]),undefined);
  assert.equal(recoverLegacyRelease(root,[archive],[],["1.2"],[])?.version,"1.2");
  assert.equal(recoverLegacyRelease(root,[archive],[],["1.2","2.0"],[]),undefined);
  assert.equal(recoverLegacyRelease(root,[],["VeryLongGameName-v1.2-win"],[],[])?.version,"1.2");
  assert.equal(recoverLegacyRelease(root,[],[],[],[row("VeryLongGameName-v3.0-win.zip")]),undefined);
});
test("static version files are parsed without executing code; unknown installed version can show a public latest release",()=>{
  assert.equal(localVersionFromText('define config.version = "1.2.3" # release',true),"1.2.3");
  assert.equal(localVersionFromText('define config.version = get_version()',true),undefined);
  assert.equal(localVersionFromText('Version: 1.2.3',false),"1.2.3");
  const status=evaluateRelease(undefined,[row("Puzzle-v2.0-win.zip")]);
  assert.equal(status.status,"unknown");
  assert.equal(status.latestVersion,"2.0");
});

test("updates select only one newer release from the original family and language",()=>{
 const installed=captureRelease("Puzzle-v1.0-win.zip")!;
 assert.equal(chooseMatchingUpdate(installed,[row("Puzzle-v1.1-win.zip"),row("Puzzle-v9.0-mac.zip"),row("Puzzle-v8.0-win-Chinese.zip",undefined,"chinese")])?.archiveName,"Puzzle-v1.1-win.zip");
 assert.equal(chooseMatchingUpdate(installed,[row("Puzzle-v1.0-win.zip")]),undefined);
 assert.equal(chooseMatchingUpdate(installed,[row("Puzzle-v2.0-win.zip"),row("Puzzle-v2.0.0-win.zip")]),undefined);
});
