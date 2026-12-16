// node ctx.js pkg fnPath start end : ordered ref/name annotations in range
const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;
const k=p.findPath(process.argv[3]);const e=p.exports[k-1];const s=+process.argv[4],t=+process.argv[5];
const out=[];
for(let a=s;a<t&&a+4<=e.size;a++){
  const v=d.readInt32LE(e.offset+a);
  if(v&&((v>0&&v<=p.exports.length)||(v<0&&-v<=p.imports.length))){
    const kind=v>0?p.className(v):p.imports[-v-1].cls;
    if(/Property$|^Function$|^Class$|^Const$/.test(kind)){const prev=d[e.offset+a-1];out.push(a+' ['+prev.toString(16)+'] '+p.path(v)+(kind==='Function'?'()':''));}
  }
}
console.log(out.join('\n'));
