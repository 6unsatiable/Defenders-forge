// filtered ref scan: node fn2.js pkg regexFnPath
const {load,header}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const re=new RegExp(process.argv[3]);const d=p.d;
const pre=new Set([0x00,0x01,0x02,0x1C,0x36,0x35,0x19,0x12]);
function outerKind(v){const o=p.obj(v);if(!o||!o.outer)return '';return p.className(o.outer)}
p.exports.forEach((e,k)=>{
  const c=e.cls?p.name(e.cls):'';const pa=p.path(k+1);
  if(c!=='Function'||!re.test(pa))return;
  const seen=new Map();
  for(let a=e.offset+8;a+4<=e.offset+e.size;a++){
    if(!pre.has(d[a-1]))continue;
    const v=d.readInt32LE(a);if(v===0||Math.abs(v)>1e6)continue;
    let ok=v>0?v<=p.exports.length:-v<=p.imports.length;if(!ok)continue;
    const r=p.path(v);const kind=v>0?p.className(v):p.imports[-v-1].cls;
    if(!/Property$|^Function$|^Class$|^Const$|^ScriptStruct$/.test(kind))continue;
    const ok2=kind==='Class'||r.startsWith(pa+'.')||(['Class','ScriptStruct'].includes(outerKind(v))&&kind!=='Function')||kind==='Function'&&outerKind(v)==='Class';
    if(!ok2)continue;
    if(/^_DataTypes|PetSizeSort|SortingFilter|NameCompare/.test(r))continue;
    if(!seen.has(r))seen.set(r,kind);
  }
  console.log('== '+pa+' ('+e.size+'b)\n  '+[...seen].map(([r,kd])=>r.replace(pa+'.','local:')+(kd==='Function'?'()':'')).join('\n  '));
});
