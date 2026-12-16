const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;let same=0,diff=0,ex=[];
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;const x=pkg.parseExport(k+1);const t=x.tail;const tailAbs=e.offset+e.size-t.length;
 const sz=t.readInt32LE(24);const f0=t.readInt32LE(12),f1=t.readInt32LE(28);
 // field = absolute offset of payload start? payload of bulk1 starts at tailAbs+32
 if(f1===tailAbs+32&&f0===tailAbs+16)same++;else{diff++;if(ex.length<2)ex.push({f0,f1,tailAbs})}});
console.log({same,diff,ex});
