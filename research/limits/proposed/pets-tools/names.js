// node names.js pkg Name1,Name2 : functions whose bytecode contains an EX_VirtualFunction/Final-by-name token for names
const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;
for(const nm of process.argv[3].split(',')){
  const idx=p.nameIndex.get(nm);if(idx===undefined){console.log('noname',nm);continue}
  const b=Buffer.alloc(8);b.writeInt32LE(idx,0);b.writeInt32LE(0,4);
  const res=[];
  p.exports.forEach((e,k)=>{if(!e.cls||p.name(e.cls)!=='Function')return;const s=d.subarray(e.offset,e.offset+e.size);let i=s.indexOf(b);const h=[];while(i>0){if(s[i-1]===0x1b||s[i-1]===0x1d||s[i-1]===0x1c)h.push(i);i=s.indexOf(b,i+1)}if(h.length)res.push(p.path(k+1)+' x'+h.length)});
  console.log('## '+nm+' ('+res.length+')\n  '+res.join('\n  '));
}
