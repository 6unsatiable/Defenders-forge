const {load}=require('../../newmaps/scripts/pk');
const m=load('Startup_INT');const {pkg}=m;
const seqs=[];pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)==='AnimSequence')seqs.push(k+1)});
seqs.sort((a,b)=>pkg.exports[a-1].size-pkg.exports[b-1].size);
const k=seqs[Math.floor(seqs.length/3)];const x=pkg.parseExport(k);
const o=x.props.find(p=>p.name==='CompressedTrackOffsets').raw;const n=o.readInt32LE(0);const a=[];for(let i=0;i<n;i++)a.push(o.readInt32LE(4+i*4));
console.log('n',n,'NumFrames',x.props.find(p=>p.name==='NumFrames').raw.readInt32LE(0),'tail',x.tail.length);
console.log(a.join(' '));
console.log('last props',x.props.map(p=>p.name).join(','));
const s=x.tail.subarray(8);
const fl=(at,n)=>Array.from({length:n},(_,i)=>+s.readFloatLE(at+i*4).toFixed(3));
console.log('trans0 first 4 keys',fl(0,12));
console.log('rot0 at 360, 12 floats',fl(360,12));
console.log('rot0 tail floats at 360+360', fl(360+360-12,12));
console.log('hdr bytes@0..8 of tail',x.tail.subarray(0,8).toString('hex'),'s.length',s.length);
console.log('---- rot0 norms');
const nrm=[];for(let i=0;i<34;i++){const a=360+i*12;const v=[0,1,2].map(j=>s.readFloatLE(a+j*4));nrm.push(+(v[0]**2+v[1]**2+v[2]**2).toFixed(3));}
console.log(nrm.join(' '));
// maybe 30 keys w/ different layout: try 16B keys quaternion xyzw for 24 keys
const n2=[];for(let i=0;i<24;i++){const a=360+i*16;const v=[0,1,2,3].map(j=>s.readFloatLE(a+j*4));n2.push(+(v[0]**2+v[1]**2+v[2]**2+v[3]**2).toFixed(3));}
console.log('16B xyzw norms',n2.join(' '));
// track1 trans (1 key at 744) and rot (756, 30 keys) 
const n3=[];for(let i=0;i<34;i++){const a=756+i*12;const v=[0,1,2].map(j=>s.readFloatLE(a+j*4));n3.push(+(v[0]**2+v[1]**2+v[2]**2).toFixed(3));}console.log('track1 rot norms',n3.join(' '));
console.log('---- header test');
const hdr=Array.from({length:6},(_,i)=>+s.readFloatLE(360+i*4).toFixed(4));
const keys=[];for(let i=0;i<30;i++){keys.push([0,1,2].map(j=>s.readFloatLE(384+i*12+j*4)));}
const mn=[0,1,2].map(j=>+Math.min(...keys.map(k=>k[j])).toFixed(4)),mx=[0,1,2].map(j=>+Math.max(...keys.map(k=>k[j])).toFixed(4));
console.log('hdr',hdr,'data min',mn,'max',mx,'range',mx.map((v,i)=>+(v-mn[i]).toFixed(4)));
console.log('key norms',keys.map(k=>+(k[0]**2+k[1]**2+k[2]**2).toFixed(2)).join(' '));
