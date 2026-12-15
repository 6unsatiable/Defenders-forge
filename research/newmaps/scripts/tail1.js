const {load,parseAny}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;let n=0;const lim=Number(process.argv[3]||3);
const sizes={};
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;const x=parseAny(m,k+1);const t=x.tail;
 sizes[t.length]=(sizes[t.length]||0)+1;
 if(t.length>=100&&n<lim){n++;console.log(pkg.path(k+1),'tail',t.length,'mesh',(x.props.find(p=>p.name==='StaticMesh')||{}).raw?pkg.path(x.props.find(p=>p.name==='StaticMesh').raw.readInt32LE(0)):'');
 const w=[];for(let o=0;o+4<=Math.min(t.length,200);o+=4){const v=t.readInt32LE(o);const f=t.readFloatLE(o);w.push(o+':'+(v>-100000&&v<100000?v:'f'+f.toFixed(3)));}console.log(w.join(' '));}});
console.log(JSON.stringify(Object.entries(sizes).sort((a,b)=>b[1]-a[1]).slice(0,12)));
