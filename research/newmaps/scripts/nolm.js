const {load,parseAny}=require('./pk');const {fmt}=require('./props');const m=load(process.argv[2]);const {pkg}=m;let n=0;const kinds={};
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;const x=parseAny(m,k+1);if(x.tail.length>4)return;
 const sm=x.props.find(p=>p.name==='StaticMesh');const nm=sm?pkg.path(sm.raw.readInt32LE(0)):'(archetype)';const own=pkg.path(pkg.exports[k].outer);
 const key=x.props.map(p=>p.name).filter(p=>!/Replacement|LightingChannels|StaticMesh$/.test(p)).sort().join(',');kinds[key]=(kinds[key]||0)+1;
 if(n++<Number(process.argv[3]||6))console.log(own.slice(0,70),'|',nm,'|',x.props.map(p=>p.name+'='+fmt(pkg,p)).filter(s=>!/ReplacementPrimitive|LightingChannels/.test(s)).join('; ').slice(0,260));});
console.log('kinds',JSON.stringify(kinds));
