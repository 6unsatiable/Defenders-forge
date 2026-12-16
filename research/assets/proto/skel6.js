const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath(process.argv[2]||'DunDefOgre.Mesh.Ogre');const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm;o+=24;const nb=b.readInt32LE(o);o+=4+nb*52;
o+=8; // depth, lodcount
console.log(Array.from({length:40},(_,q)=>b.readInt32LE(o+q*4)).join(' '));
console.log(b.subarray(o,o+120).toString('hex').match(/.{1,8}/g).join(' '));
