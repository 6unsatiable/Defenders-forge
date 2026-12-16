'use strict';
const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg,X,d}=m;
const val=p=>{try{const r=p.raw;if(p.type==='FloatProperty')return r.readFloatLE(0);if(p.type==='IntProperty')return r.readInt32LE(0);if(p.type==='BoolProperty')return !!p.raw[0];if(p.type==='ByteProperty'||p.type==='NameProperty'||p.type==='ObjectProperty'){return r.length>=8&&p.type!=='ObjectProperty'?pkg.fname(r.readInt32LE(0),r.readInt32LE(4)):pkg.path(r.readInt32LE(0))}return r.toString('hex').slice(0,40)}catch(e){return '?'}};
let list=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='SoundNodeWave')list.push({k:k+1,e})});
list.sort((a,b)=>a.e.size-b.e.size);
const stats={};
for(const {k,e} of list){const x=pkg.parseExport(k);if(!x)continue;for(const p of x.props){if(['CompressionName','SampleRate','NumChannels','Duration','bUseTTS'].includes(p.name))(stats[p.name]=stats[p.name]||{})[val(p)]=(stats[p.name][val(p)]||0)+1;}}
console.log('SoundNodeWave count',list.length,'sizes min',list[0].e.size,'median',list[list.length>>1].e.size,'max',list[list.length-1].e.size);
console.log(JSON.stringify(stats).slice(0,1500));
for(const pick of [list[Math.floor(list.length*0.3)],list[list.length-1]]){
const {k,e}=pick;const x=pkg.parseExport(k);
console.log('---',pkg.path(k),'size',e.size,'headlen',x.head.length,'taillen',x.tail.length);
x.props.forEach(p=>console.log('  ',p.name,p.type,val(p)));
const t=x.tail;console.log('tail head hex',t.subarray(0,96).toString('hex'));
// walk bulk data: flags i32, elementCount i32, sizeOnDisk i32, offset i32
let o=0;for(let n=0;n<6&&o+16<=t.length;n++){const fl=t.readUInt32LE(o),ec=t.readInt32LE(o+4),sz=t.readInt32LE(o+8),off=t.readInt32LE(o+12);console.log('  bulk@',o,'flags',fl.toString(16),'elems',ec,'ondisk',sz,'off',off,'inline?',off===e.offset+x.head.length+(x.tail===t?0:0));if(fl&0x20||sz<0||sz>t.length)break;o+=16+((fl&1)?0:sz);if(fl&0x1) {} }
}
