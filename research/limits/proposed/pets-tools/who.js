const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;const fre=new RegExp(process.argv[3]);const W=+(process.argv[4]||110);
const nm='TakeDamage',TR='TakeRadiusDamage';
for(const n of [nm,TR]){const idx=p.nameIndex.get(n);if(idx===undefined)continue;const b=Buffer.alloc(8);b.writeInt32LE(idx,0);
p.exports.forEach((e,k)=>{if(!e.cls||p.name(e.cls)!=='Function')return;const pa=p.path(k+1);if(!fre.test(pa))return;
 const s=d.subarray(e.offset,e.offset+e.size);let i=s.indexOf(b);const seen=new Set();
 while(i>0){if(s[i-1]===0x1b||s[i-1]===0x1c){
   for(let a=Math.max(8,i-W);a<i+8+W&&a+4<=s.length;a++){const v=s.readInt32LE(a);if(!v)continue;
     const ok=v>0?v<=p.exports.length:-v<=p.imports.length;if(!ok)continue;const kind=v>0?p.className(v):p.imports[-v-1].cls;
     if(!/Property$|^Function$/.test(kind))continue;const r=p.path(v);
     if(/Instigator|Owner|Controller|Creator|Causer|\.Self|Base\b|Cast|GetTrue/.test(r)&&![0,1,0x19,0x1c,0x36].every(x=>false))seen.add(r.replace(pa+'.','@'));}
 } i=s.indexOf(b,i+1)}
 console.log(pa+' ['+n+']: '+[...seen].join(', '));
});}
