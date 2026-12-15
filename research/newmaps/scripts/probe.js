const {load}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;
const ref=Number(process.argv[3]);const e=pkg.exports[ref-1];const buf=m.d.subarray(e.offset,e.offset+e.size);
for(let s=0;s<Math.min(80,buf.length);s++){const r=pkg.readProps(buf,s);if(r&&r.props.length){console.log('start',s,'props',r.props.length,'end',r.end,'of',buf.length,r.props.map(p=>p.name).join(','));break;}}
console.log(buf.subarray(0,80).toString('hex'));
