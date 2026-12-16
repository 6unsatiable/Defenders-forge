const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const val=p=>{const r=p.raw;try{if(p.type==='FloatProperty')return r.readFloatLE(0);if(p.type==='IntProperty')return r.readInt32LE(0);if(p.type==='BoolProperty')return !!r[0];if(p.type==='NameProperty')return pkg.fname(r.readInt32LE(0),r.readInt32LE(4));if(p.type==='ObjectProperty')return pkg.path(r.readInt32LE(0));if(p.type==='ByteProperty')return r.length>=8?pkg.fname(r.readInt32LE(0),r.readInt32LE(4)):r[0];if(p.type==='ArrayProperty'){const n=r.readInt32LE(0);if((r.length-4)===n*4&&n<12){return '['+Array.from({length:n},(_,i)=>{const q=r.readInt32LE(4+i*4);return q&&Math.abs(q)<=pkg.exports.length+pkg.imports.length?pkg.path(q):q}).join(', ')+']'}return 'arr'+n+'/'+r.length+'B'}}catch(e){}return r.length+'B'};
function dump(path,depth=0,seen=new Set()){const k=pkg.findPath(path);if(!k)return console.log('missing',path);const x=pkg.parseExport(k);console.log('==',pkg.className(k),path,'size',pkg.exports[k-1].size);if(!x)return;
 x.props.forEach(p=>{const v=val(p);if(/Mesh|Material|Skin|Anim|Socket|Texture|Sound|Template|Class/i.test(p.name)||p.type==='ObjectProperty')console.log('   ',p.name,'=',v)});
 return k}
const names=process.argv.slice(2);
for(const n of names){const k=dump(n);if(!k)continue;pkg.exports.forEach((c,j)=>{if(c.outer===k){const y=pkg.parseExport(j+1);console.log('  child',pkg.className(j+1),c.name);if(y)y.props.forEach(p=>{const v=val(p);console.log('      ',p.name,'=',v)})}})}
