const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X}=m;
console.log(JSON.stringify({flags:m.hdr.flags,guid:m.hdr.guid}));
pkg.exports.forEach((e,k)=>{if(e.outer)return;const x=X[k];console.log(pkg.className(k+1),e.name,'ef',x.eflags,'pflags',x.pflags.toString(16),'guid',x.guid,'objflags',x.objFlags.toString(16),'size',e.size);});
