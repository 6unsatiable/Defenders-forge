const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;const nm=process.argv[3];const fre=new RegExp(process.argv[4]);const W=+(process.argv[5]||200);
const idx=p.nameIndex.get(nm);const b=Buffer.alloc(8);b.writeInt32LE(idx,0);
p.exports.forEach((e,k)=>{if(!e.cls||p.name(e.cls)!=='Function')return;const pa=p.path(k+1);if(!fre.test(pa))return;
 const s=d.subarray(e.offset,e.offset+e.size);let i=s.indexOf(b);
 while(i>0){if(s[i-1]===0x1b||s[i-1]===0x1c){
   const out=[];for(let a=Math.max(8,i-W);a<i+8+W&&a+4<=s.length;a++){const v=s.readInt32LE(a);if(!v)continue;
     const ok=v>0?v<=p.exports.length:-v<=p.imports.length;if(!ok)continue;const kind=v>0?p.className(v):p.imports[-v-1].cls;
     if(!/Property$|^Function$|^Class$/.test(kind))continue;const r=p.path(v);if(/_DataTypes|UIScene|SceneClient|PausedState/.test(r))continue;
     if(![0,1,0x19,0x1c,0x36].includes(s[a-1]))continue;out.push((a-i)+':'+r.replace(pa+'.','@'));}
   console.log('## '+pa+' TakeDamage@'+i+'\n   '+out.join('\n   '));
 } i=s.indexOf(b,i+1)}
});
