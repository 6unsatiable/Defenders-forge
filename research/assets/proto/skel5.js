const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath(process.argv[2]||'DunDefOgre.Mesh.Ogre');const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm;o+=24;const nb=b.readInt32LE(o);o+=4+nb*52;
const I=()=>{const v=b.readInt32LE(o);o+=4;return v};
console.log('tail',b.length,'bones end at',o,'depth',I(),'lodCount',I());
const lodStart=o;
// sections
const ns=I();console.log('sections',ns);
for(let s=0;s<ns;s++){const mat=b.readUInt16LE(o),ch=b.readUInt16LE(o+2);const base=b.readInt32LE(o+4),tris=b.readInt32LE(o+8);console.log(' sec',{mat,ch,base,tris,rest:b.subarray(o+12,o+13).toString('hex')});o+=13;}
// remaining 24 dwords
console.log(Array.from({length:24},(_,q)=>b.readInt32LE(o+q*4)).join(' '));
