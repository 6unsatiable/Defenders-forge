// node unpack.js in.upk out.upk : write the decompressed package to a scratch copy (never into the game folder)
const {load}=require('./lib');const fs=require('fs');
const [,,i,o]=process.argv;
if(/Dungeon Defenders[\\/]UDKGame/i.test(require('path').resolve(o))){console.error('refusing to write inside the game folder');process.exit(2)}
fs.writeFileSync(o,load(i).d);
