// Builds research/newmaps/kit.json from the survey outputs in D:/ddmaps/r3 (survey.js, classcount.js, matscan.js, kit.js)
const fs=require('fs');const R='D:/ddmaps/r3/';
const kitAll=JSON.parse(fs.readFileSync(R+'kit_all.json'));const S=JSON.parse(fs.readFileSync(R+'survey.json'));const C=JSON.parse(fs.readFileSync(R+'classcount.json'));const MT=JSON.parse(fs.readFileSync(R+'mats.json'));
const sizeMB=f=>+(((S.packages[f+'.upk']||{}).size||0)/1e6).toFixed(1);
const THEMES=[[/forest|mistymire/i,'forest'],[/arab|egypt|oasis|djinn|desert/i,'desert'],[/cavern|cave|mines|talay|dungeon_scary|bridge_mines/i,'cave/mines'],[/mayan|jungle|akatiti/i,'jungle/ruins'],[/skycity|steampunk|sky/i,'sky city'],[/atlantis|aqua|ship|pirate|sea/i,'water/ship'],[/tavern|lobby/i,'tavern'],[/crystal/i,'crystal'],[/royal|garden/i,'garden'],[/rampart|spire|summit|finale|castle|throne|lev_0|shell|foundr|entryway|servants|herosh|hall/i,'castle (campaign)'],[/scifi|moon|tinker|david_tinkers/i,'sci-fi/lab'],[/snow|xmas|christ|winter/i,'winter'],[/tree|life/i,'tree of life'],[/omenak|palantir|mage|library|arcane/i,'magic tower/library']];
const theme=r=>{for(const [re,t] of THEMES)if(re.test(r))return t;return 'misc';};
// per root: counts and best donor
const fam={};
for(const p of kitAll){if(p.cat==='primitive')continue;const root=p.path.split('.')[0];const f=fam[root]||(fam[root]={root,theme:theme(root),pieces:0,withCollision:0,cats:{},donorPieces:{}});f.pieces++;if(p.collision!=='none')f.withCollision++;f.cats[p.cat]=(f.cats[p.cat]||0)+1;
  for(const d of S.meshes[p.path]?S.meshes[p.path].files:[])f.donorPieces[d]=(f.donorPieces[d]||0)+1;}
const families=Object.values(fam).map(f=>{const ds=Object.entries(f.donorPieces).filter(([d,n])=>n>=Math.max(1,Math.floor(f.pieces*0.9))).sort((a,b)=>sizeMB(a[0])-sizeMB(b[0]));const best=ds[0]||Object.entries(f.donorPieces).sort((a,b)=>b[1]-a[1])[0];
  return {root:f.root,theme:f.theme,pieces:f.pieces,withCollision:f.withCollision,categories:f.cats,smallestDonorHoldingAll:best?best[0]:null,donorSizeMB:best?sizeMB(best[0]):null,donorMapCount:Object.keys(f.donorPieces).length};}).sort((a,b)=>b.withCollision-a.withCollision);
// donor maps
const donorStats={};
for(const p of kitAll){if(p.cat==='primitive')continue;for(const d of S.meshes[p.path].files){if(['Startup_INT','Engine','UDKGame'].includes(d))continue;const s=donorStats[d]||(donorStats[d]={pieces:0,withCollision:0});s.pieces++;if(p.collision!=='none')s.withCollision++;}}
const donorMaps=Object.entries(donorStats).map(([n,s])=>{const h=C[n]||{};return {file:n+'.upk',sizeMB:sizeMB(n),kitPieces:s.pieces,kitPiecesWithCollision:s.withCollision,waveCapable:!!(h.DunDefCrystalCore&&h.DunDef_SeqAct_EnemyWaveSpawner&&h.PlayerStart&&h.DunDefForge),lightmapTextures:h.LightMapTexture2D||0,staticMeshComponents:(S.packages[n+'.upk']||{}).smc,blockingVolumes:h.BlockingVolume||0,pylons:h.Pylon||0,levels:h.Level||1};}).sort((a,b)=>b.kitPiecesWithCollision-a.kitPiecesWithCollision);
// curated pieces
const keepFam=new Set(families.slice(0,45).map(f=>f.root));const per={};const pieces=[];
const matInfo=m=>{const r=MT[m];return r?{m,lighting:r.lm.replace('EMaterialLightingModel.',''),blend:r.blend.replace('EBlendMode.','')}:{m};};
const sorted=kitAll.filter(p=>p.cat!=='primitive'&&keepFam.has(p.path.split('.')[0])).sort((a,b)=>(b.collision!=='none')-(a.collision!=='none')||b.donorCount-a.donorCount||b.radius-a.radius);
for(const p of sorted){const root=p.path.split('.')[0];const k=root+'/'+p.cat;per[k]=(per[k]||0)+1;if(per[k]>5)continue;
  pieces.push({path:p.path,category:p.cat,theme:theme(root),halfExtent:p.extent,fullSize:p.extent.map(v=>+(2*v).toFixed(0)),boundsOrigin:p.origin,sphereRadius:p.radius,collision:p.collision,bodySetup:p.bodySetup,triangles:p.tris,lightMapRes:p.lightMapRes,materials:p.materials.map(matInfo),inMaps:p.donorCount,smallestDonors:p.donors.slice(0,3)});}
const unlit=Object.entries(MT).filter(([p,r])=>/Unlit/.test(r.lm)&&/Opaque|Masked/.test(r.blend)).sort((a,b)=>b[1].files.length-a[1].files.length).slice(0,25).map(([p,r])=>({material:p,blend:r.blend.replace('EBlendMode.',''),inMaps:r.files.length,resident:r.files.includes('Startup_INT')}));
const out={
 meta:{generated:'2026-12-15',generator:'ModTool/research/newmaps/scripts/{survey,kit,classcount,matscan,buildkit}.js',source:'all .upk in UDKGame/CookedPCConsole read through server/upk.js (decompressed copies in memory only)',
  conventions:{halfExtent:'FBoxSphereBounds.BoxExtent = half size of the mesh bounding box in Unreal units; fullSize = 2 * halfExtent; boundsOrigin = box centre in mesh space',
   collision:'from the mesh RB_BodySetup.AggGeom: convexN / boxN / sphereN / capsuleN = number of simple shapes; none = the mesh has no simple collision (floors and walls in the stock maps are usually collided by BlockingVolumes or by DunDefMisc.CollisionCube blocks instead)',
   category:'heuristic from the asset name and its bounds (floor, wall, tower = tall thin or pillar-like, prop = small, rock, large = anything bigger than a prop that fits no other class); check visually before relying on it',
   materials:'materials found by pattern-scanning the mesh element table (Material or MaterialInstanceConstant reference followed by three 0/1 flags and a triangle range); lighting/blend come from the Material export when it was found in a package (MaterialInstanceConstants carry no lighting info here)',
   importable:'resident:true = lives in Engine.upk or Startup_INT.upk, which are loaded whenever the game runs, so a new map can import it with an import entry only. resident:false = a forced-export package that every stock map carries its own copy of; the new package must either be built from a donor map that contains it (smallestDonors) or copy the exports (see 03-lighting-cook-loading.md)'},
  counts:{packagesScanned:Object.keys(S.packages).length,uniqueStaticMeshes:Object.keys(S.meshes).length,candidateWorldMeshes:kitAll.length,curatedPieces:pieces.length,families:families.length}},
 resident:[
  {path:'DunDefMisc.CollisionCube',package:'Startup_INT.upk',kind:'collision block',halfExtent:[128,128,128],fullSize:[256,256,256],collision:'convex1',material:'EngineMaterials.DefaultMaterial',resident:true,note:'Used 3255 times in 100 stock maps, scaled non-uniformly (e.g. Scale3D 5,40,50) with HiddenGame=true (774 times hidden) as invisible walls and floors. Its RB_BodySetup has no pre-cooked PhysX data, so the game cooks the scaled hull at run time.'},
  {path:'EngineMeshes.Cube',package:'Engine.upk',kind:'primitive',halfExtent:[128,128,128],fullSize:[256,256,256],collision:'convex1',material:'EngineMaterials.DefaultMaterial',resident:true,note:'Same geometry as CollisionCube; used 7 times in 3 stock maps. Engine.upk is always loaded.'},
  {path:'EngineMeshes.Sphere',package:'Engine.upk (also Startup_INT)',kind:'primitive',halfExtent:[160,160,160],fullSize:[320,320,320],collision:'convex10',material:'(none)',resident:true,note:'Has pre-cooked PhysX data for 5 scales (PreCachedPhysScale).'}],
 residentUnlitMaterials:{note:'Opaque or masked MLM_Unlit materials: they ignore lightmaps and lights, so they are the way to get a fully bright (unlit) look from stock content. Only the first entry is resident; a mesh can be given any of them through StaticMeshComponent.Materials.',materials:unlit,unlitMICParent:'Base_Materials.StaticMeshes.Unlit.SM_Opaque_Unlit (Startup_INT) has 22 MaterialInstanceConstants, all weapon/projectile effects; parameters Base_Color, ColorMult, Emissive, MergeMap'},
 donorMaps:donorMaps.slice(0,40),
 waveCapableDonorsBySize:Object.entries(C).filter(([n,h])=>h.DunDefCrystalCore&&h.DunDef_SeqAct_EnemyWaveSpawner&&h.PlayerStart&&h.DunDefForge).map(([n,h])=>({file:n+'.upk',sizeMB:sizeMB(n),lightmapTextures:h.LightMapTexture2D||0,staticMeshComponents:(S.packages[n+'.upk']||{}).smc,blockingVolumes:h.BlockingVolume||0,pylons:h.Pylon||0,levels:h.Level||1,kitPieces:(donorStats[n]||{}).pieces||0,kitPiecesWithCollision:(donorStats[n]||{}).withCollision||0})).sort((a,b)=>a.sizeMB-b.sizeMB).slice(0,30),
 families:families.slice(0,70),
 pieces};
fs.writeFileSync('D:/Cracked/Dungeon Defenders/ModTool/research/newmaps/kit.json',JSON.stringify(out,null,1));
console.log(JSON.stringify(out.meta.counts),'pieces by cat',JSON.stringify(pieces.reduce((a,p)=>(a[p.category]=(a[p.category]||0)+1,a),{})));
console.log(donorMaps.slice(0,8).map(d=>d.file+' '+d.sizeMB+'MB col='+d.kitPiecesWithCollision+' wave='+d.waveCapable).join('\n'));
