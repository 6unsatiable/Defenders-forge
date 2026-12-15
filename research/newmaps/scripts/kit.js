const fs=require('fs');const s=require('./survey.json');
const RES=new Set(['Engine','UDKGame','Startup_INT']);
const size=f=>(s.packages[f+'.upk']||{}).size||1e12;
const SKIPROOT=/(FX|VFX|Weapon|Equip|Armor|Accessor|Skin|Familiar|Pet|Mask|Hat|Bracer|Feather|Shaman|Warden|Hermit|Barbarian|Guardian|Gunwitch|RobotGirl|Summoner|Oni_|CDT|Goal|CrystalCores|Towers$|Icons|Token|Crossbow|Staff|Sword|Spear|Halloween_|Thanksgiving|Holiday|Jester|Palantir_Acc|WW2)/i;
const types=a=>{if(!a)return 'none';const t=[];if(a.ConvexElems)t.push('convex'+a.ConvexElems);if(a.BoxElems)t.push('box'+a.BoxElems);if(a.SphereElems)t.push('sphere'+a.SphereElems);if(a.SphylElems)t.push('capsule'+a.SphylElems);return t.length?t.join('+'):'none';};
function cat(m){const [ex,ey,ez]=m.extent.map(Math.abs);const big=Math.max(ex,ey),small=Math.min(ex,ey);const n=m.path.toLowerCase();
 if(/floor|ground|tile|platform|plank|bridge|path|road|deck|slab/.test(n)&&ez<big*0.5)return 'floor';
 if(/wall|fence|rail|barrier|parapet|battlement/.test(n))return 'wall';
 if(/tower|pillar|column|spire|obelisk|turret|post/.test(n))return 'tower';
 if(ez<big*0.2&&big>=100)return 'floor';
 if(small<big*0.25&&ez>=big*0.35&&big>=100)return 'wall';
 if(ez>1.6*big&&big>=30&&big<=500)return 'tower';
 if(big<150&&ez<150)return 'prop';
 if(/rock|cliff|mountain|stone/.test(n))return 'rock';
 return 'large';}
const out=[];
for(const m of Object.values(s.meshes)){
  const root=m.path.split('.')[0];
  const res=m.files.every(f=>RES.has(f));
  const engineOnly=m.files.some(f=>f==='Engine');
  if(res&&!engineOnly)continue;                 // weapons/FX living in Startup are not world kit
  if(!engineOnly&&SKIPROOT.test(root))continue;
  if(!m.extent.every(Number.isFinite)||m.radius>30000||m.radius<=0)continue;
  const ag=m.bodySetupInfo&&m.bodySetupInfo.agg;const col=types(ag);
  const tris=m.mats.reduce((a,x)=>a+x.tris,0);
  const donors=m.files.filter(f=>!RES.has(f)).sort((a,b)=>size(a)-size(b));
  out.push({path:m.path,cat:engineOnly?'primitive':cat(m),extent:m.extent.map(x=>+x.toFixed(1)),origin:m.origin.map(x=>+x.toFixed(1)),radius:+m.radius.toFixed(1),collision:col,bodySetup:m.bodySetup?m.bodySetup.split('.').slice(-1)[0]:null,tris,materials:[...new Set(m.mats.map(x=>x.m))].slice(0,4),lightMapRes:m.lmres,resident:engineOnly||res,donors:engineOnly?['Engine.upk (always loaded)']:donors.slice(0,4),donorCount:donors.length,exportFlags:m.flags});
}
console.log('candidates',out.length);
const c={};for(const o of out){const k=o.cat+'/'+(o.collision==='none'?'nocol':'col');c[k]=(c[k]||0)+1;}console.log(c);
fs.writeFileSync('kit_all.json',JSON.stringify(out));
