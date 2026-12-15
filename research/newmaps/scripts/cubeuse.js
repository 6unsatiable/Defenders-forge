const fs=require('fs');const {load,CK,parseAny}=require('./pk');
const skip=/^(Startup_|RefShaderCache|LocalShaderCache|GlobalPersistent|GuidCache|Core|Engine|UDKGame|GameFramework|IpDrv|Online|Leaderboards|DunDefMisc|DunDefEntry|DunDefTransition)/;
const out={};
for(const f of fs.readdirSync(CK).filter(f=>f.endsWith('.upk')&&!skip.test(f))){
  const m=load(f.slice(0,-4));const {pkg}=m;
  const targets=new Map();
  for(let i=1;i<=m.I.length;i++){const p=pkg.path(-i);if(/^EngineMeshes\.(Cube|Sphere|Cylinder|Plane|Cone)$/.test(p)||/CollisionCube$/.test(p))targets.set(-i,p);}
  if(!targets.size)continue;
  const rec={};
  pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;const x=parseAny(m,k+1);const sm=x.props.find(p=>p.name==='StaticMesh');if(!sm)return;const r=sm.raw.readInt32LE(0);if(!targets.has(r))return;
   const key=targets.get(r);const g=n=>{const p=x.props.find(p=>p.name===n);return p?(p.raw.length===1?p.raw[0]:p.raw.length):undefined};
   const sc=x.props.find(p=>p.name==='Scale3D');
   (rec[key]=rec[key]||{n:0,hidden:0,collide:0,sc:[]});const R=rec[key];R.n++;if(g('HiddenGame'))R.hidden++;if(g('CollideActors')!==0)R.collide++;if(R.sc.length<2&&sc)R.sc.push([0,4,8].map(o=>+sc.raw.readFloatLE(o).toFixed(2)));});
  if(Object.keys(rec).length)out[f.slice(0,-4)]=rec;
}
fs.writeFileSync('D:/ddmaps/r3/cubeuse.json',JSON.stringify(out,null,0));console.log('done');
