const {load,parseAny}=require('./pk');const {fmt}=require('./props');
const f=process.argv[2];const m=load(f);const {pkg}=m;const h={};const un=[];
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='Material')return;const x=parseAny(m,k+1);if(!x)return;const lm=x.props.find(p=>p.name==='LightingModel');const key=lm?fmt(pkg,lm):'(default MLM_Phong)';h[key]=(h[key]||0)+1;if(lm&&/Unlit/.test(key)&&un.length<12)un.push(pkg.path(k+1)+' blend='+(x.props.find(p=>p.name==='BlendMode')?fmt(pkg,x.props.find(p=>p.name==='BlendMode')):'opaque'));});
console.log(f,JSON.stringify(h));console.log(un.join('\n'));
