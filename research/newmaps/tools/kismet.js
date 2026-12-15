'use strict';
// node kismet.js map.upk [--depth N] [--props] [--seq <path regex>] : Kismet tree outline of a map package
const {load}=require('./lib');
const {fmtProp}=require('./props');
const args=process.argv.slice(2);const f=args[0];
const opt=n=>{const i=args.indexOf(n);return i<0?null:args[i+1]};
const maxDepth=+(opt('--depth')||99),showProps=args.includes('--props');
const rootRe=opt('--seq')?new RegExp(opt('--seq')):null;
const p=load(f);
function arrayRefs(pr){const b=pr.raw;if(b.length<4)return null;const n=b.readInt32LE(0);if(b.length!==4+4*n)return null;const a=[];for(let i=0;i<n;i++)a.push(b.readInt32LE(4+4*i));return a}
function structItems(pr){const b=pr.raw;const n=b.readInt32LE(0);let o=4;const out=[];if(n<0||n>5000)return null;for(let i=0;i<n;i++){const r=p.readProps(b,o);if(!r)return null;out.push(r.props);o=r.end}return o===b.length?out:null}
const nm=ref=>{try{return p.path(ref).replace(/^TheWorld\.PersistentLevel\./,'')}catch{return '?'+ref}};
function prop(x,name){return x.props.find(q=>q.name===name)}
function links(x){
  const out=[];
  for(const key of ['OutputLinks','VariableLinks','InputLinks','EventLinks']){
    const pr=prop(x,key);if(!pr)continue;
    const items=structItems(pr);if(!items)continue;
    items.forEach((it,i)=>{
      const get=n=>it.find(q=>q.name===n);
      const desc=get('LinkDesc')?fmtProp(p,get('LinkDesc')):'';
      let tgt=[];
      const L=get('Links');
      if(L){const li=structItems(L);if(li)tgt=li.map(t=>{const op=t.find(q=>q.name==='LinkedOp');const ix=t.find(q=>q.name==='InputLinkIdx');return (op?nm(op.raw.readInt32LE(0)):'?')+(ix?'['+ix.raw.readInt32LE(0)+']':'')})}
      const LV=get('LinkedVariables');
      if(LV){const r=arrayRefs(LV);if(r)tgt=r.map(nm)}
      const t2=get('LinkedOp');if(t2)tgt.push(nm(t2.raw.readInt32LE(0)));
      if(tgt.length||key==='InputLinks')out.push(`   ${key}[${i}] ${desc} -> ${tgt.join(', ')}`);
    });
  }
  return out;
}
function show(ref,depth,seen){
  const e=p.exports[ref-1];const cls=e.cls?p.name(e.cls):'?';
  const x=p.parseExport(ref);
  const pad='  '.repeat(depth);
  const nameP=x&&prop(x,'ObjName');
  let line=`${pad}#${ref} ${cls} ${e.name}`;
  if(nameP)line+=` "${fmtProp(p,nameP).replace(/^"|"$/g,'')}"`;
  console.log(line);
  if(!x)return;
  if(showProps){for(const pr of x.props){if(/Links$|SequenceObjects|ParentSequence|ObjPosX|ObjPosY|ObjInstanceVersion|DrawWidth|DrawHeight|MaxWidth|OutDrawWidth|ObjComment|ObjColor|ParentTemplate|ObjClassVersion|bRegisterRemoteEvents/.test(pr.name))continue;console.log(`${pad}    .${pr.name} = ${fmtProp(p,pr)}`)}
    for(const l of links(x))console.log(pad+l)}
  const so=prop(x,'SequenceObjects');
  if(so&&depth<maxDepth){const r=arrayRefs(so);if(r)for(const c of r)if(c>0&&!seen.has(c)){seen.add(c);show(c,depth+1,seen)}}
}
const seqRoot=p.exports.findIndex(e=>e.name==='Main_Sequence')+1;
if(rootRe){p.exports.forEach((e,k)=>{if(e.cls&&/^(Prefab)?Sequence$/.test(p.name(e.cls))&&rootRe.test(p.path(k+1)))show(k+1,0,new Set())})}
else show(seqRoot,0,new Set());
