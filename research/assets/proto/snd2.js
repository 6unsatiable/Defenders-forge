const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const h={};let n=0;let stereo;
pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;const x=pkg.parseExport(k+1);n++;const key=x.props.map(p=>p.name).join(',');h[key]=(h[key]||0)+1;if(x.props.some(p=>p.name==='NumChannels'&&p.raw.readInt32LE(0)===2)&&!stereo)stereo=k+1;
});
console.log(n);Object.entries(h).sort((a,b)=>b[1]-a[1]).slice(0,8).forEach(([k,v])=>console.log(v,k));
const x=pkg.parseExport(stereo);console.log('stereo',pkg.path(stereo),x.props.map(p=>p.name+'='+(p.raw.length===4?p.raw.readInt32LE(0):p.raw.length+'B')).join(' '));
// cooked quality: bitrate stats of the ogg
// Which top-level packages hold wave exports (outermost)
const tp={};pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='SoundNodeWave')return;let r=k+1;while(pkg.obj(r).outer)r=pkg.obj(r).outer;tp[pkg.name(r)]=(tp[pkg.name(r)]||0)+1});console.log(Object.keys(tp).length,'top packages; top:',Object.entries(tp).sort((a,b)=>b[1]-a[1]).slice(0,8).map(a=>a.join(':')).join(' '));
// Other packages with SoundNodeWave?
