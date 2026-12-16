'use strict';
// helper: load + decompress a package, parse extended export info. usage: const {load}=require('./pk')
const fs=require('fs');
const U=require('../../../server/upk');
const {header}=require('./hdr');
const CK=(process.env.DD_GAME||require('path').resolve(__dirname,'../../../..'))+'/UDKGame/CookedPCConsole/';
function load(nameOrPath){
  const p=/[\\/]/.test(nameOrPath)?nameOrPath:CK+nameOrPath+'.upk';
  const raw=fs.readFileSync(p);
  const hdr=header(raw);
  const d=U.decompress(raw);
  const pkg=new U.Package(d);
  // extended export parse
  const h2=header(d);
  let o=h2.exportOff;const i=()=>{const v=d.readInt32LE(o);o+=4;return v;};
  const X=[];
  for(let k=0;k<h2.exportCount;k++){
    const cls=i(),sup=i(),outer=i(),nm=i(),nn=i(),arch=i();
    const of=d.readBigUInt64LE(o);o+=8;
    const size=i(),offset=i(),eflags=i();const n=i();const nets=[];for(let j=0;j<n;j++)nets.push(i());
    const guid=d.subarray(o,o+16).toString('hex');o+=16;const pflags=i();
    X.push({cls,sup,outer,arch,objFlags:of,size,offset,eflags,nets,guid,pflags});
  }
  // import ext
  o=h2.importOff;const I=[];
  for(let k=0;k<h2.importCount;k++){const a=i(),an=i(),b=i(),bn=i(),outer=i(),n1=i(),n2=i();I.push({pkgName:pkg.fname(a,an),cls:pkg.fname(b,bn),outer,name:pkg.fname(n1,n2)});}
  return {pkg,d,hdr:h2,rawHdr:hdr,X,I,rawSize:raw.length,file:p};
}
module.exports={load,CK,U};
// parse any export's tagged property list by brute-forcing the start offset (actors have a state-frame header)
module.exports.parseAny=function(m,ref,maxStart=96){
  const e=m.pkg.exports[ref-1];const buf=m.d.subarray(e.offset,e.offset+e.size);
  for(let s=4;s<Math.min(maxStart,buf.length);s++){const r=m.pkg.readProps(buf,s);if(r&&(r.props.length||s>=4)&&r.end<=buf.length){ if(r.props.length||s===4) return {start:s,props:r.props,tail:buf.subarray(r.end),head:buf.subarray(0,s)};}}
  return null;
};
