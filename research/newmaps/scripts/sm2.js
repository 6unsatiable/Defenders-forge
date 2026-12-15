const {load}=require('./pk');const m=load(process.argv[2]);const {pkg,X,d}=m;
const want=process.argv[3]||'';
let n=0;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMesh')return;const p=pkg.path(k+1);if(want&&!p.includes(want))return;if(n++>=Number(process.argv[4]||4))return;
 const x=pkg.parseExport(k+1);const t=x.tail;const f=o=>t.readFloatLE(o).toFixed(1);
 console.log(p,'flags',X[k].objFlags.toString(16),'ef',X[k].eflags,'size',e.size,'props',x.props.map(p=>p.name).join(','),'bounds',[0,4,8,12,16,20,24].map(f).join(' '),'bodysetup',t.readInt32LE(28)>0?pkg.path(t.readInt32LE(28)):t.readInt32LE(28));
 // find material elements
 const mats=[];for(let o=28;o+36<=t.length;o+=4){const r=t.readInt32LE(o);if(!r||r>pkg.exports.length||-r>m.I.length)continue;const cn=pkg.className(r);if(cn!=='Material'&&cn!=='MaterialInstanceConstant')continue;const a=t.readInt32LE(o+4),b=t.readInt32LE(o+8),c=t.readInt32LE(o+12);if(a>1||b>1||c>1||a<0||b<0||c<0)continue;mats.push([o,pkg.path(r),a,b,c,t.readInt32LE(o+16),t.readInt32LE(o+20)]);}
 console.log('  mats',JSON.stringify(mats));
});
