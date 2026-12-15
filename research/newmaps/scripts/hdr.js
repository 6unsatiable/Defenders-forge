'use strict';
// Dump full UE3 package summary header + chunk table. usage: node hdr.js file.upk
const fs=require('fs');const {readString}=require('../../../server/upk');
function header(d){
  let o=0;const h={};const i=()=>{const v=d.readInt32LE(o);o+=4;return v;};
  h.tag=d.readUInt32LE(0).toString(16);h.ver=d.readUInt16LE(4);h.lic=d.readUInt16LE(6);o=8;h.headerSize=i();
  let s;[s,o]=readString(d,o);h.folder=s;
  h.flags=(d.readUInt32LE(o)).toString(16);o+=4;
  h.nameCount=i();h.nameOff=i();h.exportCount=i();h.exportOff=i();h.importCount=i();h.importOff=i();h.dependsOff=i();
  h.impExpGuidsOff=i();h.impGuidsCount=i();h.expGuidsCount=i();h.thumbOff=i();
  h.guid=d.subarray(o,o+16).toString('hex');o+=16;
  const g=i();h.gens=[];for(let k=0;k<g;k++)h.gens.push([i(),i(),i()]);
  h.engineVer=i();h.cookerVer=i();h.compFlags=i();const cc=i();h.chunks=[];
  for(let k=0;k<cc;k++)h.chunks.push([i(),i(),i(),i()]);
  h.afterChunks=o;
  return h;
}
module.exports={header};
if(require.main===module){
  const fd=fs.openSync(process.argv[2],'r');const b=Buffer.alloc(1<<20);fs.readSync(fd,b,0,1<<20,0);
  console.log(JSON.stringify(header(b),null,1));
}
