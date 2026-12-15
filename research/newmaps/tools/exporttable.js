// node exporttable.js map.upk [maxRows] : raw export/import/name table entries with flags (what a package writer must emit)
const {load}=require('./lib');const p=load(process.argv[2]);const max=+(process.argv[3]||14);const d=p.d;
const h=require('./lib').header(d);
console.log('names',h.nameCount,'@',h.nameOffset,' imports',h.importCount,'@',h.importOffset,' exports',h.exportCount,'@',h.exportOffset,' depends @',h.dependsOffset,' headerSize',h.totalHeaderSize);
// names
let o=h.nameOffset;console.log('NAME entries: int32 len(+ascii incl NUL | -len utf16) + uint64 flags');
for(let k=0;k<3;k++){const n=d.readInt32LE(o);const s=n>0?d.toString('latin1',o+4,o+4+n-1):'';const l=n>0?n:-n*2;o+=4+l;console.log(' ',k,JSON.stringify(s),'flags 0x'+d.readBigUInt64LE(o).toString(16));o+=8}
o=h.importOffset;console.log('IMPORT entries (28B): packageName(8) className(8) outer(4) objectName(8)');
for(let k=0;k<Math.min(max,h.importCount);k++){const a=[];for(let j=0;j<7;j++)a.push(d.readInt32LE(o+4*j));o+=28;console.log(' ',-(k+1),`${p.fname(a[0],a[1])} ${p.fname(a[2],a[3])} outer=${a[4]} ${p.fname(a[5],a[6])}`)}
o=h.exportOffset;console.log('EXPORT entries (68+4n B): class super outer name(8) archetype objFlags(8) size offset exportFlags netCount[n] guid(16) pkgFlags');
for(let k=0;k<Math.min(max,h.exportCount);k++){
  const i=()=>{const v=d.readInt32LE(o);o+=4;return v};
  const cls=i(),sup=i(),outer=i(),n1=i(),n2=i(),arch=i();const of=d.readBigUInt64LE(o);o+=8;const size=i(),off=i(),ef=i(),nc=i();o+=4*nc;const g=d.subarray(o,o+16).toString('hex');o+=16;const pf=i();
  console.log(' ',k+1,`cls=${cls} super=${sup} outer=${outer} name=${p.fname(n1,n2)} arch=${arch} objFlags=0x${of.toString(16)} size=${size} off=${off} expFlags=0x${ef>>>0>>>0 .toString(16)} nc=${nc} guid=${g.slice(0,8)}.. pkgFlags=0x${(pf>>>0).toString(16)}`);
}
console.log('DEPENDS @',h.dependsOffset,'= one int32 count + refs per export (',h.exportCount,'entries)');
const dd=[];for(let k=0;k<Math.min(10,h.exportCount);k++)dd.push(d.readInt32LE(h.dependsOffset+4*k));console.log(' first entries',dd.join(' '));
