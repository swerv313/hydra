// Small deterministic ZIP fixture; stored entries only, no external programs.
function crc32(bytes:Uint8Array){
  let crc=0xffffffff;
  for(const byte of bytes){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}
export function fixtureFiles(revision:number){
  if(!Number.isInteger(revision)||revision<0||revision>9999)throw Error("Invalid test revision.");
  const folder="HydraFixture-1."+revision+".0";
  return [
    [folder+"/HydraFixture.exe",Buffer.from("HYDRA TEST FIXTURE - NOT AN EXECUTABLE\n")],
    [folder+"/renpy/runtime.py",Buffer.from("# Fixture layout only; no runtime code.\n")],
    [folder+"/game/options.rpy",Buffer.from('define config.version = "1.'+revision+'.0"\ndefine config.save_directory = "HydraUpdateFixture"\n')],
    [folder+"/game/revision-"+revision+".rpa",Buffer.alloc(4*1024*1024,revision%256)],
  ] as const;
}
export function makeFixtureZip(revision:number){
  const chunks:Buffer[]=[],central:Buffer[]=[];
  let offset=0;
  for(const [filename,data] of fixtureFiles(revision)){
    const name=Buffer.from(filename),crc=crc32(data);
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26);
    chunks.push(local,name,data);
    const entry=Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(data.length,24);entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);
    central.push(entry,name);
    offset+=local.length+name.length+data.length;
  }
  const index=Buffer.concat(central),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(central.length/2,8);end.writeUInt16LE(central.length/2,10);end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...chunks,index,end]);
}
