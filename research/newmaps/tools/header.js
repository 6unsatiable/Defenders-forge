// node header.js file.upk : decode the raw (still compressed) package header incl. compression chunk table
const fs=require('fs');const d=fs.readFileSync(process.argv[2]);
let o=0;const i=()=>{const v=d.readInt32LE(o);o+=4;return v};
const out=[];const F=(k,v)=>out.push(k.padEnd(28)+v);
F('tag','0x'+d.readUInt32LE(0).toString(16));o=4;
const v=d.readUInt32LE(o);o+=4;F('fileVersion',v&0xffff);F('licenseeVersion',v>>>16);
F('totalHeaderSize',i());
const n=i();F('folderName',JSON.stringify(d.toString('latin1',o,o+n-1)));o+=n;
F('packageFlags','0x'+(i()>>>0).toString(16));
for(const k of ['nameCount','nameOffset','exportCount','exportOffset','importCount','importOffset','dependsOffset','importExportGuidsOffset','importGuidsCount','exportGuidsCount','thumbnailTableOffset'])F(k,i());
F('guid',d.subarray(o,o+16).toString('hex'));o+=16;
const g=i();F('generations',g);for(let k=0;k<g;k++)F('  gen'+k,`exports=${i()} names=${i()} netObjects=${i()}`);
F('engineVersion',i());F('cookerVersion',i());
const cf=i();F('compressionFlags',cf+' (2=LZO)');const cc=i();F('chunkCount',cc);
for(let k=0;k<cc;k++)F('  chunk'+k,`uncompOff=${i()} uncompSize=${i()} compOff=${i()} compSize=${i()}`);
F('after chunk table @',o);
F('packageSource',i());const ac=i();F('additionalPackagesToCook',ac);
console.log(out.join('\n'));
