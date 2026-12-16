const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath('DunDefOgre.Mesh.Ogre');const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm;o+=24;const nb=b.readInt32LE(o);o+=4;
for(let j=0;j<44;j++){const i=b.readInt32LE(o+j*4),f=b.readFloatLE(o+j*4);console.log(j,i<pkg.names.length&&i>=0?'N:'+pkg.names[i]:'',Math.abs(f)>1e-5&&Math.abs(f)<1e5?f.toFixed(4):i);}
