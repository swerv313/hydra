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
  assert.match(automaticZipRejection("Puzzle.7z",500),/not a ZIP/);
  assert.match(automaticZipRejection("Puzzle",500),/not a ZIP/);
});
