const {load,parseAny}=require('./pk');const {fmt}=require('./props');const m=load('Engine');const {pkg}=m;
const re=new RegExp(process.argv[2]);
pkg.exports.forEach((e,k)=>{const p=pkg.path(k+1);if(!re.test(p))return;const x=parseAny(m,k+1);console.log('#'+(k+1),pkg.className(k+1),p);if(x)for(const pr of x.props)console.log('    ',pr.name,fmt(pkg,pr));});
