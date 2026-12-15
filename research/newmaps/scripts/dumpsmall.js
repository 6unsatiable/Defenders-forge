const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X,I}=m;
console.log(JSON.stringify(Object.assign({},m.hdr,{chunks:undefined}),null,0));
console.log('rawSize',m.rawSize,'decomp',m.d.length);
console.log('NAMES',pkg.names.join(' | '));
I.forEach((x,k)=>console.log('IMP',-(k+1),x.pkgName,x.cls,x.outer,x.name,'=>',pkg.path(-(k+1))));
pkg.exports.forEach((e,k)=>{const x=X[k];console.log('EXP',k+1,pkg.className(k+1),'|',pkg.path(k+1),'size',e.size,'off',e.offset,'objFlags',x.objFlags.toString(16),'eflags',x.eflags,'pflags',x.pflags.toString(16),'sup',x.sup,'arch',x.arch,'guid',x.guid);});
