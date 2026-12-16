// node fn.js pkg.upk <ClassOrFnPath regex> : hierarchy + object refs found in function bytes
const path=require('path');
const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const re=new RegExp(process.argv[3]);
const d=p.d;
function superOf(k){ // read raw export entry super: re-parse table
  return null;}
// raw super parse
const {header}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const h=header(d);let o=h.exportOffset;const sup=[];
for(let k=0;k<h.exportCount;k++){const i=()=>{const v=d.readInt32LE(o);o+=4;return v};i();const s=i();i();i();i();i();o+=8;i();i();i();const nc=i();o+=4*nc+16+4;sup.push(s);}
global.sup=sup;
const cls=process.argv[4]==='--chain';
if(cls){let k=p.findPath(process.argv[3]);const out=[];while(k>0){out.push(p.path(k));k=sup[k-1];} if(k<0)out.push("[import] "+p.path(k));console.log(out.join(' < '));process.exit()}
p.exports.forEach((e,k)=>{
  const c=e.cls?p.name(e.cls):'(classdef)';const pa=p.path(k+1);
  if(c!=='Function'||!re.test(pa))return;
  const seen=new Map();
  for(let a=e.offset;a+4<=e.offset+e.size;a++){
    const v=d.readInt32LE(a);if(v===0||Math.abs(v)>1e6)continue;
    const r=v>0?(v<=p.exports.length?p.path(v):null):(-v<=p.imports.length?p.path(v):null);
    if(!r)continue;
    const kind=v>0?p.className(v):p.imports[-v-1].cls;
    if(!/^(Function|Class|ObjectProperty|FloatProperty|IntProperty|BoolProperty|StructProperty|ArrayProperty|ByteProperty|NameProperty|ScriptStruct|Const|Enum|DelegateProperty)$/.test(kind))continue;
    if(!seen.has(r))seen.set(r,kind+'@'+(a-e.offset));
  }
  console.log('== '+pa+' size '+e.size);console.log('  '+[...seen].map(([r,k])=>r+'('+k.split('@')[0].replace('Property','P')+')').join('\n  '));
});
