const {load}=require('./pk');const fs=require('fs');
const m=load('Startup_INT');const {pkg}=m;
const ref=pkg.findPath('DunDefPlayers.heroManager');const x=pkg.parseExport(ref);
const arr=x.props.find(p=>p.name==='CampaignLevelEntries');const b=arr.raw;const n=b.readInt32LE(0);let o=4;const out=[];
const rs=r=>{const k=r.readInt32LE(0);return k===0?'':k<0?r.toString('utf16le',4,4+(-k-1)*2):r.toString('latin1',4,4+k-1)};
for(let i=0;i<n;i++){const rp=pkg.readProps(b,o);o=rp.end;const e={};for(const p of rp.props){if(p.type==='StrProperty')e[p.name]=rs(p.raw);else if(p.type==='IntProperty')e[p.name]=p.raw.readInt32LE(0);else if(p.type==='FloatProperty')e[p.name]=+p.raw.readFloatLE(0).toPrecision(6);else if(p.type==='BoolProperty')e[p.name]=!!p.raw[0];else if(p.type==='NameProperty')e[p.name]=pkg.fname(p.raw.readInt32LE(0),p.raw.readInt32LE(4));else if(p.type==='ObjectProperty')e[p.name]='obj'+p.raw.readInt32LE(0);else e[p.name]='<'+p.type+'>';}out.push(e);}
fs.writeFileSync(process.argv[2],JSON.stringify(out,null,1));console.log(n,'entries');
