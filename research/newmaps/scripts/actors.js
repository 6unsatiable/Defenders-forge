const {load}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;
const pl=pkg.exports.findIndex((e,i)=>pkg.className(i+1)==='Level')+1;
const h={};pkg.exports.forEach((e,k)=>{if(e.outer!==pl)return;const c=pkg.className(k+1);h[c]=(h[c]||0)+1;});
console.log(process.argv[2],'level#',pl,'actors',Object.values(h).reduce((a,b)=>a+b,0));
console.log(Object.entries(h).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+':'+v).join('  '));
