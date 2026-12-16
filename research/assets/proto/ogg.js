'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const pcs=[];let nonogg=0,tot=0,hdrs={},sr={},ch={},pcmkind={};
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;const x=pkg.parseExport(k+1);const t=x.tail;
 // layout: bulk raw(16 + raw payload?) then PC bulk
 let o=0;const rawFl=t.readUInt32LE(0),rawN=t.readInt32LE(4),rawSz=t.readInt32LE(8);o=16+(rawFl&0x20||rawFl&1?0:rawSz);
 const fl=t.readUInt32LE(o),n=t.readInt32LE(o+4),sz=t.readInt32LE(o+8);tot++;
 const key='raw:'+rawFl.toString(16)+'/'+(rawN>0)+' pc:'+fl.toString(16);pcmkind[key]=(pcmkind[key]||0)+1;
 const data=t.subarray(o+16,o+16+sz);
 if(data.toString('latin1',0,4)!=='OggS'){nonogg++;return;}
 // vorbis id packet in first page: page hdr 27 + nseg
 const ns=data[26];const p=27+ns;const id=data.subarray(p,p+30);
 const c=id[11],rate=id.readUInt32LE(12),nom=id.readInt32LE(20);ch[c]=(ch[c]||0)+1;sr[rate]=(sr[rate]||0)+1;
 const ser=data.readUInt32LE(14);hdrs[ser]=(hdrs[ser]||0)+1;
 if(tot===1){require('fs').writeFileSync('sample.ogg',data);console.log('sample',pkg.path(k+1),sz,'nominal bitrate',nom,'serial',ser)}
});
console.log({tot,nonogg,pcmkind,sr,ch,serials:Object.keys(hdrs).length});
