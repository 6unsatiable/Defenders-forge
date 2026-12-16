'use strict';
// Reader/writer for Dungeon Defenders (UE3 v679) cooked packages.
const lzo = require('./lzo');

/**
 * Decompresses one chunk of an Unreal compressed package (a header of block sizes followed by LZO1X blocks).
 * @param {Buffer} src whole file @param {number} at offset of the chunk header @param {Buffer} dst output @param {number} dstAt output offset
 * @returns {number} uncompressed bytes written
 */
function chunked(src, at, dst, dstAt) {
  const blockSize = src.readInt32LE(at + 4), total = src.readInt32LE(at + 12);
  const n = Math.ceil(total / blockSize);
  let p = at + 16 + n * 8, q = dstAt;
  for (let b = 0; b < n; b++) {
    const c = src.readInt32LE(at + 16 + b * 8), u = src.readInt32LE(at + 20 + b * 8);
    if (lzo(src.subarray(p, p + c), dst.subarray(q, q + u)) !== u) throw new Error('LZO size mismatch');
    p += c; q += u;
  }
  return total;
}

// Returns an equivalent uncompressed package.
/**
 * Decompresses a whole package: the result has the same layout with the compression flag cleared. A package that is not compressed is returned as is.
 * Takes about 1.3 s for the 243 MB Startup package (570 MB unpacked). Throws 'Not an Unreal package' on a wrong signature.
 * @param {Buffer} d file contents @returns {Buffer}
 */
function decompress(d) {
  if (d.readUInt32LE(0) !== 0x9E2A83C1) throw new Error('Not an Unreal package');
  let o = 12;
  const i = () => { const v = d.readInt32LE(o); o += 4; return v; };
  const folderLen = i(); o += folderLen;
  const flagPos = o;
  o += 4 + 7 * 4 + 16 + 16;
  const generations = i(); o += generations * 12;
  o += 8;
  const cflagPos = o, cflags = i(), count = i();
  if (!count) return d;
  if (cflags !== 2) throw new Error('Unsupported compression ' + cflags);
  const chunks = [];
  for (let k = 0; k < count; k++) chunks.push([i(), i(), i(), i()]);
  const tail = d.subarray(o, chunks[0][2]);
  const last = chunks[count - 1];
  const out = Buffer.alloc(last[0] + last[1]);
  for (const [uoff, , coff] of chunks) chunked(d, coff, out, uoff);
  d.copy(out, 0, 0, cflagPos);
  out.writeInt32LE(0, cflagPos);
  out.writeInt32LE(0, cflagPos + 4);
  tail.copy(out, cflagPos + 8);
  out.writeUInt32LE((out.readUInt32LE(flagPos) & ~0x02000000) >>> 0, flagPos);
  return out;
}

const readString = (d, o) => {
  const n = d.readInt32LE(o);
  if (n === 0) return ['', o + 4];
  if (n < 0) return [d.toString('utf16le', o + 4, o + 4 - 2 * n - 2), o + 4 - 2 * n];
  return [d.toString('latin1', o + 4, o + 4 + n - 1), o + 4 + n];
};

/**
 * A parsed cooked package: names, imports, exports and tagged-property reading / writing.
 * Object references (ref) are 1-based export numbers, negative numbers are imports, 0 is none.
 * @property {Buffer} d the (uncompressed) package bytes
 * @property {string[]} names @property {Map<string, number>} nameIndex @property {Array<object>} exports @property {Array<object>} imports
 */
class Package {
  constructor(data) {
    const d = this.d = data;
    let o = 12;
    o = readString(d, o)[1];
    const i = () => { const v = d.readInt32LE(o); o += 4; return v; };
    i();
    const nc = i(), no = i(), ec = i(), eo = i(), ic = i(), io = i();
    o = no;
    this.names = []; this.nameIndex = new Map();
    for (let k = 0; k < nc; k++) {
      const [s, next] = readString(d, o);
      this.nameIndex.set(s, k); this.names.push(s); o = next + 8;
    }
    const fname = () => this.fname(i(), i());
    o = io; this.imports = [];
    for (let k = 0; k < ic; k++) { fname(); const cls = fname(), outer = i(), name = fname(); this.imports.push({ cls, outer, name }); }
    o = eo; this.exports = [];
    for (let k = 0; k < ec; k++) {
      const cls = i(); i(); const outer = i(), name = fname(), arch = i(); o += 8;
      const sizePos = o, size = i(), offset = i(); i();
      const n = i(); o += 4 * n + 16 + 4;
      this.exports.push({ cls, outer, name, arch, size, offset, sizePos });
    }
    this._paths = new Map();
  }
  fname(index, number) { return this.names[index] + (number ? '_' + (number - 1) : ''); }
  obj(ref) { return ref > 0 ? this.exports[ref - 1] : ref < 0 ? this.imports[-ref - 1] : null; }
  name(ref) { return ref ? this.obj(ref).name : ''; }
/** Class name of an object. @param {number} ref @returns {string} */
  className(ref) {
    if (!ref) return '';
    if (ref < 0) return this.imports[-ref - 1].cls;
    const c = this.exports[ref - 1].cls;
    return c ? this.name(c) : 'Class';
  }
/** Dotted full path (Package.Group.Name). @param {number} ref @returns {string} */
  path(ref) {
    if (!ref) return '';
    let p = this._paths.get(ref);
    if (p === undefined) {
      const o = this.obj(ref);
      p = o.outer ? this.path(o.outer) + '.' + o.name : o.name;
      this._paths.set(ref, p);
    }
    return p;
  }
/** Looks an object up by full path (exports first). @param {string} path @returns {number} ref, 0 when not found */
  findPath(path) {
    if (!this._byPath) {
      this._byPath = new Map();
      for (let k = 1; k <= this.exports.length; k++) this._byPath.set(this.path(k), k);
      for (let k = 1; k <= this.imports.length; k++) if (!this._byPath.has(this.path(-k))) this._byPath.set(this.path(-k), -k);
    }
    return this._byPath.get(path) || 0;
  }

  // ---- tagged properties ----
  // Returns {props, end} or null if the bytes are not a clean property list.
  readProps(buf, start) {
    const props = [];
    let p = start;
    const nameAt = at => {
      if (at + 8 > buf.length) return null;
      const a = buf.readInt32LE(at), b = buf.readInt32LE(at + 4);
      return a >= 0 && a < this.names.length && b >= 0 && b < 100000 ? this.fname(a, b) : null;
    };
    for (;;) {
      const name = nameAt(p);
      if (name === null) return null;
      if (name === 'None') return { props, end: p + 8 };
      const type = nameAt(p + 8);
      if (!type || !type.endsWith('Property') || p + 24 > buf.length) return null;
      const size = buf.readInt32LE(p + 16), index = buf.readInt32LE(p + 20);
      if (size < 0 || index < 0) return null;
      const prop = { name, type, index, nameRaw: buf.subarray(p, p + 8), typeRaw: buf.subarray(p + 8, p + 16) };
      p += 24;
      if (type === 'StructProperty' || type === 'ByteProperty') {
        prop.sub = nameAt(p); prop.subRaw = buf.subarray(p, p + 8); p += 8;
      }
      const len = type === 'BoolProperty' ? 1 : size;
      if (p + len > buf.length) return null;
      prop.raw = buf.subarray(p, p + len);
      p += len;
      props.push(prop);
    }
  }
  writeProps(props) {
    const parts = [];
    for (const p of props) {
      const h = Buffer.alloc(8);
      h.writeInt32LE(p.type === 'BoolProperty' ? 0 : p.raw.length, 0);
      h.writeInt32LE(p.index, 4);
      parts.push(p.nameRaw, p.typeRaw, h);
      if (p.subRaw) parts.push(p.subRaw);
      parts.push(p.raw);
    }
    parts.push(this.nameBytes('None'));
    return Buffer.concat(parts);
  }
  nameBytes(s) {
    let i = this.nameIndex.get(s), num = 0;
    if (i === undefined) {
      const m = /^(.*)_(\d+)$/.exec(s);
      if (m) { i = this.nameIndex.get(m[1]); num = +m[2] + 1; }
    }
    if (i === undefined) throw new Error(`Name "${s}" does not exist in this package`);
    const b = Buffer.alloc(8); b.writeInt32LE(i, 0); b.writeInt32LE(num, 4);
    return b;
  }

  // Whole export: some objects have a few bytes before the property list.
/**
   * Parses an export's tagged properties.
   * @param {number} ref export number
   * @returns {{head: Buffer, props: Array<{name: string, type: string, index: number, raw: Buffer, sub?: string}>, tail: Buffer}|null}
   */
  parseExport(ref) {
    const e = this.exports[ref - 1];
    const buf = this.d.subarray(e.offset, e.offset + e.size);
    for (const start of [4, 8, 12, 16, 20, 24, 28]) {
      const r = this.readProps(buf, start);
      if (r && r.props.length) return { head: buf.subarray(0, start), props: r.props, tail: buf.subarray(r.end) };
    }
    const r = this.readProps(buf, 4);
    return r ? { head: buf.subarray(0, 4), props: r.props, tail: buf.subarray(r.end) } : null;
  }
}

module.exports = { Package, decompress, chunked, readString };
