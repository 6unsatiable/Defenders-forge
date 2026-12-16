const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath(process.argv[2]||'DunDefOgre.Mesh.Ogre');const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm;o+=24;const nb=b.readInt32LE(o);o+=4+nb*52;
const I=()=>{const v=b.readInt32LE(o);o+=4;return v};const U16=()=>{const v=b.readUInt16LE(o);o+=2;return v};
console.log('depth',I(),'lodCount',I());
const ns=I();const secs=[];for(let s=0;s<ns;s++){secs.push({mat:U16(),chunk:U16(),base:I(),tris:U16(),sort:b[o++]});}console.log('sections',secs);
const es=I(),ec=I();console.log('index bulk elemSize',es,'count',ec);o+=es*ec;
console.log("unk",I());const nab=I();console.log("activeBones",nab,Array.from({length:6},(_,q)=>b.readUInt16LE(o+q*2)));o+=nab*2;
const nch=I();console.log('chunks',nch);
for(let c=0;c<nch;c++){const base=I(),nr=I();console.log(' chunk base',base,'rigid arr count',nr);
 // rigid vertex entries unknown size; assume 0
 if(nr){console.log('rigid non-zero; stop');break;}
 const ss=I(),sc=I();console.log('  soft bulk? elemSize',ss,'count',sc);
 // if soft verts present, skip
 o+=ss*sc; const nbm=I();console.log('  bonemap',nbm);o+=nbm*2;console.log('  nrigid',I(),'nsoft',I(),'maxInf',I());}
console.log('next dwords',Array.from({length:16},(_,q)=>b.readInt32LE(o+q*4)).join(' '),'pos',o,'of',b.length);
