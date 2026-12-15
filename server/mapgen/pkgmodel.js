'use strict';
// Full read/write model of an UNCOMPRESSED UE3 v679 package, used by the map generator.
// Write strategy ("append", research/newmaps/03 section 2.1 strategy B): every existing byte and export offset is kept, so
// absolute bulk-data offsets stay valid. Replaced / new export data is appended after the old end, then the four tables
// (names, imports, exports, depends) are re-written at the END of the file and the header offsets are updated.
const crypto = require('crypto');
const { decompress, readString } = require('../upk');

const TAG = 0x9E2A83C1;
const NAME_FLAGS = 0x0007001000000000n;

class Pkg {
  constructor(buf) {
    this.buf = buf;
    const d = buf;
    if (d.readUInt32LE(0) !== TAG) throw new Error('not a package');
    let o = 8;
    const i = () => { const v = d.readInt32LE(o); o += 4; return v; };
    this.totalHeaderSize = i();
    const [folder, fo] = readString(d, o); o = fo; this.folder = folder;
    this.packageFlags = d.readUInt32LE(o); o += 4;
    this.hdrPos = { flags: o - 4 };
    const nc = i(), no = i(), ec = i(), eo = i(), ic = i(), io = i(), dep = i();
    this.hdrPos.counts = o - 28;           // NameCount .. DependsOffset (7 ints)
    this.guidsOffset = i(); this.importGuidsCount = i(); this.exportGuidsCount = i(); this.thumbOffset = i();
    this.hdrPos.guid = o;
    this.guid = Buffer.from(d.subarray(o, o + 16)); o += 16;
    const g = i(); this.generations = [];
    this.hdrPos.gen = o;
    for (let k = 0; k < g; k++) this.generations.push({ exports: i(), names: i(), netObjs: i() });
    this.engineVersion = i(); this.cookerVersion = i();
    this.compressionFlags = i(); this.chunkCount = i();
    if (this.compressionFlags || this.chunkCount) throw new Error('package must be decompressed first');
    this.hdrTail = Buffer.from(d.subarray(o, no));   // PackageSource etc. (up to the name table)
    this.names = []; o = no;
    for (let k = 0; k < nc; k++) {
      const [s, nx] = readString(d, o);
      this.names.push({ s, flags: d.readBigUInt64LE(nx) }); o = nx + 8;
    }
    this.nameIndex = new Map(this.names.map((n, k) => [n.s, k]));
    this.imports = []; o = io;
    for (let k = 0; k < ic; k++) {
      this.imports.push({ pkg: [i(), i()], cls: [i(), i()], outer: i(), name: [i(), i()] });
    }
    this.exports = []; o = eo;
    for (let k = 0; k < ec; k++) {
      const e = { cls: i(), sup: i(), outer: i(), name: [i(), i()], arch: i() };
      e.flags = d.readBigUInt64LE(o); o += 8;
      e.size = i(); e.offset = i(); e.eflags = i();
      const n = i(); e.nets = []; for (let j = 0; j < n; j++) e.nets.push(i());
      e.guid = Buffer.from(d.subarray(o, o + 16)); o += 16;
      e.pflags = i();
      this.exports.push(e);
    }
    this.dependsOffset = dep;
    this.origExportCount = ec; this.origNameCount = nc; this.origImportCount = ic;
    this.replaced = new Map();   // export index (1-based) -> Buffer (new data, appended on write)
    this._paths = null;
  }
  static fromRaw(raw) { return new Pkg(decompress(raw)); }

  // ---- names ----
  fname(a) { const n = this.names[a[0]].s; return a[1] ? n + '_' + (a[1] - 1) : n; }
  addName(s) {
    let k = this.nameIndex.get(s);
    if (k === undefined) { k = this.names.length; this.names.push({ s, flags: NAME_FLAGS }); this.nameIndex.set(s, k); }
    return k;
  }
  // "Foo_12" -> {Foo, 13} when "Foo" exists (instance numbers are stored +1), else plain new name
  nameRef(s) {
    const m = /^(.*)_(\d+)$/.exec(s);
    if (m && this.nameIndex.has(m[1]) && String(+m[2]) === m[2]) return [this.nameIndex.get(m[1]), +m[2] + 1];
    return [this.addName(s), 0];
  }
  nameBytes(s) { const r = this.nameRef(s), b = Buffer.alloc(8); b.writeInt32LE(r[0], 0); b.writeInt32LE(r[1], 4); return b; }

  // ---- object lookup ----
  obj(ref) { return ref > 0 ? this.exports[ref - 1] : ref < 0 ? this.imports[-ref - 1] : null; }
  nameOf(ref) { const o = this.obj(ref); return o ? this.fname(o.name) : ''; }
  className(ref) {
    if (ref === 0) return '';
    if (ref < 0) return this.fname(this.imports[-ref - 1].cls);
    const c = this.exports[ref - 1].cls; return c ? this.nameOf(c) : 'Class';
  }
  path(ref, depth = 0) {
    if (!ref) return '';
    const o = this.obj(ref);
    if (!o || depth > 64) return `<bad ref ${ref}>`;
    return o.outer ? this.path(o.outer, depth + 1) + '.' + this.fname(o.name) : this.fname(o.name);
  }
  buildPathIndex() {
    this._byPath = new Map();
    for (let k = 1; k <= this.imports.length; k++) this._byPath.set(this.path(-k), -k);
    for (let k = 1; k <= this.exports.length; k++) this._byPath.set(this.path(k), k);
  }
  findPath(p) { if (!this._byPath) this.buildPathIndex(); return this._byPath.get(p) || 0; }
  data(ref) {
    const e = this.exports[ref - 1];
    return this.replaced.get(ref) || this.buf.subarray(e.offset, e.offset + e.size);
  }
  setData(ref, b) { this.replaced.set(ref, b); this.exports[ref - 1].size = b.length; this.exports[ref - 1].offset = -1; }

  addImport(pkgName, clsName, outer, name) {
    const imp = { pkg: this.nameRef(pkgName), cls: this.nameRef(clsName), outer, name: this.nameRef(name) };
    this.imports.push(imp); this._byPath = null;
    return -this.imports.length;
  }
  // Ensure an import chain exists. spec = [{name, pkg, cls}, ...] outermost first; pkg/cls = class package/name of that object
  // (package roots are {pkg:'Core', cls:'Package'}, classes {pkg:'Core', cls:'Class'}). Returns the leaf import ref (negative).
  ensureChain(spec) {
    let outer = 0, cur = '';
    for (const s of spec) {
      cur = cur ? cur + '.' + s.name : s.name;
      let r = this.findPath(cur);
      if (r > 0) throw new Error('import path collides with an export: ' + cur);
      if (!r) r = this.addImport(s.pkg, s.cls, outer, s.name);
      outer = r;
    }
    return outer;
  }
  addExport(e, data) {
    e.size = data.length; e.offset = -1;
    this.exports.push(e); const ref = this.exports.length;
    this.replaced.set(ref, data); this._byPath = null;
    return ref;
  }

  // ---- tagged properties ----
  nameAtBuf(buf, at) {
    if (at + 8 > buf.length) return null;
    const a = buf.readInt32LE(at), b = buf.readInt32LE(at + 4);
    return a >= 0 && a < this.names.length && b >= 0 && b < 100000 ? this.fname([a, b]) : null;
  }
  readProps(buf, start) {
    const props = []; let p = start;
    for (;;) {
      const name = this.nameAtBuf(buf, p);
      if (name === null) return null;
      if (name === 'None') return { props, end: p + 8 };
      const type = this.nameAtBuf(buf, p + 8);
      if (!type || !type.endsWith('Property') || p + 24 > buf.length) return null;
      const size = buf.readInt32LE(p + 16), index = buf.readInt32LE(p + 20);
      if (size < 0 || index < 0) return null;
      const pr = { name, type, index, nameRaw: Buffer.from(buf.subarray(p, p + 8)), typeRaw: Buffer.from(buf.subarray(p + 8, p + 16)) };
      p += 24;
      if (type === 'StructProperty' || type === 'ByteProperty') { pr.sub = this.nameAtBuf(buf, p); pr.subRaw = Buffer.from(buf.subarray(p, p + 8)); p += 8; }
      const len = type === 'BoolProperty' ? 1 : size;
      if (p + len > buf.length) return null;
      pr.raw = Buffer.from(buf.subarray(p, p + len)); p += len;
      props.push(pr);
    }
  }
  writeProps(props) {
    const parts = [];
    for (const p of props) {
      const h = Buffer.alloc(8);
      h.writeInt32LE(p.type === 'BoolProperty' ? 0 : p.raw.length, 0); h.writeInt32LE(p.index || 0, 4);
      parts.push(p.nameRaw, p.typeRaw, h);
      if (p.subRaw) parts.push(p.subRaw);
      parts.push(p.raw);
    }
    parts.push(this.nameBytes('None'));
    return Buffer.concat(parts);
  }
  // Parse an object export: {head, props, tail}. Head sizes: actor 30 (RF_HasStack), component 8, plain 4.
  parseObj(ref) {
    const buf = this.data(ref);
    const e = this.exports[ref - 1];
    const starts = (e.flags & 0x0200000000000000n) ? [30] : [];
    for (const s of [...starts, 4, 8, 30]) {
      const r = this.readProps(buf, s);
      if (r) return { head: buf.subarray(0, s), props: r.props, tail: buf.subarray(r.end) };
    }
    return null;
  }
  buildObj(o) { return Buffer.concat([o.head, this.writeProps(o.props), o.tail]); }
  mkProp(name, type, raw, sub) {
    const p = { name, type, index: 0, nameRaw: this.nameBytes(name), typeRaw: this.nameBytes(type), raw };
    if (sub) { p.sub = sub; p.subRaw = this.nameBytes(sub); }
    return p;
  }
  setProp(o, name, type, raw, sub) {
    const k = o.props.findIndex(p => p.name === name && !p.index);
    if (k >= 0) o.props[k].raw = raw; else o.props.push(this.mkProp(name, type, raw, sub));
  }
  getProp(o, name) { return o.props.find(p => p.name === name && !p.index); }
  delProp(o, name) { o.props = o.props.filter(p => !(p.name === name)); }

  // ---- write (append strategy) ----
  newGuid() { return crypto.randomBytes(16); }
  serialize() {
    // original bytes stay unchanged. If the tables were already moved to the end by an earlier pass, cut them off (all export data lies before them)
    const nameStart = this.tableStart();
    const head = Buffer.from(nameStart >= this.totalHeaderSize ? this.buf.subarray(0, nameStart) : this.buf);
    // clear the dead old table area (names..depends) inside the header so a stale table can never be read; keeps TotalHeaderSize layout
    if (nameStart < this.totalHeaderSize) head.fill(0, nameStart, this.totalHeaderSize);
    const body = [head];
    let pos = head.length;
    const exp = this.exports.map(e => ({ ...e }));
    for (const [ref, b] of this.replaced) {
      const pad = (4 - pos % 4) % 4; if (pad) { body.push(Buffer.alloc(pad)); pos += pad; }
      exp[ref - 1].offset = pos; exp[ref - 1].size = b.length; body.push(b); pos += b.length;
    }
    const tables = [];
    const fs_ = (s) => { const b = Buffer.alloc(4 + s.length + 1); b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1'); return b; };
    const w32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); return b; };
    const nameOff = pos;
    for (const n of this.names) {
      let s;
      if (/^[\x00-\x7f]*$/.test(n.s)) s = fs_(n.s);
      else { s = Buffer.alloc(4 + n.s.length * 2 + 2); s.writeInt32LE(-(n.s.length + 1), 0); s.write(n.s, 4, 'utf16le'); }
      const f = Buffer.alloc(8); f.writeBigUInt64LE(n.flags);
      tables.push(s, f);
    }
    const impOff = nameOff + tables.reduce((a, b) => a + b.length, 0);
    for (const m of this.imports) tables.push(w32(m.pkg[0]), w32(m.pkg[1]), w32(m.cls[0]), w32(m.cls[1]), w32(m.outer), w32(m.name[0]), w32(m.name[1]));
    const expOff = nameOff + tables.reduce((a, b) => a + b.length, 0);
    for (const e of exp) {
      tables.push(w32(e.cls), w32(e.sup), w32(e.outer), w32(e.name[0]), w32(e.name[1]), w32(e.arch));
      const f = Buffer.alloc(8); f.writeBigUInt64LE(e.flags); tables.push(f);
      tables.push(w32(e.size), w32(e.offset), w32(e.eflags), w32(e.nets.length), ...e.nets.map(w32), e.guid, w32(e.pflags));
    }
    const depOff = nameOff + tables.reduce((a, b) => a + b.length, 0);
    tables.push(Buffer.alloc(4 * exp.length));
    const out = Buffer.concat([...body, ...tables]);
    // header patch
    let o = this.hdrPos.counts;
    const set = (v) => { out.writeInt32LE(v, o); o += 4; };
    set(this.names.length); set(nameOff); set(exp.length); set(expOff); set(this.imports.length); set(impOff); set(depOff);
    set(depOff + 4 * exp.length); // ImportExportGuidsOffset (counts are 0, unused)
    this.guid.copy(out, this.hdrPos.guid);
    const g = this.hdrPos.gen;
    out.writeInt32LE(exp.length, g); out.writeInt32LE(this.names.length, g + 4);
    out.writeInt32LE(this.generations[0].netObjs, g + 8);
    out.writeUInt32LE((this.packageFlags & ~0x02000000) >>> 0, this.hdrPos.flags);
    return out;
  }
  // start of the name table in the original file (= end of fixed header)
  tableStart() { return this.hdrTail ? this._nameStart() : 125; }
  _nameStart() { return this.buf.readInt32LE(this.hdrPos.counts + 4); }
}
module.exports = { Pkg, NAME_FLAGS, TAG };
