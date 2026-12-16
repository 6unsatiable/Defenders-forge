'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const val=p=>{const r=p.raw;try{if(p.type==='FloatProperty')return r.readFloatLE(0);if(p.type==='IntProperty')return r.readInt32LE(0);if(p.type==='BoolProperty')return !!r[0];if(p.type==='NameProperty')return pkg.fname(r.readInt32LE(0),r.readInt32LE(4));if(p.type==='ObjectProperty')return pkg.path(r.readInt32LE(0));if(p.type==='ByteProperty')return r.length>=8?pkg.fname(r.readInt32LE(0),r.readInt32LE(4)):r[0]}catch(e){}return r.toString('hex').slice(0,100)};
const list=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='SkeletalMesh')list.push(k+1)});
list.sort((a,b)=>pkg.exports[a-1].size-pkg.exports[b-1].size);
console.log('skeletal count',list.length,'smallest',pkg.exports[list[0]-1].size,'median',pkg.exports[list[list.length>>1]-1].size);
// top-level package histogram
const tp={};list.forEach(k=>{let r=k;while(pkg.obj(r).outer)r=pkg.obj(r).outer;const n=pkg.name(r);tp[n]=(tp[n]||0)+1});console.log(JSON.stringify(tp).slice(0,900));
const k=+process.argv[2]||list[Math.floor(list.length*0.3)];
const e=pkg.exports[k-1];console.log('MESH',pkg.path(k),'size',e.size);
const x=pkg.parseExport(k);x.props.forEach(p=>console.log('  prop',p.name,p.type,val(p)));
const b=x.tail;let o=0;const i32=()=>{const v=b.readInt32LE(o);o+=4;return v};const f32=()=>{const v=b.readFloatLE(o);o+=4;return v};
console.log('bounds',[0,1,2,3,4,5,6].map(f32).map(v=>+v.toFixed(2)));
const nm=i32();console.log('materials',nm,[...Array(nm)].map(()=>pkg.path(i32())));
console.log('origin',[f32(),f32(),f32()],'rot',[i32(),i32(),i32()]);
const nb=i32();console.log('bones',nb);
const bones=[];for(let j=0;j<nb;j++){const nme=pkg.fname(i32(),i32());const fl=i32();const par=i32();const q=[f32(),f32(),f32(),f32()];const t=[f32(),f32(),f32()];const s=[f32(),f32(),f32()];bones.push({nme,fl,par,q,t,s});}
bones.slice(0,6).forEach((x,j)=>console.log(j,x.nme,'flags',x.fl,'parent',x.par,'q',x.q.map(v=>+v.toFixed(3)),'t',x.t.map(v=>+v.toFixed(2)),'s',x.s.map(v=>+v.toFixed(2))));
console.log('bone names',bones.map(b=>b.nme).join(','));
console.log('after bones at',o,'of',b.length,'skeletalDepth',b.readInt32LE(o),'next ints',[1,2,3,4,5,6].map(j=>b.readInt32LE(o+4*j)));
module.exports={list};
