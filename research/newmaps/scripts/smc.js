const {load,parseAny}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;
const st={};const tails={};const propc={};let n=0;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMeshComponent')return;n++;const x=parseAny(m,k+1);if(!x){st.unparsed=(st.unparsed||0)+1;return;}
 const tl=x.tail.length;const key=tl<=4?'tail'+tl:tl<100?'tail<100':'tail>=100';tails[key]=(tails[key]||0)+1;
 for(const p of x.props)propc[p.name]=(propc[p.name]||0)+1;});
console.log(process.argv[2],'SMC',n,JSON.stringify(st),JSON.stringify(tails));console.log(JSON.stringify(propc));
