'use strict';
// Generic tagged-property pretty printer for UE3 v679 exports (uses server/upk.js readProps).
const {readString}=require(require('path').resolve(__dirname,'../../../server/upk.js'));
function fmtStruct(p,prop){
  const b=prop.raw,n=prop.sub;
  const F=(o)=>+b.readFloatLE(o).toPrecision(7);
  if(n==='Vector'&&b.length===12)return `Vector(${F(0)}, ${F(4)}, ${F(8)})`;
  if(n==='Rotator'&&b.length===12)return `Rotator(${b.readInt32LE(0)}, ${b.readInt32LE(4)}, ${b.readInt32LE(8)})`;
  if(n==='Color'&&b.length===4)return `Color(B${b[0]} G${b[1]} R${b[2]} A${b[3]})`;
  if(n==='LinearColor'&&b.length===16)return `LinearColor(${F(0)}, ${F(4)}, ${F(8)}, ${F(12)})`;
  if(n==='Guid'&&b.length===16)return 'Guid('+b.toString('hex')+')';
  if(n==='Vector2D'&&b.length===8)return `Vector2D(${F(0)}, ${F(4)})`;
  if(n==='Box'&&b.length===25)return `Box(${F(0)},${F(4)},${F(8)} .. ${F(12)},${F(16)},${F(20)} valid=${b[24]})`;
  const r=p.readProps(b,0);
  if(r&&r.end===b.length)return '{'+r.props.map(x=>x.name+'='+fmtProp(p,x)).join(', ')+'}';
  return `<${n} raw ${b.length}B ${b.subarray(0,Math.min(32,b.length)).toString('hex')}>`;
}
function fmtProp(p,prop){
  const b=prop.raw;
  switch(prop.type){
    case 'IntProperty':return String(b.readInt32LE(0));
    case 'FloatProperty':return String(+b.readFloatLE(0).toPrecision(7));
    case 'BoolProperty':return b[0]?'true':'false';
    case 'ByteProperty':return b.length===8?p.fname(b.readInt32LE(0),b.readInt32LE(4)):String(b[0]);
    case 'NameProperty':return p.fname(b.readInt32LE(0),b.readInt32LE(4));
    case 'ObjectProperty':case 'ComponentProperty':case 'ClassProperty':{const r=b.readInt32LE(0);return r?`#${r}(${safePath(p,r)})`:'null'}
    case 'StrProperty':return JSON.stringify(readString(b,0)[0]);
    case 'StructProperty':return fmtStruct(p,prop);
    case 'ArrayProperty':{const n=b.readInt32LE(0);return `Array[${n}] ${b.length-4}B ${b.subarray(4,4+Math.min(40,b.length-4)).toString('hex')}`}
    default:return `<${prop.type} ${b.length}B>`;
  }
}
function safePath(p,r){try{return p.path(r)}catch{return '?'}}
function dump(p,ref,indent=''){
  const x=require('./lib').parseAny(p,ref);
  if(!x){return indent+'(no clean prop list)\n'}
  let s='';
  for(const pr of x.props)s+=`${indent}${pr.name}${pr.index?'['+pr.index+']':''} (${pr.type}${pr.sub?':'+pr.sub:''}) = ${fmtProp(p,pr)}\n`;
  s+=`${indent}-- head ${x.head.length}B  tail ${x.tail.length}B\n`;
  return s;
}
module.exports={fmtProp,dump,safePath};
