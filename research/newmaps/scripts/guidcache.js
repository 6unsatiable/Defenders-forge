const {load}=require('./pk');const fs=require('fs');const {header}=require('./hdr');
const m=load('GuidCache');const {pkg,d}=m;const e=pkg.exports[0];const b=d.subarray(e.offset,e.offset+e.size);
console.log('none idx',pkg.nameIndex.get('None'),'head',b.readInt32LE(0),'name',pkg.fname(b.readInt32LE(4),b.readInt32LE(8)),'count',b.readInt32LE(12));
const n=b.readInt32LE(12);let o=16;const ents=[];
for(let i=0;i<n;i++){ents.push([pkg.fname(b.readInt32LE(o),b.readInt32LE(o+4)),b.subarray(o+8,o+24).toString('hex')]);o+=24;}
console.log('end',o,b.length);
const files=fs.readdirSync(m.file.replace(/GuidCache.upk$/,'')).filter(f=>f.endsWith('.upk'));
const have=new Map(files.map(f=>[f.slice(0,-4),f]));
let inCache=0,zero=0,match=0,mismatch=[],notFile=[];
for(const [nm,g] of ents){if(/^0+$/.test(g))zero++;if(have.has(nm)){inCache++;const fd=fs.openSync(m.file.replace(/GuidCache.upk$/,have.get(nm)),'r');const bb=Buffer.alloc(1<<16);fs.readSync(fd,bb,0,bb.length,0);fs.closeSync(fd);const h=header(bb);if(h.guid===g)match++;else mismatch.push(nm);}else notFile.push(nm);}
console.log({entries:n,zero,inCache,match,mismatchCount:mismatch.length,mismatch:mismatch.slice(0,20),notFileCount:notFile.length});
console.log('map names in cache:',ents.map(x=>x[0]).filter(x=>/^DD_Lev_02|EmptyRoom|CrystalArea|Startup|UDKGame|Engine|BurningArena/.test(x)).join(','));
const filesNotInCache=[...have.keys()].filter(k=>!ents.some(x=>x[0]===k));console.log('files not in cache',filesNotInCache.length,filesNotInCache.slice(0,60).join(' '));
fs.writeFileSync('D:/ddmaps/guidcache.json',JSON.stringify(ents));
