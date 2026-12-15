const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X}=m;
const h={};pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);h[c]=(h[c]||0)+1;});
console.log(Object.entries(h).sort((a,b)=>b[1]-a[1]).slice(0,50).map(([k,v])=>k+':'+v).join('  '));
// top-level exports (outer 0)
const top=[];pkg.exports.forEach((e,k)=>{if(!e.outer)top.push(pkg.className(k+1)+':'+e.name+'('+X[k].eflags+')')});console.log('TOP',top.length,top.slice(0,80).join(' '));
const imp={};m.I.forEach((x,k)=>{let r=-(k+1);while(pkg.obj(r).outer)r=pkg.obj(r).outer;const rn=pkg.obj(r).name;imp[rn]=(imp[rn]||0)+1;});console.log('IMPROOTS',JSON.stringify(imp));
