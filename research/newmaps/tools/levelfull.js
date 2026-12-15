'use strict';
// node levelfull.js map.upk : full ULevel field map (offsets relative to the start of the Level export).
// Fields before the physics-cache block are parsed exactly; the variable-length physics store is skipped by locating
// the version triple + Nav list block that follows it (validated against the actor list).
const {load}=require('./lib');const {parseLevel}=require('./level');
const MAGIC=0x02080390;
function parseFull(p,ref){
  const L=parseLevel(p,ref);const b=L.buf;let o=L.afterUrl;const F=[];
  const i=()=>{const v=b.readInt32LE(o);o+=4;return v};
  const mark=(name,start,extra)=>F.push({name,start,end:o,extra});
  let s=o;const model=i();mark('Model',s,p.path(model));
  s=o;let n=i();for(let k=0;k<n;k++)i();mark('ModelComponents',s,n+' refs');
  s=o;n=i();const gs=[];for(let k=0;k<n;k++)gs.push(i());mark('GameSequences',s,gs.map(r=>p.path(r)).join(','));
  s=o;n=i();let inst=0;for(let k=0;k<n;k++){i();const c=i();inst+=c;o+=c*20}mark('TextureToInstancesMap',s,n+' textures, '+inst+' instances x20B');
  s=o;let ne=i();let by=0;for(let k=0;k<ne;k++){const l=i();o+=l;by+=l}mark('CachedPhysBSPData',s,ne+' elements, '+by+' bytes');
  s=o;n=i();o+=n*20;mark('CachedPhysSMDataMap',s,n+' entries x20B (BodySetup ref, Scale3D, store index)');
  const physStoreStart=o;
  // locate the version triple + nav block
  const actors=new Set(L.actors);const ok=v=>v===0||actors.has(v);
  const hasNav=L.actors.some(r=>r&&/PlayerStart|PathNode|Pylon|NavigationPoint|CustomNode/.test(p.name(p.exports[r-1].cls)));
  let found=-1;
  for(let q=o;q+9*4<=b.length;q++){
    const a=b.readInt32LE(q),bb=b.readInt32LE(q+4),c=b.readInt32LE(q+8);
    if(![a,bb,c].every(v=>v===0||v===MAGIC))continue;
    const nav=[];for(let k=0;k<6;k++)nav.push(b.readInt32LE(q+12+4*k));
    if(!nav.every(ok))continue;
    if(hasNav&&(nav[0]===0||nav[1]===0))continue;
    if((nav[0]===0)!==(nav[1]===0)||(nav[4]===0)!==(nav[5]===0)||(nav[2]===0)!==(nav[3]===0))continue;
    found=q;break;
  }
  if(found<0)return{L,F,error:'nav block not found'};
  F.push({name:'PhysStore+PerTri (SMDataStore, PerTriMap, PerTriStore) - not decoded',start:physStoreStart,end:found,extra:(found-physStoreStart)+' bytes'});
  o=found;s=o;const ver=[i(),i(),i()];mark('CachedPhysDataVersions[3]',s,ver.map(v=>'0x'+(v>>>0).toString(16)).join(' '));
  s=o;const nav=[];for(let k=0;k<6;k++)nav.push(i());
  const nm=r=>r?p.name(p.exports[r-1].cls)+'#'+r:'null';
  mark('Nav/Cover/Pylon list heads',s,['NavListStart','NavListEnd','CoverListStart','CoverListEnd','PylonListStart','PylonListEnd'].map((t,k)=>t+'='+nm(nav[k])).join(' '));
  s=o;F.push({name:'trailing (precomputed light/visibility etc.)',start:o,end:b.length,extra:(b.length-o)+' bytes, first ints '+[0,1,2,3].map(k=>o+4*k+4<=b.length?b.readInt32LE(o+4*k):'-').join(' ')});
  return{L,F};
}
module.exports={parseFull};
if(require.main===module){
  const p=load(process.argv[2]);
  const ref=p.exports.findIndex(e=>e.cls&&p.name(e.cls)==='Level')+1;
  const {L,F,error}=parseFull(p,ref);
  console.log(`Level export #${ref} size ${L.buf.length}; props end @${L.propEnd}; owner=${L.ownerRef}; actors=${L.actors.length} @[${L.propEnd+8}..${L.actorsEnd}); URL map=${L.url.map} port=${L.url.port}; URL end @${L.afterUrl}`);
  for(const f of F)console.log(' ',String(f.start).padStart(8),String(f.end).padStart(8),f.name.padEnd(40),f.extra||'');
  if(error)console.log('ERR',error);
}
