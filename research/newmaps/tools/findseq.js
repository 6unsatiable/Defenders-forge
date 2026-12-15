// node findseq.js map.upk ... : report skeleton markers per map
const {load}=require('./lib');
for(const f of process.argv.slice(2)){
  const p=load(f);
  const n=x=>p.exports.filter(e=>x.test(e.name)).length;
  const cls={};p.exports.forEach(e=>{const c=e.cls?p.name(e.cls):'';cls[c]=(cls[c]||0)+1});
  console.log(require('path').basename(f).padEnd(34),'exp',p.exports.length,'CoreCycle',n(/^Prefab_CoreGameplayCycle_Seq/),'PerLevelWS',n(/PerLevelWaveSpawners/),'Spawner',cls.DunDef_SeqAct_EnemyWaveSpawner||0,'PlayerStart',cls.PlayerStart||0,'SMA',cls.StaticMeshActor||0,'SMCA',cls.StaticMeshCollectionActor||0,'Crystal',Object.keys(cls).filter(c=>/Crystal|Core/.test(c)).join(','));
}
