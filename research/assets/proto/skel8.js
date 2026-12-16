const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const k=pkg.findPath(process.argv[2]||'DunDefOgre.Mesh.Ogre');const x=pkg.parseExport(k);const b=x.tail;
let o0=28;const nm=b.readInt32LE(o0);o0+=4+4*nm+24;const nb=b.readInt32LE(o0);o0+=4+nb*52+8;
const i32=o=>b.readInt32LE(o);
let found=null;
for(let o=o0;o+44<b.length;o++){const full=i32(o),packed=i32(o+4);if(full>>>0>1||packed>>>0>1)continue;const stride=i32(o+32),n=i32(o+36);const uv=full?8:4;if(stride<28+uv||stride>28+4*uv||(stride-28)%uv)continue;if(n<3||n>200000||o+40+n*stride>b.length)continue;if(![0,1,2].every(q=>Number.isFinite(b.readFloatLE(o+8+q*4))))continue;found={o,full,packed,stride,n};break;}
console.log(found,'tail',b.length,'vb end',found.o+40+found.n*found.stride);
// dwords before VB
const pre=Array.from({length:30},(_,q)=>i32(found.o-120+q*4));console.log('before VB',pre.join(' '));
const post=found.o+40+found.n*found.stride;console.log('after VB',Array.from({length:24},(_,q)=>i32(post+q*4)).join(' '));
console.log('VB hdr',Array.from({length:10},(_,q)=>b.readFloatLE(found.o+q*4)).join(' '));
