const fs=require('fs');const b=fs.readFileSync(process.argv[2]);const re=new RegExp(process.argv[3],'i');
const out=new Set();
// ascii
let s='';for(let i=0;i<b.length;i++){const c=b[i];if(c>=32&&c<127)s+=String.fromCharCode(c);else{if(s.length>=5&&re.test(s))out.add(s.slice(0,200));s='';}}
// utf16
s='';for(let i=0;i+1<b.length;i+=1){if(b[i+1]===0&&b[i]>=32&&b[i]<127){s+=String.fromCharCode(b[i]);i++;}else{if(s.length>=5&&re.test(s))out.add('W:'+s.slice(0,200));s='';}}
console.log([...out].slice(0,Number(process.argv[4]||80)).join('\n'));
