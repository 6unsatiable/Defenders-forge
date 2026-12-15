const {load,parseAny}=require('./pk');const {fmt}=require('./props');const m=load(process.argv[2]);const {pkg}=m;
let st={};let ex=[];
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;const x=parseAny(m,k+1);const g=n=>{const p=x.props.find(p=>p.name===n);return p?p.raw[0]!==0:undefined};
 const key='dynLights='+g('bAcceptsDynamicLights')+' lm='+(x.tail.length>4)+' acceptsLights='+g('bAcceptsLights')+' forceDLM='+g('bForceDirectLightMap')+' DLE='+(x.props.some(p=>p.name==='LightEnvironment'));st[key]=(st[key]||0)+1;
 if(g('bAcceptsDynamicLights')&&ex.length<4){const sm=x.props.find(p=>p.name==='StaticMesh');ex.push(pkg.path(k+1)+' mesh='+(sm?pkg.path(sm.raw.readInt32LE(0)):'-')+' tail='+x.tail.length);}});
console.log(process.argv[2],JSON.stringify(st,null,0));console.log(ex.join('\n'));
