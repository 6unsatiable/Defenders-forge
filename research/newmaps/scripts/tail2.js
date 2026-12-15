const {load,parseAny}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;let n=0;const lim=Number(process.argv[3]||3);
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;const x=parseAny(m,k+1);const t=x.tail;
 if(t.length>=100&&n<lim){n++;const ng=t.readInt32LE(16);const o=20+ng*16;console.log(pkg.path(k+1),'tail',t.length,'nGuids',ng,'rest',t.length-o);
 const w=[];for(let q=o;q<t.length;q+=4){if(q+4>t.length){w.push('b:'+t.subarray(q).toString('hex'));break;}const v=t.readInt32LE(q);const f=t.readFloatLE(q);w.push((q-o)+':'+(Math.abs(v)<200000?v+(v>0&&v<=pkg.exports.length?'['+pkg.className(v)+':'+pkg.path(v)+']':v<0&&-v<=m.I.length?'[imp '+pkg.path(v)+']':''):'f'+f.toFixed(4)));}console.log(w.join('\n '));}});
