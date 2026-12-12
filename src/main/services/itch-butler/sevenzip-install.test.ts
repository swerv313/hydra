import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import {parseArchiveListing,extractSevenZip} from "./sevenzip-install.ts";

const listing=(...entries:string[])=>"Listing archive: fixture\n\n--\nPath = fixture.7z\nType = 7z\nPhysical Size = 100\n\n----------\n"+entries.join("\n\n")+"\n";
const entry=(path:string,extra="",size=3)=>"Path = "+path+"\nSize = "+size+"\nPacked Size = 3\nAttributes = A\nCRC = 55BC801D\nEncrypted = -"+(extra?"\n"+extra:"");
test("validate 7z listing before writing any files",()=>{
  assert.deepEqual(parseArchiveListing(listing(entry("game\\example.exe")),"7z",100),[{name:"game/example.exe",size:3,directory:false,crc:0x55bc801d}]);
  for(const name of ["../evil.exe","C:\\evil.exe","game/../evil.exe","game/NUL.txt","game/stream:evil","game/file. ","game//file","\\\\server\\share"]) assert.throws(()=>parseArchiveListing(listing(entry(name)),"7z",100));
  assert.throws(()=>parseArchiveListing(listing(entry("game/file"),entry("GAME/FILE")),"7z",100));
  assert.throws(()=>parseArchiveListing(listing(entry("game"),entry("game/file")),"7z",100));
  for(const extra of ["Symbolic Link = elsewhere","Hard Link = elsewhere","Split After = +","Anti = +","Path = another"]) assert.throws(()=>parseArchiveListing(listing(entry("game/file",extra)),"7z",100));
  assert.throws(()=>parseArchiveListing(listing(entry("game/file").replace("Encrypted = -","Encrypted = +")),"7z",100));
  assert.throws(()=>parseArchiveListing(listing(entry("game/file")),"7z",2));
  assert.throws(()=>parseArchiveListing(listing(entry("game/file")),"rar",100));
  assert.throws(()=>parseArchiveListing(listing(entry("game/file")).replace("Physical Size = 100","Physical Size = 100\nVolumes = 2"),"7z",100));
});

function crc32(bytes:Buffer) {
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc&1)?(0xedb88320^(crc>>>1)):(crc>>>1);}
  return (crc^0xffffffff)>>>0;
}
// Build a small real RAR4 stored archive from the documented header layout.
// No proprietary RAR encoder or external test download is needed.
function rarFixture(name:string,bytes:Buffer) {
  const main=Buffer.alloc(13);
  main[2]=0x73;main.writeUInt16LE(13,5);
  main.writeUInt16LE(crc32(main.subarray(2))&0xffff,0);
  const fileName=Buffer.from(name,"ascii");
  const file=Buffer.alloc(32+fileName.length);
  file[2]=0x74;file.writeUInt16LE(0x8000,3);file.writeUInt16LE(file.length,5);
  file.writeUInt32LE(bytes.length,7);file.writeUInt32LE(bytes.length,11);
  file[15]=2;file.writeUInt32LE(crc32(bytes),16);file[24]=20;file[25]=0x30;
  file.writeUInt16LE(fileName.length,26);file.writeUInt32LE(0x20,28);fileName.copy(file,32);
  file.writeUInt16LE(crc32(file.subarray(2))&0xffff,0);
  const end=Buffer.from([0,0,0x7b,0,0x40,7,0]);end.writeUInt16LE(crc32(end.subarray(2))&0xffff,0);
  return Buffer.concat([Buffer.from("526172211a0700","hex"),main,file,bytes,end]);
}

test("bundled Windows 7-Zip extracts real 7z and RAR archives with byte checks", {skip:process.platform!=="win32"}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"hydra-archive-test-"));
  const seven=resolve("binaries/7z.exe");
  const source=join(root,"source");
  const data=Buffer.from([1,2,3]);
  try {
    await mkdir(join(source,"game"),{recursive:true});
    await writeFile(join(source,"game","example.exe"),data);
    await writeFile(join(source,"game","data.txt"),Buffer.from("sample data"));
    const archive=join(root,"game.7z");
    execFileSync(seven,["a","-t7z","-ms=on",archive,"game"],{cwd:source,stdio:"ignore",windowsHide:true});
    const rar=join(root,"game.rar");
    await writeFile(rar,rarFixture("game\\example.exe",data));
    for(const [file,format] of [[archive,"7z"],[rar,"rar"]] as const){
      const dest=join(root,"out-"+format);await mkdir(dest);
      await extractSevenZip(seven,file,dest,format,1024*1024,1024*1024,60000);
      assert.deepEqual(await readFile(join(dest,"game","example.exe")),data);
      if(format==="7z")assert.equal(await readFile(join(dest,"game","data.txt"),"utf8"),"sample data");
      const limited=join(root,"limited-"+format);await mkdir(limited);
      await assert.rejects(extractSevenZip(seven,file,limited,format,1024*1024,2,60000),/expanded-size/);
      assert.deepEqual(await readdir(limited),[]);
    }
    const corrupt=join(root,"corrupt.rar");
    const damaged=rarFixture("example.exe",data);
    damaged[damaged.length-8]^=1;
    await writeFile(corrupt,damaged);
    const badDest=join(root,"bad");await mkdir(badDest);
    await assert.rejects(extractSevenZip(seven,corrupt,badDest,"rar",1024*1024,1024*1024,60000));
    const encrypted=join(root,"encrypted.7z");
    execFileSync(seven,["a","-t7z","-ptest-password",encrypted,"game"],{cwd:source,stdio:"ignore",windowsHide:true});
    const encryptedDest=join(root,"encrypted");await mkdir(encryptedDest);
    await assert.rejects(extractSevenZip(seven,encrypted,encryptedDest,"7z",1024*1024,1024*1024,60000),/Password-protected/);
    assert.deepEqual(await readdir(encryptedDest),[]);
  } finally {await rm(root,{recursive:true,force:true});}
});
