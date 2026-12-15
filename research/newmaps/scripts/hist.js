const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X,I}=m;
console.log(JSON.stringify(Object.assign({},m.hdr,{chunks:undefined})),'decomp',m.d.length);
const h={};pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);h[c]=(h[c]||0)+1;});
console.log(Object.entries(h).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+':'+v).join('  '));
const ip={};I.forEach((x,k)=>{if(x.cls==='Package')ip[x.name]=1;});console.log('IMPORT PACKAGES',Object.keys(ip).join(' '));
