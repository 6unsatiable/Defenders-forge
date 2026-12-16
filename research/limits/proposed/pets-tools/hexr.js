const {load}=require(require('path').resolve(__dirname,'../../../newmaps/tools/lib'));
const p=load(process.argv[2]);const k=p.findPath(process.argv[3]);const e=p.exports[k-1];
const s=+process.argv[4],t=+process.argv[5];const d=p.d;
let line='';for(let a=s;a<t;a++){line+=d[e.offset+a].toString(16).padStart(2,'0')+' ';if((a-s)%16==15){console.log(String(a-15).padStart(5)+': '+line);line=''}}
if(line)console.log(line);
