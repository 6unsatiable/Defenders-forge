const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
for(const n of ['DunDefWeaponSwords.Mesh.SK.sword02_SK','DunDefOgre.Mesh.SK.OrcBruiser_SK']){const k=pkg.findPath(n);const x=pkg.parseExport(k);const b=x.tail;
const f=o=>+b.readFloatLE(o).toFixed(2);const nm=b.readInt32LE(28);let o=32+nm*4;
console.log(n,'size',pkg.exports[k-1].size,'bounds origin',[f(0),f(4),f(8)],'extent',[f(12),f(16),f(20)],'radius',f(24),'materials',nm,'origin',[f(o),f(o+4),f(o+8)],'rotOrigin',[b.readInt32LE(o+12),b.readInt32LE(o+16),b.readInt32LE(o+20)],'props',x.props.map(p=>p.name).join(','));
o+=24;const nb=b.readInt32LE(o);console.log(' bones',nb);const bn=pkg.fname(b.readInt32LE(o+4),b.readInt32LE(o+8));console.log(' bone0',bn);
const sk=x.props.find(p=>p.name==='Sockets');if(sk){const c=sk.raw.readInt32LE(0);console.log(' sockets',c,Array.from({length:c},(_,i)=>pkg.path(sk.raw.readInt32LE(4+i*4))).join(','))}}
