// pretty property dump of exports: node props.js pkg "<substring of path or class:Name>" [max]
const {load}=require('./pk');
function fmt(pkg,p,I){const r=p.raw;try{
 switch(p.type){case 'IntProperty':return r.readInt32LE(0);case 'FloatProperty':return +r.readFloatLE(0).toFixed(4);case 'BoolProperty':return !!r[0];
 case 'ObjectProperty':{const v=r.readInt32LE(0);return v?('->'+pkg.className(v)+':'+pkg.path(v)):'null';}
 case 'NameProperty':return pkg.fname(r.readInt32LE(0),r.readInt32LE(4));
 case 'ByteProperty':return r.length===8?(p.sub+'.'+pkg.fname(r.readInt32LE(0),r.readInt32LE(4))):r[0];
 case 'StrProperty':{const n=r.readInt32LE(0);return JSON.stringify(n<=0?r.toString('utf16le',4,4+(-n-1)*2):r.toString('latin1',4,4+n-1));}
 case 'StructProperty':{if(p.sub==='Vector'||p.sub==='Rotator'&&0)return [0,4,8].map(o=>+r.readFloatLE(o).toFixed(2));if(p.sub==='Rotator')return [0,4,8].map(o=>r.readInt32LE(o)).join(',')+'(urot)';if(p.sub==='Color')return 'BGRA'+[...r];if(p.sub==='Guid')return r.toString('hex');return p.sub+'['+r.length+']'+r.subarray(0,Math.min(48,r.length)).toString('hex');}
 case 'ArrayProperty':return 'array['+r.length+'] n='+r.readInt32LE(0)+' '+r.subarray(4,Math.min(r.length,52)).toString('hex');
 default:return p.type+'['+r.length+']';}}catch(e){return '?'+e.message}}
module.exports={fmt};
if(require.main===module){
const m=load(process.argv[2]);const {pkg,I}=m;const q=process.argv[3];const max=Number(process.argv[4]||3);let n=0;
pkg.exports.forEach((e,k)=>{const cn=pkg.className(k+1);const p=pkg.path(k+1);const key=cn+':'+p;if(!(q.startsWith('^')?key.startsWith(q.slice(1)):key.includes(q)))return;if(n++>=max)return;
 const x=pkg.parseExport(k+1);console.log('== #'+(k+1),cn,p,'size',e.size,'arch',e.arch?pkg.path(e.arch):'-');
 if(!x){console.log(' (unparsed) hex',m.d.subarray(e.offset,e.offset+Math.min(e.size,64)).toString('hex'));return;}
 console.log(' head',x.head.toString('hex'),'tail',x.tail.length,'tailhex',x.tail.subarray(0,48).toString('hex'));
 for(const pr of x.props)console.log('  ',pr.name+(pr.index?'['+pr.index+']':''),pr.type,fmt(pkg,pr,I));});
}
