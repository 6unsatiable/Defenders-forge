// node pkgindex.js <CookedPCConsole> <out.json> : which file defines which top-level package/objects (class Package, outer 0), plus per-file dependency imports
const fs=require('fs'),path=require('path');const {load}=require('./lib');
const dir=process.argv[2],out=process.argv[3];const idx={};
for(const f of fs.readdirSync(dir).filter(f=>/\.upk$/i.test(f))){
  try{const p=load(path.join(dir,f));
    const tops=[];p.exports.forEach((e,k)=>{if(e.outer===0&&e.cls&&p.name(e.cls)==='Package')tops.push(e.name)});
    const imp=new Set();p.imports.forEach(i=>{if(!i.outer&&i.cls==='Package')imp.add(i.name)});
    const hasWorld=p.exports.some(e=>e.cls&&p.name(e.cls)==='World');
    idx[f]={world:hasWorld,size:p.rawSize,exports:p.exports.length,tops,imports:[...imp]};
  }catch(e){idx[f]={err:e.message}}
}
fs.writeFileSync(out,JSON.stringify(idx,null,1));console.log('done',Object.keys(idx).length);
