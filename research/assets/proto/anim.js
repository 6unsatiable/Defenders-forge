const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const val=p=>{const r=p.raw;try{if(p.type==='FloatProperty')return r.readFloatLE(0);if(p.type==='IntProperty')return r.readInt32LE(0);if(p.type==='BoolProperty')return !!r[0];if(p.type==='NameProperty')return pkg.fname(r.readInt32LE(0),r.readInt32LE(4));if(p.type==='ObjectProperty')return pkg.path(r.readInt32LE(0));if(p.type==='ByteProperty')return r.length>=8?pkg.fname(r.readInt32LE(0),r.readInt32LE(4)):r[0]}catch(e){}return r.length+'B '+r.toString('hex').slice(0,64)};
const seqs=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='AnimSequence')seqs.push(k+1)});
const stat={};const arr={};
for(const k of seqs){const x=pkg.parseExport(k);if(!x){stat.fail=(stat.fail||0)+1;continue;}for(const p of x.props){if(['TranslationCompressionFormat','RotationCompressionFormat','KeyEncodingFormat','CompressionScheme'].includes(p.name)){const key=p.name+'='+val(p);stat[key]=(stat[key]||0)+1}}stat.hasRaw=(stat.hasRaw||0)+(x.props.some(p=>p.name==='RawAnimationData')?1:0)}
console.log('AnimSequence',seqs.length,JSON.stringify(stat));
seqs.sort((a,b)=>pkg.exports[a-1].size-pkg.exports[b-1].size);
const k=seqs[Math.floor(seqs.length/3)];const e=pkg.exports[k-1];console.log('SEQ',pkg.path(k),'size',e.size);
const x=pkg.parseExport(k);x.props.forEach(p=>console.log('  ',p.name,p.type,val(p)));console.log('tail',x.tail.length,x.tail.subarray(0,128).toString('hex').match(/.{1,8}/g).join(' '));
const sets=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='AnimSet')sets.push(k+1)});
sets.sort((a,b)=>pkg.exports[a-1].size-pkg.exports[b-1].size);
const s=sets[Math.floor(sets.length/3)];const sx=pkg.parseExport(s);console.log('SET',pkg.path(s),pkg.exports[s-1].size);sx.props.forEach(p=>console.log('  ',p.name,p.type,val(p)));console.log('tail',sx.tail.length);
