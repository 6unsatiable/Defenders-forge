const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const h={};let n=0;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='Material')return;const x=pkg.parseExport(k+1);if(!x)return;n++;const fl=x.props.filter(p=>/^bUsedWith/.test(p.name)&&p.raw[0]).map(p=>p.name.replace('bUsedWith','')).sort().join('+')||'none';h[fl]=(h[fl]||0)+1});
console.log(n,Object.entries(h).sort((a,b)=>b[1]-a[1]).slice(0,10));
// MIC parent chain for the sword mesh material
const k=pkg.findPath('DunDefWeaponSwords.Mesh.SK.sword02_SK');const x=pkg.parseExport(k);const b=x.tail;const mat=b.readInt32LE(32);console.log('sword mat',pkg.className(mat),pkg.path(mat));
const mx=pkg.parseExport(mat);mx.props.forEach(p=>{let v=p.raw.length<=8?p.raw.toString('hex'):p.raw.length+'B';if(p.type==='ObjectProperty')v=pkg.path(p.raw.readInt32LE(0));console.log('  ',p.name,p.type,v)});
