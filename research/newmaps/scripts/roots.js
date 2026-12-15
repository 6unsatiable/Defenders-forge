const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,I}=m;
const roots={};I.forEach((x,k)=>{if(x.outer===0&&x.cls==='Package')roots[x.name]=0;});
I.forEach((x,k)=>{let r=-(k+1);while(pkg.obj(r).outer)r=pkg.obj(r).outer;const rn=pkg.obj(r).name;roots[rn]=(roots[rn]||0)+1;});
console.log(JSON.stringify(roots));
const sm=[];I.forEach((x,k)=>{if(x.cls==='StaticMesh')sm.push(pkg.path(-(k+1)))});console.log('imported StaticMesh',sm.length,sm.slice(0,15));
