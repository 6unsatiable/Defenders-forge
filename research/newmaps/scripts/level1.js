const {load,parseAny}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;
const k=pkg.exports.findIndex((e,i)=>pkg.className(i+1)==='Level');const x=parseAny(m,k+1);const t=x.tail;
console.log('level #'+(k+1),pkg.path(k+1),'size',pkg.exports[k].size,'headlen',x.start,'props',x.props.map(p=>p.name).join(','),'tail',t.length);
const w=[];for(let o=0;o+4<=Math.min(t.length,Number(process.argv[3]||600));o+=4){const v=t.readInt32LE(o);let s=v+'';if(v>0&&v<=pkg.exports.length)s+='['+pkg.className(v)+':'+pkg.path(v).split('.').pop()+']';else if(v<0&&-v<=m.I.length)s+='[imp '+pkg.path(v)+']';w.push(o+':'+s);}console.log(w.join('\n'));
