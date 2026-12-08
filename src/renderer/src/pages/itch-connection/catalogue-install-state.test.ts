import assert from "node:assert/strict";
import {test} from "node:test";
import {catalogueInstallState, installedCatalogueGame} from "./catalogue-install-state.js";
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
