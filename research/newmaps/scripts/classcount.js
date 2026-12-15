const fs=require('fs');const {load,CK}=require('./pk');
const want=new Set(['DunDefCrystalCore','DunDefEnemyCrystalCore','DunDefForge','DunDef_SeqAct_EnemyWaveSpawner','DunDef_SeqAct_StartWaveCycle','PlayerStart','LightMapTexture2D','ShadowMapTexture2D','StaticMeshActor','StaticMeshCollectionActor','StaticLightCollectionActor','BlockingVolume','Pylon','NavMeshBoundsVolume','PathNode','FlightPathNode','PrecomputedVisibilityVolume','DominantDirectionalLight','DirectionalLight','DirectionalLightMovable','DirectionalLightToggleable','PointLight','PointLightMovable','PointLightToggleable','SpotLight','SkyLight','Terrain','Model','ModelComponent','PostProcessVolume','DunDefMapInfo','Level','World','LevelStreamingAlwaysLoaded','LevelStreamingKismet','LevelStreamingPersistent','LightmassImportanceVolume','DunDefWaveBillboard','InterpActor','DunDefTowerPreventionVolume','DunDefTowerAllowanceVolume','DunDefMiniMap','LevelGridVolume','CullDistanceVolume','DynamicLightEnvironmentComponent','Sequence','PrefabSequence','DunDef_SeqAct_LoadLevel','SeqAct_Toggle']);
const skip=/^(Startup_|RefShaderCache|LocalShaderCache|GlobalPersistent|GuidCache|Core|Engine|UDKGame|GameFramework|IpDrv|Online|Leaderboards|DunDefMisc|DunDefEntry|DunDefTransition)/;
const out={};
for(const f of fs.readdirSync(CK).filter(f=>f.endsWith('.upk')&&!skip.test(f))){
  const m=load(f.slice(0,-4));const {pkg}=m;const h={};
  pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);if(want.has(c))h[c]=(h[c]||0)+1;});
  out[f.slice(0,-4)]=h;}
fs.writeFileSync('D:/ddmaps/r3/classcount.json',JSON.stringify(out));console.log('done',Object.keys(out).length);
