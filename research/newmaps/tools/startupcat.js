// node startupcat.js Startup_INT.upk out.json : per top-level package, count of StaticMesh/Material/Texture/etc. (what a new map may import)
const {load}=require('./lib');const fs=require('fs');
const p=load(process.argv[2]);
const top=ref=>{let r=ref;while(p.exports[r-1].outer)r=p.exports[r-1].outer;return p.exports[r-1].name};
const cat={};
p.exports.forEach((e,k)=>{const c=e.cls?p.name(e.cls):'(classdef)';const t=top(k+1);const o=cat[t]=cat[t]||{};o[c]=(o[c]||0)+1});
const out={file:process.argv[2],exports:p.exports.length,packages:cat};
fs.writeFileSync(process.argv[3],JSON.stringify(out));console.log('ok',Object.keys(cat).length);
