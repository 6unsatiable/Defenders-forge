'use strict';
// Create an EMPTY, valid, uncompressed UE3 v679 package from scratch (125 byte header, no tables) and wrap it in the
// mapgen/pkgmodel Pkg so exports can be appended with addExport(). The header layout was measured on stock packages:
//   tag(4) version(2)+licensee(2) totalHeaderSize(4) folderName FString("None") packageFlags(4) 7 table ints  4 guid-table ints
//   package GUID(16) generations(count + {exports,names,netObjs}) engineVersion(4) cookerVersion(4) compressionFlags(4) chunkCount(4)
//   8 bytes tail (PackageSource + additional-packages count)       = 125 bytes
// Pkg.serialize() then writes names/imports/exports/depends behind the export data (the "append" strategy proven in-game for maps).
const crypto = require('crypto');
const { Pkg, TAG } = require('../mapgen/pkgmodel');

const PKG_FLAGS = 0x208a0009;   // stock value of cooked content packages (bit 0x80000 = lazy loading disallowed -> bulk data read inline)
const ROOT_FLAGS = 0x0007000400000000n;

function emptyHeader(guid) {
  const folder = Buffer.from('None\0', 'latin1');
  const b = Buffer.alloc(125);
  let o = 0;
  const w32 = v => { b.writeInt32LE(v | 0, o); o += 4; };
  b.writeUInt32LE(TAG, 0); b.writeUInt16LE(679, 4); b.writeUInt16LE(2, 6); o = 8;
  w32(125);                                   // TotalHeaderSize
  w32(folder.length); folder.copy(b, o); o += folder.length;
  b.writeUInt32LE(PKG_FLAGS, o); o += 4;
  for (let k = 0; k < 7; k++) w32(125);       // name/export/import/depends counts are 0; offsets all at the end of the header
  b.writeInt32LE(0, o - 28); b.writeInt32LE(0, o - 20); b.writeInt32LE(0, o - 12);   // counts (names, exports, imports) = 0
  w32(125); w32(0); w32(0); w32(0);           // import/export guids offset, counts, thumbnail table
  guid.copy(b, o); o += 16;
  w32(1); w32(0); w32(0); w32(0);             // one generation {exports 0, names 0, netObjs 0}
  w32(6262); w32(105);                        // engine / cooker version
  w32(0); w32(0);                             // compression flags, chunk count
  b.writeUInt32LE(0xef57a4a1, o); o += 4; w32(0);   // PackageSource, additional packages to cook
  if (o !== 125) throw new Error('header layout drifted: ' + o);
  return b;
}

// Add a Package export (a container for textures / materials) to any Pkg, outer 0 = top-level package inside the file.
// Stock shape: ForcedExport, flags 0x0007000400000000, data = NetIndex -1 + empty property list.
function addPackage(pkg, name, outer = 0) {
  const ref = pkg.addExport({
    cls: 0, sup: 0, outer, name: pkg.nameRef(name), arch: 0,
    flags: ROOT_FLAGS, eflags: 1, nets: [], guid: Buffer.alloc(16), pflags: 0,
  }, Buffer.concat([Buffer.from([255, 255, 255, 255]), pkg.nameBytes('None')]));
  pkg.exports[ref - 1].cls = pkg.ensureChain([{ name: 'Core', pkg: 'Core', cls: 'Package' }, { name: 'Package', pkg: 'Core', cls: 'Class' }]);
  return ref;
}

// returns {pkg, root}: root = export ref of the package's own Package object (name = file stem)
function newPackage(name, opts = {}) {
  const guid = opts.guid || (opts.seed !== undefined ? crypto.createHash('md5').update(String(opts.seed) + '|package|' + name).digest() : crypto.randomBytes(16));
  const pkg = new Pkg(emptyHeader(guid));
  pkg.addName('None');
  return { pkg, root: addPackage(pkg, name) };
}

module.exports = { newPackage, addPackage, emptyHeader, PKG_FLAGS };
