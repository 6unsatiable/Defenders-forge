const {load,parseAny}=require('./pk');const {fmt}=require('./props');const m=load(process.argv[2]);const {pkg}=m;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='WorldInfo')return;const x=parseAny(m,k+1);console.log('#'+(k+1),pkg.path(k+1),'start',x&&x.start,'tail',x&&x.tail.length);if(x)for(const pr of x.props)console.log('   ',pr.name,pr.type,fmt(pkg,pr));});
pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);if(/^LevelStreaming|^World$|^Level$/.test(c))console.log(c,'#'+(k+1),pkg.path(k+1),'size',e.size);});
