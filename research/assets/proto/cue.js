'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const val=p=>{const r=p.raw;try{if(p.type==='FloatProperty')return r.readFloatLE(0);if(p.type==='IntProperty')return r.readInt32LE(0);if(p.type==='BoolProperty')return !!r[0];if(p.type==='NameProperty')return pkg.fname(r.readInt32LE(0),r.readInt32LE(4));if(p.type==='ObjectProperty')return pkg.path(r.readInt32LE(0));}catch(e){}return r.toString('hex').slice(0,80)};
const cues=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='SoundCue')cues.push(k+1)});
cues.sort((a,b)=>pkg.exports[a-1].size-pkg.exports[b-1].size);
for(const k of [cues[10]]){
 const e=pkg.exports[k-1];console.log('CUE',pkg.path(k),'size',e.size);
 const x=pkg.parseExport(k);x.props.forEach(p=>console.log('  ',p.name,p.type,val(p)));
 console.log('  head',x.head.toString('hex'),'tail',x.tail.toString('hex'));
 // children of the cue (outer==k)
 pkg.exports.forEach((c,j)=>{if(c.outer===k){const y=pkg.parseExport(j+1);console.log('  child',pkg.className(j+1),c.name,'size',c.size);if(y){y.props.forEach(p=>console.log('      ',p.name,p.type,val(p),p.type==='ArrayProperty'?p.raw.toString('hex'):''));console.log('      tail',y.tail.toString('hex').slice(0,160));}}});
}
// who references sounds: sample SoundCue FirstNode class histogram
const h={};cues.forEach(k=>{const x=pkg.parseExport(k);const f=x&&x.props.find(p=>p.name==='FirstNode');if(f){const r=f.raw.readInt32LE(0);h[pkg.className(r)]=(h[pkg.className(r)]||0)+1}});console.log('FirstNode classes',h);
