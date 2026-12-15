import assert from "node:assert/strict";
import {test} from "node:test";
import {catalogueInstallState, installedCatalogueGame, canRequestCatalogueInstall} from "./catalogue-install-state.js";
const url="https://developer.itch.io/game";
const game={shop:"custom",isDeleted:false,executablePath:"C:/Game/game.exe",itchListing:{url},id:"local"};
const download={id:"download",phase:"downloading",listingUrl:url,zipReady:false};

test("a matching active job takes priority over an installed copy",()=>{
  assert.equal(catalogueInstallState([game],[download],url).kind,"downloading");
  assert.equal(catalogueInstallState([],[{...download,phase:"extracting"}],url).kind,"installing");
  assert.equal(catalogueInstallState([],[{...download,phase:"downloaded",zipReady:true}],url).kind,"ready");
  assert.equal(catalogueInstallState([game],[],url).kind,"play");
});
test("matches canonical URL rather than title or job from another game",()=>{
  assert.equal(installedCatalogueGame([game],url+"/")?.id,"local");
  assert.equal(installedCatalogueGame([game],url+"-other"),undefined);
  assert.equal(installedCatalogueGame([{...game,isDeleted:true}],url),undefined);
  assert.equal(installedCatalogueGame([{...game,executablePath:null}],url),undefined);
  assert.equal(catalogueInstallState([],[download],url+"-other").kind,"install");
  assert.equal(catalogueInstallState([],[download],url+"-other").busy,true);
  assert.equal(catalogueInstallState([],[{...download,phase:"cancelled"}],url).kind,"install");
  assert.equal(catalogueInstallState([],[{...download,phase:"installed"}],url).kind,"install");
  assert.equal(catalogueInstallState([],[{...download,listingUrl:undefined}],url).kind,"install");
});

test("another active download does not disable a background install",()=>{
  const other=catalogueInstallState([],[download],url+"-other");
  assert.equal(other.kind,"install");
  assert.equal(other.busy,true);
  assert.equal(other.queueBusy,true);
  assert.equal(canRequestCatalogueInstall(other,true),true);
  assert.equal(canRequestCatalogueInstall(other,false),false);
});
test("queued and preparing games keep their own status without blocking the ready archive",()=>{
  const queued={...download,id:"q",phase:"queued",listingUrl:url+"-other"};
  const starting={...queued,phase:"starting"};
  const ready={...download,phase:"downloaded",zipReady:true};
  for(const job of [queued,starting]){
    const matching=catalogueInstallState([],[ready,job],url+"-other");
    assert.equal(matching.kind,"queued");
    assert.equal(canRequestCatalogueInstall(matching,true),true);
    const saved=catalogueInstallState([],[ready,job],url);
    assert.equal(saved.kind,"ready");
    assert.equal(canRequestCatalogueInstall(saved,true),true);
  }
  const full=catalogueInstallState([],Array.from({length:5},(_,i)=>({...queued,id:String(i),listingUrl:url+"-"+i})),url);
  assert.equal(full.queueFull,true);
  assert.equal(canRequestCatalogueInstall(full,true),false);
});

test("parallel downloads allow another archive install but prevent overlapping extraction",()=>{
  const ready={...download,phase:"downloaded",zipReady:true};
  const other={...download,id:"other",listingUrl:url+"-other"};
  assert.equal(canRequestCatalogueInstall(catalogueInstallState([],[ready,other],url),true),true);
  assert.equal(canRequestCatalogueInstall(catalogueInstallState([],[ready,{...other,phase:"extracting"}],url),true),false);
  assert.equal(catalogueInstallState([],[{...download,phase:"paused"}],url).kind,"downloading");
  assert.equal(canRequestCatalogueInstall(catalogueInstallState([],[{...other,phase:"paused"}],url),true),true);
});
