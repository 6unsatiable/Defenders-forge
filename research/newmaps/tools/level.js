'use strict';
// Level (ULevel) export reader. Layout verified against DD_TreeofLife, DD_Oasis, DD_Entryway_03 (see 01-level-structure.md).
const {readString}=require(require('path').resolve(__dirname,'../../../server/upk.js'));
function parseLevel(p,ref){
  const e=p.exports[ref-1];const b=p.d.subarray(e.offset,e.offset+e.size);
  const x=p.parseExport(ref);
  let o=x.head.length+ (b.length-x.head.length-x.tail.length);   // end of property list ("None")
  const L={propEnd:o,props:x.props};
  const i=()=>{const v=b.readInt32LE(o);o+=4;return v};
  L.ownerRef=i();                       // TTransArray owner = the level itself
  const n=i();L.actors=[];for(let k=0;k<n;k++)L.actors.push(i());
  L.actorsEnd=o;
  const s=()=>{const r=readString(b,o);o=r[1];return r[0]};
  L.url={protocol:s(),host:s(),map:s(),portal:s()};
  const opc=i();L.url.op=[];for(let k=0;k<opc;k++)L.url.op.push(s());
  L.url.port=i();L.url.valid=i();
  L.afterUrl=o;L.buf=b;
  return L;
}
module.exports={parseLevel};
if(require.main===module){
  const {load}=require('./lib');
  const p=load(process.argv[2]);
  const ref=p.exports.findIndex(e=>e.cls&&p.name(e.cls)==='Level')+1;
  const L=parseLevel(p,ref);
  console.log('level export',ref,'propEnd',L.propEnd,'owner',L.ownerRef,'actors',L.actors.length,'url',JSON.stringify(L.url),'afterUrl',L.afterUrl,'size',L.buf.length);
  const b=L.buf;let o=L.afterUrl;
  const out=[];for(let k=0;k<24;k++){out.push(b.readInt32LE(o+k*4))}
  console.log('next ints',out.join(' '));
}
