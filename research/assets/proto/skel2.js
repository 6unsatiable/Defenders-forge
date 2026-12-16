'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const list=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='SkeletalMesh')list.push(k+1)});
// find a hero/enemy-like mesh: large size
list.sort((a,b)=>pkg.exports[b-1].size-pkg.exports[a-1].size);
const names=list.slice(0,40).map(k=>pkg.path(k)+' '+pkg.exports[k-1].size);console.log(names.join('\n'));
const k=list.find(k=>/Goblin|Orc|Squire|Monk|Huntress|Apprentice/i.test(pkg.path(k)))||list[3];
console.log('PICK',pkg.path(k));
const x=pkg.parseExport(k);const b=x.tail;let o=0;const i32=()=>{const v=b.readInt32LE(o);o+=4;return v};const f32=()=>{const v=b.readFloatLE(o);o+=4;return v};
o=28;const nm=i32();o+=4*nm;o+=24;const nb=i32();console.log('props',x.props.map(p=>p.name),'nbones',nb,'at',o);
const raw=b.subarray(o,o+56*3);console.log(raw.toString('hex').match(/.{1,16}/g).join(' '));
