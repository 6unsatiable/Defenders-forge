const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;
p.exports.forEach((e,k)=>{if(!e.cls||p.name(e.cls)!=='Function')return;const pa=p.path(k+1);if(!/\.TakeDamage$/.test(pa))return;
 const s=d.subarray(e.offset,e.offset+e.size);const refs=new Set();
 for(let a=8;a+4<=s.length;a++){if(s[a-1]!==0x1c&&s[a-1]!==0x1b)continue;const v=s.readInt32LE(a);if(!v)continue;const ok=v>0?v<=p.exports.length:-v<=p.imports.length;if(!ok)continue;const r=p.path(v);if(/\.TakeDamage$/.test(r)&&r!==pa)refs.add(r)}
 console.log(pa+' -> '+[...refs].join(', '));});
