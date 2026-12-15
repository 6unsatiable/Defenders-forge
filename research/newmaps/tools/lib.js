'use strict';
// shared loader: reads a .upk (decompressing to memory only; never writes to the game dir)
const fs=require('fs'),path=require('path');
const {Package,decompress}=require(path.resolve(__dirname,'../../../server/upk.js'));
function load(file){
  const raw=fs.readFileSync(file);
  const d=decompress(raw);
  const p=new Package(d);
  p.rawSize=raw.length;p.compressed=d!==raw;
  return p;
}
// header info beyond what Package keeps
function header(d){
  let o=0;const i=()=>{const v=d.readInt32LE(o);o+=4;return v};
  const h={};
  h.tag=d.readUInt32LE(0);o=4;
  const v=d.readUInt32LE(o);h.fileVersion=v&0xffff;h.licenseeVersion=v>>>16;o=8;
  h.totalHeaderSize=i();
  const n=d.readInt32LE(o);o+=4;h.folder=d.toString('latin1',o,o+n-1);o+=n;
  h.packageFlags=(i()>>>0);
  h.nameCount=i();h.nameOffset=i();h.exportCount=i();h.exportOffset=i();h.importCount=i();h.importOffset=i();
  h.dependsOffset=i();h.importExportGuidsOffset=i();h.importGuidsCount=i();h.exportGuidsCount=i();h.thumbnailTableOffset=i();
  h.guid=d.subarray(o,o+16).toString('hex');o+=16;
  const g=i();h.generations=[];for(let k=0;k<g;k++)h.generations.push({exports:i(),names:i(),netObjs:i()});
  h.engineVersion=i();h.cookerVersion=i();
  h.compressionFlags=i();h.chunkCount=i();
  return h;
}
const f32=(b,o)=>b.readFloatLE(o);
module.exports={load,header,Package,decompress};
// Actor-style exports (RF_HasStack) carry a 30-byte state-frame head before the tagged props; plain objects carry 4 (NetIndex).
// Returns {head, props, tail} trying head sizes 4 and 30 first, then a scan.
module.exports.parseAny=function(p,ref){
  const e=p.exports[ref-1];const buf=p.d.subarray(e.offset,e.offset+e.size);
  for(const start of [4,30,8,12,16,20,24,28,34,38,42]){
    const r=p.readProps(buf,start);
    if(r&&r.props.length&&(r.end===buf.length||r.end+4<=buf.length||true)&&r.end<=buf.length){
      // accept only when the list ends exactly at end of export, or leaves a small tail
      if(buf.length-r.end<4000)return{head:buf.subarray(0,start),props:r.props,tail:buf.subarray(r.end),start,end:r.end};
    }
  }
  const r=p.readProps(buf,4);return r?{head:buf.subarray(0,4),props:r.props,tail:buf.subarray(r.end),start:4,end:r.end}:null;
};
