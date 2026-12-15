// Survey every cooked package: header, class histogram (top), StaticMesh kit. Output JSON to argv[2]
const fs=require('fs');const {load,CK,parseAny}=require('./pk');
const out={packages:{},meshes:{}};
const skip=/^(Startup_(DEU|ESN|FRA|ITA)|RefShaderCache|LocalShaderCache|GlobalPersistent|GuidCache)/;
const files=fs.readdirSync(CK).filter(f=>f.endsWith('.upk')&&!skip.test(f));
function agg(pkg,raw){try{const r=pkg.readProps(raw,0);if(!r)return null;const o={};for(const p of r.props)if(p.type==='ArrayProperty')o[p.name]=p.raw.readInt32LE(0);return o;}catch(e){return null}}
for(const f of files){
  let m;try{m=load(f.slice(0,-4));}catch(e){out.packages[f]={error:e.message};continue;}
  const {pkg,X,I,hdr}=m;
  const hist={};pkg.exports.forEach((e,k)=>{const c=pkg.className(k+1);hist[c]=(hist[c]||0)+1;});
  const lvl=pkg.exports.findIndex((e,i)=>pkg.className(i+1)==='Level');
  out.packages[f]={size:fs.statSync(CK+f).size,decomp:m.d.length,flags:hdr.flags,ver:hdr.ver,lic:hdr.lic,eng:hdr.engineVer,cook:hdr.cookerVer,names:hdr.nameCount,exports:hdr.exportCount,imports:hdr.importCount,guid:hdr.guid,isMap:(parseInt(hdr.flags,16)&0x20000)!==0,
    hist:Object.fromEntries(Object.entries(hist).sort((a,b)=>b[1]-a[1]).slice(0,25)),
    smc:hist.StaticMeshComponent||0,lightmaps:hist.LightMapTexture2D||0,blocking:hist.BlockingVolume||0,pointLights:hist.PointLightComponent||0,dirLights:hist.DirectionalLightComponent||0,levels:pkg.exports.filter((e,i)=>pkg.className(i+1)==='Level').length};
  let n=0;
  pkg.exports.forEach((e,k)=>{if(pkg.className(k+1)!=='StaticMesh')return;
    const p=pkg.path(k+1);const x=parseAny(m,k+1);if(!x||x.tail.length<32)return;const t=x.tail;
    const b=[0,4,8,12,16,20,24].map(o=>t.readFloatLE(o));if(!b.every(Number.isFinite))return;
    let bs=null,bsInfo=null;const bp=x.props.find(q=>q.name==='BodySetup');if(bp){const r=bp.raw.readInt32LE(0);if(r>0){bs=pkg.path(r);const bx=parseAny(m,r);if(bx){const ag=bx.props.find(q=>q.name==='AggGeom');bsInfo={size:pkg.exports[r-1].size,props:bx.props.map(q=>q.name),agg:ag?agg(pkg,ag.raw.subarray(0)):null,aggRawLen:ag?ag.raw.length:0};}}}
    const mats=[];for(let o=28;o+36<=t.length;o+=4){const r=t.readInt32LE(o);if(!r||r>pkg.exports.length||-r>I.length)continue;const cn=pkg.className(r);if(cn!=='Material'&&cn!=='MaterialInstanceConstant')continue;const a=t.readInt32LE(o+4),c=t.readInt32LE(o+8),d=t.readInt32LE(o+12);if(a>1||c>1||d>1||a<0||c<0||d<0)continue;const first=t.readInt32LE(o+16),nt=t.readInt32LE(o+20);if(first<0||nt<=0||nt>2e6)continue;mats.push({m:pkg.path(r),tris:nt,collide:a});}
    const key=p;const rec=out.meshes[key]||(out.meshes[key]={path:p,files:[],origin:b.slice(0,3),extent:b.slice(3,6),radius:b[6],bodySetup:bs,bodySetupInfo:bsInfo,mats,lmres:(x.props.find(q=>q.name==='LightMapResolution')||{raw:null}).raw?x.props.find(q=>q.name==='LightMapResolution').raw.readInt32LE(0):null,bytes:pkg.exports[k].size,flags:X[k].objFlags.toString(16),ef:X[k].eflags});
    rec.files.push(f.slice(0,-4));n++;});
  console.error(f,out.packages[f].exports,'meshes',n);
}
fs.writeFileSync(process.argv[2],JSON.stringify(out));
