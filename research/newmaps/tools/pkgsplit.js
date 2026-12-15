// node pkgsplit.js map.upk : exports grouped by top-level package (level objects vs embedded copies of shared content)
const {load}=require('./lib');const p=load(process.argv[2]);
const top=ref=>{let r=ref;for(let g=0;g<64;g++){const o=p.exports[r-1].outer;if(!o)break;if(o<0)return 'import:'+p.path(o).split('.')[0];r=o}return p.exports[r-1].name};
const t={};p.exports.forEach((e,k)=>{const n=top(k+1);const a=t[n]=t[n]||{n:0,b:0,cls:{}};a.n++;a.b+=e.size;const c=e.cls?p.name(e.cls):'(classdef)';a.cls[c]=(a.cls[c]||0)+1});
const tot=p.exports.reduce((s,e)=>s+e.size,0);
console.log('total export bytes',tot);
for(const [n,a] of Object.entries(t).sort((x,y)=>y[1].b-x[1].b))console.log(n.padEnd(40),String(a.n).padStart(6),String(a.b).padStart(10),Object.entries(a.cls).sort((x,y)=>y[1]-x[1]).slice(0,4).map(([c,k])=>c+':'+k).join(' '));
