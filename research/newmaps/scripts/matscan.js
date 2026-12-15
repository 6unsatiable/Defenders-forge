const fs=require('fs');const {load,CK,parseAny}=require('./pk');const {fmt}=require('./props');
const skip=/^(RefShaderCache|LocalShaderCache|GlobalPersistent|GuidCache|Startup_(DEU|ESN|FRA|ITA))/;
const out={};
for(const f of fs.readdirSync(CK).filter(f=>f.endsWith('.upk')&&!skip.test(f))){
  const m=load(f.slice(0,-4));const {pkg}=m;
  pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);if(c!=='Material')return;const p=pkg.path(k+1);const x=parseAny(m,k+1);if(!x)return;
   const g=n=>{const q=x.props.find(q=>q.name===n);return q?fmt(pkg,q):undefined};
   const r=out[p]||(out[p]={lm:g('LightingModel')||'MLM_Phong',blend:g('BlendMode')||'BLEND_Opaque',twoSided:g('TwoSided'),files:[]});r.files.push(f.slice(0,-4));});
}
fs.writeFileSync('D:/ddmaps/r3/mats.json',JSON.stringify(out));console.log('done',Object.keys(out).length);
