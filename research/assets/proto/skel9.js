const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const name=process.argv[2]||'DunDefOgre.Mesh.Ogre';
const k=pkg.findPath(name);const x=pkg.parseExport(k);const b=x.tail;let o=28;const nm=b.readInt32LE(o);o+=4+4*nm+24;const nb=b.readInt32LE(o);o+=4+nb*52;
const I=()=>{const v=b.readInt32LE(o);o+=4;return v};const U16=()=>{const v=b.readUInt16LE(o);o+=2;return v};
const log=(...a)=>console.log(...a);
log(name,'bones',nb,'depth',I(),'lods',I());
const ns=I();const secs=[];for(let s=0;s<ns;s++)secs.push({mat:U16(),chunk:U16(),base:I(),tris:U16(),sort:b[o++]});log('sections',JSON.stringify(secs));
const es=I(),ec=I();o+=es*ec;log('idx',es,ec,'at',o);
log('shadow?',I());
const nab=I();o+=nab*2;log('active',nab);
log('X',I());
const nch=I();log('chunks',nch);
for(let c=0;c<nch;c++){const base=I(),nr=I(),nsft=I();const nbm=I();o+=nbm*2;const a=I(),bb=I(),cc=I();log(' chunk base',base,'rigid',nr,'soft',nsft,'bonemap',nbm,'then',a,bb,cc);}
log('Size?',I(),'NumVerts?',I(),'RequiredBones n',I());
const rb=b.readInt32LE(o-4);o+=rb;
log('after reqbones',o,'next',Array.from({length:12},(_,q)=>b.readInt32LE(o+q*4)).join(' '));
