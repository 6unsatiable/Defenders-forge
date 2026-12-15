const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,d,hdr}=m;
let pos=0,neg=0,zero=0,seen=new Set(),dup=0,max=0;const byCls={};
pkg.exports.forEach((e,k)=>{if(e.size<4)return;const v=d.readInt32LE(e.offset);const c=pkg.className(k+1);
 // class-state-frame objects (actors) start with Node ref; skip those with obj flag HasStack (0x...)? just count raw
 if(v>0&&v<hdr.gens?.[0]?.[2]){} });
const nets=m.X.map((x,k)=>({k,x})); // eflags nets
const ng=m.rawHdr.gens[0];console.log('gen',ng,'exports',pkg.exports.length);
// Candidate: head int is NetIndex when object has no stack
let stats={neg1:0,posInRange:0,other:0};const vals=[];
pkg.exports.forEach((e,k)=>{if(e.size<4)return;const v=d.readInt32LE(e.offset);if(v===-1)stats.neg1++;else if(v>=0&&v<ng[2]){stats.posInRange++;vals.push(v);}else stats.other++;});
const s=new Set(vals);console.log(stats,'unique',s.size,'of',vals.length,'max',Math.max(...vals));
// nets array in export table
const withNets=m.X.filter(x=>x.nets.length).length;console.log('exports with net array',withNets);
