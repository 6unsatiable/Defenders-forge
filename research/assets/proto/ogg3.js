const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;let ok=0,bad=0,fl={};
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;const x=pkg.parseExport(k+1);const t=x.tail;const sz=t.readInt32LE(24);
 const exp=16+16+sz+16+16;const a=t.subarray(16+16+sz);const allz=[0,1,2,3].every(i=>a.readInt32LE(i*4)===(i===3?a.readInt32LE(12):0));
 // trailing bulks: flags,count,size zero; offset nonzero
 const z=a.readInt32LE(0)===0&&a.readInt32LE(4)===0&&a.readInt32LE(8)===0&&a.readInt32LE(16)===0&&a.readInt32LE(20)===0&&a.readInt32LE(24)===0;
 fl[t.readUInt32LE(16)]=(fl[t.readUInt32LE(16)]||0)+1;
 if(t.length===exp&&z&&x.head.length===4)ok++;else bad++;});
console.log({ok,bad,pcBulkFlags:fl});
