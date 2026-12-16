// Offline check: pulls the anchor table out of proxy.cpp and runs the same signature scan on the x64 exe on disk.
// usage: node check_anchors.js [DunDefGame.exe (Win64)] [reDir with pe.js/sig.js]
const fs=require('fs'),path=require('path');
const exe=process.argv[2]||(process.env.DD_GAME||require('path').resolve(__dirname,'..','..','..'))+'/Binaries/Win64/DunDefGame.exe';
const re=process.argv[3]||'re/x64';
const load=require(path.join(re,'pe.js')),{search}=require(path.join(re,'sig.js'));
const src=fs.readFileSync(path.join(__dirname,'..','proxy.cpp'),'utf8');
const tbl=src.slice(src.indexOf('static const Anchor anchors[]'),src.indexOf('static std::vector<int> ParseSig'));
const rx=/\{"(\w+)", "([^"]+)", (-?\d+), (0x[0-9A-Fa-f]+), (0x[0-9A-Fa-f]+|0), (-?\d+), (-?\d+), (0x[0-9A-Fa-f]+|\d+), (0x[0-9A-Fa-f]+|\d+)\}/g;
const o=load(exe);let m,bad=0,n=0;
while((m=rx.exec(tbl))){n++;
 const [_,name,sig,rip,krva,ktgt,c1,c2,a1,a2]=m;const r=search(o,sig);
 let line=`${name}: ${r.length} match(es)`;
 if(r.length!==1){console.log(line+' FAIL');bad++;continue;}
 const at=r[0],f=o.rva2off(at);
 if(at!==Number(krva)&&Number(rip)<0){line+=` RVA 0x${at.toString(16)} != known`;bad++;}
 if(Number(rip)>=0){const op=i=>at+i+4+o.b.readInt32LE(f+i);const res=op(+rip);
  line+=` -> RVA 0x${res.toString(16)}`;
  if(res!==Number(ktgt)){line+=' != known';bad++;}
  if(+c1>=0&&op(+c1)!==res+Number(a1)){line+=' cross1 FAIL';bad++;}
  if(+c2>=0&&op(+c2)!==res+Number(a2)){line+=' cross2 FAIL';bad++;}}
 console.log(line);}
console.log(n+' anchors parsed,',bad?bad+' problem(s)':'all OK');process.exit(bad?1:0);
