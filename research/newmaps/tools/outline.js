'use strict';
// Map outline dumper.   node outline.js <map.upk> [--classes] [--imports] [--actors] [--kismet] [--all]
//   default: header + chunk table summary + level field map + WorldInfo/MapInfo + actor-class table + package split
//   Reads the game's .upk directly (decompressing in memory only), never writes anything.
const path=require('path');
const {load,header,parseAny}=require('./lib');
const {parseFull}=require('./levelfull');
const {fmtProp}=require('./props');
const args=process.argv.slice(2);const f=args[0];
if(!f){console.log('usage: node outline.js map.upk [--classes] [--imports] [--actors] [--kismet] [--all]');process.exit(1)}
const has=n=>args.includes(n)||args.includes('--all');
const p=load(f);const h=header(p.d);
const cn=e=>e.cls?p.name(e.cls):'(classdef)';
console.log('FILE',path.basename(f),'raw',p.rawSize,'unpacked',p.d.length,'wasCompressed',p.compressed);
console.log(`HEADER ver=${h.fileVersion}/${h.licenseeVersion} flags=0x${h.packageFlags.toString(16)} names=${h.nameCount} exports=${h.exportCount} imports=${h.importCount} headerSize=${h.totalHeaderSize} exportTable@${h.exportOffset} importTable@${h.importOffset} depends@${h.dependsOffset} netObjects=${h.generations[0].netObjs}`);
const levelRef=p.exports.findIndex(e=>cn(e)==='Level')+1,worldRef=p.exports.findIndex(e=>cn(e)==='World')+1;
if(!levelRef){console.log('no Level export: not a map');process.exit(0)}
const le=p.exports[levelRef-1];
console.log(`WORLD #${worldRef} ${p.path(worldRef)} size=${p.exports[worldRef-1].size}   LEVEL #${levelRef} ${p.path(levelRef)} size=${le.size} @${le.offset}`);
console.log('\nLEVEL FIELD MAP (offsets inside the Level export)');
const full=parseFull(p,levelRef);const L=full.L;
console.log(`  [0,4)  NetIndex   [4,${L.propEnd}) tagged props (${L.props.map(q=>q.name+'='+fmtProp(p,q)).join(', ')||'none'})`);
console.log(`  [${L.propEnd},${L.propEnd+4}) owner ref -> ${p.path(L.ownerRef)};  [${L.propEnd+4},${L.propEnd+8}) actor count ${L.actors.length}; actor refs [${L.propEnd+8},${L.actorsEnd})`);
console.log(`  FURL ${JSON.stringify(L.url)}  [${L.actorsEnd},${L.afterUrl})`);
for(const x of full.F)console.log('  ['+x.start+','+x.end+')',x.name,'-',x.extra||'');
if(full.error)console.log('  ERROR',full.error);
// WorldInfo
const wi=L.actors.find(r=>r&&cn(p.exports[r-1])==='WorldInfo');
if(wi){console.log('\nWORLDINFO #'+wi);const x=parseAny(p,wi);for(const q of x.props){if(/^(DefaultPostProcessSettings|ClientDestroyedActorContent|VisibleGroups|BookMarks)/.test(q.name))continue;console.log('  '+q.name+' = '+fmtProp(p,q).slice(0,160))}
  const mi=x.props.find(q=>q.name==='MyMapInfo');if(mi){const r=mi.raw.readInt32LE(0);console.log('  -- MapInfo #'+r+' '+cn(p.exports[r-1]));const y=parseAny(p,r);for(const q of y.props)console.log('     '+q.name+' = '+fmtProp(p,q).slice(0,120))}}
// actors
const hist={};L.actors.forEach(r=>{const c=r?cn(p.exports[r-1]):'(null slot)';hist[c]=(hist[c]||0)+1});
console.log('\nACTORS (Level.Actors, '+L.actors.length+' slots)');
console.log('  '+Object.entries(hist).sort((a,b)=>b[1]-a[1]).map(([c,n])=>c+':'+n).join('  '));
if(has('--actors'))L.actors.forEach((r,k)=>{if(!r)return;const e=p.exports[r-1];const x=parseAny(p,r);const loc=x&&x.props.find(q=>q.name==='Location');console.log(`  [${k}] #${r} ${cn(e)} ${e.name} ${loc?fmtProp(p,loc):''}`)});
// export classes
const ch=new Map();p.exports.forEach(e=>{const c=cn(e);const a=ch.get(c)||{n:0,b:0};a.n++;a.b+=e.size;ch.set(c,a)});
if(has('--classes')){console.log('\nEXPORT CLASSES (count, bytes)');for(const [c,a] of [...ch].sort((x,y)=>y[1].b-x[1].b))console.log('  '+c.padEnd(42),String(a.n).padStart(6),String(a.b).padStart(10))}
// package split
const top=ref=>{let r=ref;for(let g=0;g<64;g++){const o=p.exports[r-1].outer;if(o<=0)return o<0?'import':p.exports[r-1].name;r=o}return '?'};
const ps={};p.exports.forEach((e,k)=>{const t=top(k+1);const a=ps[t]=ps[t]||{n:0,b:0};a.n++;a.b+=e.size});
console.log('\nOBJECTS BY TOP-LEVEL PACKAGE (n, bytes)  [TheWorld = the level itself; others = content copied into this map]');
console.log('  '+Object.entries(ps).sort((a,b)=>b[1].b-a[1].b).slice(0,14).map(([t,a])=>`${t}:${a.n}/${a.b}`).join('  '));
if(has('--imports')){const im={};p.imports.forEach((i,k)=>{let r=-(k+1);for(let g=0;g<64;g++){const o=p.imports[-r-1].outer;if(o>=0)break;r=o}const t=p.imports[-r-1].name;im[t]=(im[t]||0)+1});
  console.log('\nIMPORTS BY PACKAGE');console.log('  '+Object.entries(im).sort((a,b)=>b[1]-a[1]).map(([t,n])=>t+':'+n).join('  '))}
if(has('--kismet')){console.log('\nKISMET (see kismet.js for links/props)');require('child_process').spawnSync(process.execPath,[path.join(__dirname,'kismet.js'),f,'--depth','2'],{stdio:'inherit'})}
