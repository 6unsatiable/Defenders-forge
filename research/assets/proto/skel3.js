'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath(process.argv[2]||'DunDefOgre.Mesh.Ogre');
const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm;o+=24;const nb=b.readInt32LE(o);o+=4;
console.log(pkg.path(k),'props',x.props.map(p=>p.name),'nm',nm,'nb',nb);
for(let j=0;j<5;j++){const row=[];for(let q=0;q<14;q++){const v=b.readInt32LE(o+j*56+q*4);const f=b.readFloatLE(o+j*56+q*4);row.push(q===0||q===1?v:(Math.abs(f)>1e-6&&Math.abs(f)<1e6?f.toFixed(3):v));}console.log(j,pkg.fname(row[0],row[1]),row.slice(2).join(' '))}
