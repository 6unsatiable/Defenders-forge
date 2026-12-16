const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
let ok=0,bad=0,tot=0,badEx=[],durOk=0,durBad=0;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;const x=pkg.parseExport(k+1);const t=x.tail;
 const P={};x.props.forEach(p=>{P[p.name]=p.raw});
 const sz=t.readInt32LE(8),rawSz=t.readInt32LE(8); // raw bulk size 0 -> pc bulk at 16
 const o=16;const bulkSz=t.readInt32LE(o+8),cnt=t.readInt32LE(o+4);const data=t.subarray(o+16,o+16+bulkSz);
 // last page granule: scan for OggS from end
 let last=data.lastIndexOf('OggS');const gran=Number(data.readBigInt64LE(last+6));
 const ch=P.NumChannels.readInt32LE(0),rate=P.SampleRate.readInt32LE(0),rawPcm=P.RawPCMDataSize.readInt32LE(0),dur=P.Duration.readFloatLE(0);
 tot++;if(gran*ch*2===rawPcm)ok++;else{bad++;if(badEx.length<3)badEx.push([pkg.path(k+1),gran,ch,rawPcm])}
 if(Math.abs(gran/rate-dur)<0.002)durOk++;else durBad++;
 // flags/ counts: bulk header coherent?
 if(cnt!==bulkSz)console.log('cnt mismatch');
});
console.log({tot,rawPcmFormulaOk:ok,bad,badEx,durOk,durBad});
