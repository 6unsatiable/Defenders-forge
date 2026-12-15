const {load}=require('./pk');const m=load(process.argv[2]);const {pkg}=m;const want=process.argv.slice(3);
const by={};pkg.exports.forEach((e,k)=>{const cn=pkg.className(k+1);if(!/Property$/.test(cn))return;const o=pkg.obj(e.outer);if(!o)return;(by[o.name]=by[o.name]||[]).push(e.name+':'+cn.replace('Property',''));});
for(const w of want)console.log('###',w,'\n  ',(by[w]||[]).join(', '));
