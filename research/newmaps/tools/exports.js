// node exports.js map.upk [regexOnPath] [--cls ClassName] : list exports with path, class, offset, size
const {load}=require('./lib');
const a=process.argv.slice(2);const f=a[0];let re=null,cls=null;
for(let i=1;i<a.length;i++){if(a[i]==='--cls')cls=a[++i];else re=new RegExp(a[i])}
const p=load(f);
p.exports.forEach((e,k)=>{
  const c=e.cls?p.name(e.cls):'(classdef)';
  if(cls&&c!==cls)return;
  const path=p.path(k+1);
  if(re&&!re.test(path))return;
  console.log(String(k+1).padStart(6),c.padEnd(34),String(e.offset).padStart(9),String(e.size).padStart(8),path);
});
