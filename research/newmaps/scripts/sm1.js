const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X,d}=m;
let n=0;const roots={};
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMesh')return;n++;let r=k+1;while(pkg.obj(r).outer)r=pkg.obj(r).outer;const rn=pkg.obj(r).name;roots[rn]=(roots[rn]||0)+1;
 if(n<=3){const x=pkg.parseExport(k+1);console.log(pkg.path(k+1),'size',e.size,'headlen',x.head.length,'props',x.props.map(p=>p.name+':'+p.type+':'+p.raw.length).join(','));
  const t=x.tail;console.log('tail',t.length,'f',[0,4,8,12,16,20,24].map(o=>t.readFloatLE(o).toFixed(2)).join(' '),'int@28',t.readInt32LE(28),t.readInt32LE(32),t.readInt32LE(36),t.readInt32LE(40));console.log(' head hex',x.head.toString('hex'));}
});
console.log(n,JSON.stringify(Object.entries(roots).sort((a,b)=>b[1]-a[1]).slice(0,40)));
