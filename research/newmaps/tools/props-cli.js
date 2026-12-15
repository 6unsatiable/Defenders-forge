// node props-cli.js map.upk <exportIndex|pathRegex> [max] : print tagged properties of export(s)
const {load}=require('./lib');const {dump}=require('./props');
const [,,f,sel,max='20']=process.argv;const p=load(f);
let refs=/^\d+$/.test(sel)?[+sel]:p.exports.map((e,k)=>k+1).filter(r=>new RegExp(sel).test(p.path(r))).slice(0,+max);
for(const r of refs){const e=p.exports[r-1];console.log(`## #${r} ${e.cls?p.name(e.cls):'(classdef)'} ${p.path(r)} off=${e.offset} size=${e.size}`);console.log(dump(p,r,'  '))}
