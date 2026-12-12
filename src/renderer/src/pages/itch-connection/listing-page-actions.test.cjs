const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");

const url = "https://creator.itch.io/puzzle";
const row = (name = "Puzzle.zip", platform = "Windows", extra = "", attrs = "") =>
  '<div class="upload" '+attrs+'><a class="button download_btn" href="javascript:void(0);">Download</a><div class="upload_name"><strong class="name" title="'+name+'">'+name+'</strong><span class="download_platforms"><span title="Download for '+platform+'"></span></span>'+extra+'</div></div>';
function fixture(body, page = url) {
  const dom = new JSDOM('<meta name="itch:path" content="games/42"><div class="upload_list_widget">'+body+'</div>', {url:page,runScripts:"outside-only"});
  const win = dom.window;
  // jsdom has no layout: approximate visibility for these controlled fixtures.
  win.Element.prototype.getClientRects = function() {
    return this.closest("[hidden]") || this.style.display === "none" ? [] : [{}];
  };
  win.getComputedStyle = element => ({display:element.style.display || "block",visibility:element.style.visibility || "visible",pointerEvents:element.style.pointerEvents || "auto"});
  let clicks = 0;
  win.document.addEventListener("click",event=>{event.preventDefault();clicks++;});
  return {win,clicks:()=>clicks,close:()=>win.close()};
}
test("single visible Windows ZIP uses the page's ordinary download control once", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f = fixture(row()+row("Puzzle-mac.zip","macOS"));
  try { assert.equal(f.win.eval(directDownloadScript(url)),"clicked");assert.equal(f.clicks(),1); }
  finally { f.close(); }
});
test("ambiguous or restricted choices remain manual, as do different listings", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for (const [body,page,outcome] of [
    [row()+row("Puzzle2.zip"),url,"choose"],
    [row("Puzzle.exe"),url,"unsupported"],
    [row()+row("Puzzle.exe"),url,"choose"],
    [row("Windows build")+row("Windows alternative"),url,"choose"],
    [row("Puzzle.zip","macOS"),url,"unavailable"],
    [row("Puzzle-demo.zip"),url,"unavailable"],
    [row("Puzzle.zip","Windows",'<span class="price">$5</span>'),url,"unavailable"],
    [row("Puzzle.zip","Windows","","hidden"),url,"unavailable"],
    [row()+'<div role="dialog">Payment</div>',url,"unavailable"],
    [row(),url+"-other","unavailable"],
    [row().replace("javascript:void(0);","https://external.example/file"),url,"unavailable"]
  ]) {
    const f = fixture(body,page);
    try {assert.equal(f.win.eval(directDownloadScript(url)),outcome);assert.equal(f.clicks(),0);}
    finally {f.close();}
  }
});
test("screenshot reader takes visible screenshot URLs from the official image host", async () => {
  const {screenshotScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f = fixture('<div class="screenshot_list"><a href="https://img.itch.zone/full.png"><img src="https://img.itch.zone/thumb.png"></a><img data-src="https://img.itch.zone/second.png"><img src="https://example.test/no.png"><img hidden src="https://img.itch.zone/hidden.png"></div>');
  try {assert.deepEqual(Array.from(f.win.eval(screenshotScript)),["https://img.itch.zone/full.png","https://img.itch.zone/second.png"]);}
  finally {f.close();}
});

test("creator display names need not expose archive extensions", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f = fixture(row("Windows build")+row("Linux build","Linux"));
  try {assert.equal(f.win.eval(directDownloadScript(url)),"clicked");assert.equal(f.clicks(),1);}
  finally {f.close();}
});
test("verify actual download filename and archive size before automatic installation", async () => {
  const {automaticZipRejection} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  assert.equal(automaticZipRejection("Puzzle.ZIP",500),undefined);
  assert.equal(automaticZipRejection("Puzzle.zip",0),undefined);
  assert.equal(automaticZipRejection("Puzzle.zip",14*1024**3),undefined);
  assert.equal(automaticZipRejection("Puzzle.zip",50*1024**3),undefined);
  assert.match(automaticZipRejection("Puzzle.zip",50*1024**3+1),/50 GiB/);
  assert.equal(automaticZipRejection("Puzzle.7z",500),undefined);
  assert.equal(automaticZipRejection("Puzzle.RAR",500),undefined);
  assert.match(automaticZipRejection("Puzzle.rar",50*1024**3+1),/50 GiB/);
  assert.match(automaticZipRejection("Puzzle.7z.001",500),/not a supported archive/);
  assert.match(automaticZipRejection("Puzzle",500),/not a supported archive/);
});

test("prefer highest explicit stable version in the same file family", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f=fixture(row("Puzzle-v1.9.zip")+row("Puzzle-v1.10.zip")+row("Puzzle-v2.0.zip","macOS"));
  let selected;
  f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
  try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true)),"clicked");assert.equal(selected,"Puzzle-v1.10.zip");assert.equal(f.clicks(),1);}
  finally {f.close();}
});
test("ambiguous version families and prereleases do not auto-select", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for (const body of [row("Puzzle-v1.0.zip")+row("Puzzle-v2.0-beta.zip"),row("Puzzle-v1.0.zip")+row("Puzzle-other-v2.0.zip"),row("Puzzle-v1.0.zip")+row("Puzzle-v1.0.0.zip"),row("Episode 1")+row("Episode 2")]) {
    const f=fixture(body);
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true)),"choose");assert.equal(f.clicks(),0);}
    finally {f.close();}
  }
});
test("platform selection is exclusive and actual file extensions are validated", async () => {
  const {directDownloadScript,preferredFileRejection} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for (const [platform,label,filename] of [["android","Android","Puzzle.apk"],["macos","macOS","Puzzle.dmg"],["linux","Linux","Puzzle.tar.gz"]]) {
    const f=fixture(row("Puzzle.zip")+row(filename,label));
    let selected;
    f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
    try {assert.equal(f.win.eval(directDownloadScript(url,platform,true)),"clicked");assert.equal(selected,filename);assert.equal(preferredFileRejection(platform,filename,500),undefined);assert.match(preferredFileRejection(platform,"Puzzle.exe",500),/does not match/);}
    finally {f.close();}
  }
});

test("original preference resolves same-version original and translated uploads", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for(const body of [row("Puzzle-v1.0.zip")+row("Puzzle-v1.0-Chinese-translation.zip"),row("Puzzle-v1.0-Russian.zip")+row("Puzzle-v1.0.zip"),row("Puzzle-v1.0.zip")+row("Puzzle-v1.0 (中文).zip")]){
    const f=fixture(body);
    let selected;
    f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"clicked");assert.equal(selected,"Puzzle-v1.0.zip");assert.equal(f.clicks(),1);}
    finally {f.close();}
  }
});
test("language preference selects only explicit matching language, never a translation patch", async () => {
  const {directDownloadScript,normalizeDownloadLanguage} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  assert.equal(normalizeDownloadLanguage("invalid"),"original");
  const body=row("Puzzle-v1.0.zip")+row("Puzzle-v1.0-Chinese-translation.zip")+row("Puzzle-v1.0-Chinese-translation-patch.zip");
  for(const [language,outcome] of [["chinese","clicked"],["russian","language"],["manual","choose"]]){
    const f=fixture(body);
    let selected;
    f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,language)),outcome);assert.equal(f.clicks(),outcome==="clicked"?1:0);if(outcome==="clicked")assert.equal(selected,"Puzzle-v1.0-Chinese-translation.zip");}
    finally {f.close();}
  }
});
test("original preference does not silently select a translation when original is missing", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f=fixture(row("Puzzle-v1.0-Russian-translation.zip"));
  try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"language");assert.equal(f.clicks(),0);}
  finally {f.close();}
});
test("language preference applies before stable version comparison, not instead of it", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f=fixture(row("Puzzle-v1.9.zip")+row("Puzzle-v1.10.zip")+row("Puzzle-v2.0-Chinese-translation.zip"));
  let selected;
  f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
  try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"clicked");assert.equal(selected,"Puzzle-v1.10.zip");}
  finally {f.close();}
});

test("original upload wins over plural or truncated translation labels with separate version metadata", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const normal="Puzzle - Win/Linux.zip";
  const version='<span class="upload_version">Version 0.46.0</span>';
  for(const translated of ["Puzzle - Win/Linux - Translations.zip","Puzzle - Win/Linux - Translati...","Puzzle - Win/Linux - Translation…"]){
    const f=fixture(row(normal,"Windows",version)+row(translated,"Windows",version));
    let selected;
    f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".name").textContent;});
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"clicked");assert.equal(selected,normal);assert.equal(f.clicks(),1);}
    finally {f.close();}
  }
});
test("separate upload version metadata can rank otherwise identical release names", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const old='<span class="upload_version">Version 0.9.0</span>';
  const newer='<span class="upload_version">Version 0.10.0</span>';
  const f=fixture(row("Puzzle - Win/Linux.zip","Windows",old)+row("Puzzle - Win/Linux.zip","Windows",newer));
  let selected;
  f.win.document.addEventListener("click",event=>{selected=event.target.closest(".upload")?.querySelector(".upload_version").textContent;});
  try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"clicked");assert.equal(selected,"Version 0.10.0");}
  finally {f.close();}
});
test("equal displayed versions or disagreement with filename version stay manual", async () => {
  const {directDownloadScript} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for(const body of [row("Puzzle.zip","Windows","<span>Version 1.0</span>")+row("Puzzle.zip","Windows","<span>Version 1.0</span>"),row("Puzzle-v1.0.zip","Windows","<span>Version 2.0</span>")+row("Puzzle-v2.0.zip","Windows","<span>Version 2.0</span>")]){
    const f=fixture(body);
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original")),"choose");assert.equal(f.clicks(),0);}
    finally {f.close();}
  }
});

test("eligible Windows RAR and 7z releases use the official download button", async () => {
  const {directDownloadScript,preferredFileRejection} = await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  for(const filename of ["Puzzle.rar","Puzzle.7z"]){
    const f=fixture(row(filename));
    try {assert.equal(f.win.eval(directDownloadScript(url,"windows",true)),"clicked");assert.equal(f.clicks(),1);assert.equal(preferredFileRejection("windows",filename,500),undefined);}
    finally {f.close();}
  }
});

test("update probe reads only public compatible upload rows and never clicks a download",async()=>{
  const {readReleaseScript}=await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f=fixture(row("Puzzle-v1.2-win.zip","Windows","<span>Version 1.2</span>")+row("Puzzle-v2.0-mac.zip","macOS")+row("Puzzle-v2.0-win.zip","Windows",'<span class="price">$5</span>')+'<div class="devlog_list"><a href="/puzzle/devlog/42/release">Release 1.2</a></div>');
  try{
    const result=JSON.parse(JSON.stringify(f.win.eval(readReleaseScript(url))));
    assert.equal(f.clicks(),0);
    assert.deepEqual(result.rows,[{name:"Puzzle-v1.2-win.zip",translated:false,languages:[],version:"1.2"}]);
    assert.equal(result.notes.url,url+"/devlog/42/release");
  }finally{f.close();}
});

test("confirmed game update clicks exactly the matching release, never a different variant",async()=>{
  const {directDownloadScript}=await import("../../../../main/services/itch-butler/listing-page-actions.ts");
  const f=fixture(row("Puzzle-v1.0-win.zip")+row("Puzzle-v1.1-win.zip")+row("Puzzle-v9.0-win-Chinese.zip"));
  let chosen;
  f.win.document.addEventListener("click",e=>{chosen=e.target.closest(".upload")?.querySelector(".name").textContent;});
  try{
    assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original",false,{name:"Puzzle-v1.1-win.zip",version:"1.1",language:"original"})),"clicked");
    assert.equal(chosen,"Puzzle-v1.1-win.zip");
    assert.equal(f.clicks(),1);
    assert.equal(f.win.eval(directDownloadScript(url,"windows",true,"original",false,{name:"Puzzle-v2.0-win.zip",version:"2.0",language:"original"})),"choose");
    assert.equal(f.clicks(),1);
  }finally{f.close();}
});
