// node refs.js pkg fullPathOfObject : functions whose bytecode contains a ref to it
const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const d=p.d;
for(const target of process.argv.slice(3)){
const t=p.findPath(target);if(!t){console.log('no',target);continue}
const b=Buffer.alloc(4);b.writeInt32LE(t);console.log('## '+target+' ref '+t);
p.exports.forEach((e,k)=>{const c=e.cls?p.name(e.cls):'';if(c!=='Function')return;
 const s=d.subarray(e.offset,e.offset+e.size);let i=s.indexOf(b);const hits=[];while(i>=0){if(i>=8)hits.push(i);i=s.indexOf(b,i+1)}
 if(hits.length)console.log('  '+p.path(k+1)+' @'+hits.join(','));});}
