// node hex.js map.upk <exportIndex> [offsetInExport] [len] : hexdump of export bytes
const {load}=require('./lib');
const [,,f,idx,off='0',len='256']=process.argv;
const p=load(f);const e=p.exports[idx-1];
const b=p.d.subarray(e.offset+ +off,e.offset+ +off+ +len);
console.log(p.path(+idx),p.name(e.cls),'size',e.size);
for(let i=0;i<b.length;i+=16){
  const r=b.subarray(i,i+16);
  console.log((+off+i).toString().padStart(7),[...r].map(x=>x.toString(16).padStart(2,'0')).join(' ').padEnd(48),[...r].map(x=>x>=32&&x<127?String.fromCharCode(x):'.').join(''));
}
