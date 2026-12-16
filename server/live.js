'use strict';
// Live editing: finds the engine's name and object tables in the running game,
// learns the object layout from the engine's own reflection data, and writes
// property values into memory. Nothing here touches files.
const path = require('path');
const { spawn } = require('child_process');

class Bridge {
  constructor() { this.queue = []; this.buffer = Buffer.alloc(0); }
  start() {
    if (this.child) return;
    this.child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'memio.ps1')], { windowsHide: true });
    this.child.stdout.on('data', d => this.receive(d));
    this.child.stderr.on('data', d => console.warn('memory bridge:', String(d).slice(0, 400)));
    this.child.on('exit', () => {
      this.child = null; this.buffer = Buffer.alloc(0);
      this.queue.splice(0).forEach(q => q.reject(new Error('The memory bridge stopped.')));
    });
  }
  stop() { this.child?.stdin.end(); }
  receive(data) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    while (this.buffer.length >= 4) {
      const n = this.buffer.readUInt32LE(0);
      if (this.buffer.length < 4 + n) return;
      const reply = Buffer.from(this.buffer.subarray(4, 4 + n));
      this.buffer = this.buffer.subarray(4 + n);
      this.queue.shift()?.resolve(reply);
    }
  }
  send(op, a, b, payload) {
    this.start();
    const head = Buffer.alloc(13);
    head[0] = op; head.writeBigUInt64LE(BigInt(a), 1); head.writeUInt32LE(b >>> 0, 9);
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.child.stdin.write(payload ? Buffer.concat([head, payload]) : head);
    });
  }
  attach() { return this.send(1, 0, 0); }
  async read(addr, size) {
    const r = await this.send(2, addr, size);
    return r.length === size ? r : null;
  }
  async readMany(addrs, size) {
    const out = [];
    for (let i = 0; i < addrs.length; i += 4000) {
      const part = addrs.slice(i, i + 4000);
      const list = Buffer.alloc(part.length * 8);
      part.forEach((a, k) => list.writeBigUInt64LE(BigInt(a), k * 8));
      const r = await this.send(3, part.length, size, list);
      part.forEach((_, k) => out.push(r.subarray(k * size, (k + 1) * size)));
    }
    return out;
  }
  async write(addr, data) { return (await this.send(4, addr, data.length, data))[0] === 1; }
}

const OBJ_BYTES = 0xa0;   // covers the UObject header in 32 and 64 bit
const FIELD_BYTES = 0x140; // covers UStruct and UProperty fields

/**
 * Live editing of the running game through its memory bridge: finds objects by class and template and writes property values.
 * apply(changes) takes [{object, path, value}] (or {restore: true}) and reports what was done and skipped.
 */
class Engine {
  constructor() { this.bridge = new Bridge(); this.ready = false; }

  async connect() {
    const info = await this.bridge.attach();
    if (!info.length) { this.ready = false; this.pid = 0; throw new Error('The game is not running, or it runs as administrator.'); }
    const pid = info.readUInt32LE(0);
    if (this.ready && pid === this.pid) return;
    this.pid = pid;
    this.base = Number(info.readBigUInt64LE(4));
    this.size = info.readUInt32LE(12);
    this.ready = false;
    this.originals = new Map(); // what the game held before our first write
    const head = await this.bridge.read(this.base, 0x1000);
    this.P = head.readUInt16LE(head.readUInt32LE(0x3c) + 4) === 0x8664 ? 8 : 4; // pointer size
    await this.findNames();
    await this.findObjects();
    await this.findLayout();
    await this.index();
    this.scanned = Date.now();
    this.ready = true;
  }

  ptr(buf, off) {
    if (off + this.P > buf.length) return 0;
    if (this.P === 4) return buf.readUInt32LE(off);
    const v = buf.readBigUInt64LE(off);
    return v < 0x800000000000n ? Number(v) : 0;
  }
  async pointers(at, count) {
    const table = await this.bridge.read(at, count * this.P);
    return table ? Array.from({ length: count }, (_, i) => this.ptr(table, i * this.P)) : null;
  }

  // writable sections of the game's exe, where the global tables live
  async dataSections() {
    const head = await this.bridge.read(this.base, 0x1000);
    const pe = head.readUInt32LE(0x3c);
    const count = head.readUInt16LE(pe + 6), optional = head.readUInt16LE(pe + 20);
    const out = [];
    for (let i = 0; i < count; i++) {
      const s = pe + 24 + optional + i * 40;
      const size = head.readUInt32LE(s + 8), rva = head.readUInt32LE(s + 12), flags = head.readUInt32LE(s + 36);
      if (!(flags & 0x80000000) || !size) continue;
      const chunks = [];
      for (let o = 0; o < size; o += 0x10000) {
        const n = Math.min(0x10000, size - o);
        chunks.push((await this.bridge.read(this.base + rva + o, n)) || Buffer.alloc(n));
      }
      out.push({ addr: this.base + rva, data: Buffer.concat(chunks) });
    }
    return out;
  }

  // every {pointer, count, capacity} triple that could be a global array
  *arrays(sections, min, max) {
    const P = this.P;
    for (const s of sections) for (let o = 0; o + P + 8 <= s.data.length; o += 4) {
      const num = s.data.readInt32LE(o + P), cap = s.data.readInt32LE(o + P + 4);
      if (num < min || num > max || cap < num || cap > max * 2) continue;
      const ptr = this.ptr(s.data, o);
      if (ptr > 0x10000 && !(ptr % 4)) yield { at: s.addr + o, ptr, num };
    }
  }

  async findNames() {
    this.sections = await this.dataSections();
    for (const c of this.arrays(this.sections, 5000, 600000)) {
      const first = await this.pointers(c.ptr, 2);
      if (!first || !first[0] || !first[1]) continue;
      const [a, b] = await this.bridge.readMany(first, 64);
      for (let off = 4; off <= 32; off += 2) {
        for (const wide of [false, true]) {
          const enc = wide ? 'utf16le' : 'latin1';
          const is = (buf, s) => buf.subarray(off, off + (s.length + 1) * (wide ? 2 : 1)).toString(enc) === s + '\0';
          if (!is(a, 'None') || !is(b, 'ByteProperty')) continue;
          const ptrs = await this.pointers(c.ptr, c.num);
          const entries = await this.bridge.readMany(ptrs, off + 96 * (wide ? 2 : 1));
          this.names = entries.map((e, i) => {
            if (!ptrs[i]) return '';
            const s = e.toString(enc, off);
            return s.slice(0, s.indexOf('\0'));
          });
          return;
        }
      }
    }
    throw new Error('Could not find the name table in the game.');
  }

  async findObjects() {
    for (const c of this.arrays(this.sections, 30000, 3000000)) {
      const sample = await this.pointers(c.ptr, 400);
      if (!sample) continue;
      const ptrs = [], index = [];
      sample.forEach((p, i) => { if (p) { ptrs.push(p); index.push(i); } });
      if (ptrs.length < 300) continue;
      const objs = await this.bridge.readMany(ptrs, OBJ_BYTES);
      // objects start with a code pointer and store their own slot number
      const inExe = v => v >= this.base && v < this.base + this.size;
      if (objs.filter(o => inExe(this.ptr(o, 0))).length < ptrs.length * 0.95) continue;
      for (let off = 4; off < 0x60; off += 4) {
        if (objs.filter((o, k) => o.readInt32LE(off) === index[k]).length < ptrs.length * 0.95) continue;
        this.table = c.at; // the global array itself, re-read as the game loads things
        this.addrs = (await this.pointers(c.ptr, c.num)).filter(Boolean);
        return;
      }
    }
    throw new Error('Could not find the object table in the game.');
  }

  async findLayout() {
    const bytes = await this.bridge.readMany(this.addrs, OBJ_BYTES);
    this.raw = new Map(this.addrs.map((a, i) => [a, bytes[i]]));
    const name = (a, off) => { const o = this.raw.get(a); return o ? this.names[o.readInt32LE(off)] : undefined; };
    // the class called "Class" is its own class
    let cls = 0, classOff = 0, nameOff = 0;
    search: for (const a of this.addrs) {
      const o = this.raw.get(a);
      for (let c = 4; c < OBJ_BYTES - 8; c += 4) {
        if (this.ptr(o, c) !== a) continue;
        for (let n = 4; n < OBJ_BYTES - 8; n += 4) if (name(a, n) === 'Class') { cls = a; classOff = c; nameOff = n; break search; }
      }
    }
    if (!cls) throw new Error('Could not work out the object layout.');
    let outerOff = 0;
    for (let off = 4; off < OBJ_BYTES - 8; off += 4) if (name(this.ptr(this.raw.get(cls), off), nameOff) === 'Core') { outerOff = off; break; }
    if (!outerOff) throw new Error('Could not work out the object layout (outer).');
    this.layout = { classOff, nameOff, outerOff };
  }

  name(a) {
    const o = this.raw.get(a);
    if (!o) return '';
    const n = o.readInt32LE(this.layout.nameOff), num = o.readInt32LE(this.layout.nameOff + 4);
    return (this.names[n] || '') + (num ? '_' + (num - 1) : '');
  }
  cls(a) { const o = this.raw.get(a); return o ? this.ptr(o, this.layout.classOff) : 0; }
  outer(a) { const o = this.raw.get(a); return o ? this.ptr(o, this.layout.outerOff) : 0; }
  path(a) {
    const parts = [];
    for (let i = 0; a && i < 12; i++, a = this.outer(a)) parts.unshift(this.name(a));
    return parts.join('.');
  }

  // Property offsets come from the UProperty objects. Which of their fields hold
  // the offset and size is found by checking properties whose answers we know.
  async index() {
    this.byPath = new Map();
    for (const a of this.addrs) this.byPath.set(this.path(a), a);
    const propAddrs = this.addrs.filter(a => this.name(this.cls(a)).endsWith('Property'));
    const bytes = await this.bridge.readMany(propAddrs, FIELD_BYTES);
    this.prop = new Map(propAddrs.map((a, i) => [a, bytes[i]]));
    const known = ['Outer', 'Class'].map(n => [this.byPath.get('Core.Object.' + n), n === 'Outer' ? this.layout.outerOff : this.layout.classOff]);
    if (known.some(k => !this.prop.get(k[0]))) throw new Error('Could not find the engine reflection data.');
    const archetype = this.byPath.get('Core.Object.ObjectArchetype');
    let offsetField = 0;
    for (let f = 0x30; f < FIELD_BYTES - 4; f += 4) {
      if (known.every(([p, want]) => this.prop.get(p).readInt32LE(f) === want)) { offsetField = f; break; }
    }
    if (!offsetField) throw new Error('Could not find property offsets.');
    // ArrayDim then ElementSize: both 1 and 4 for these pointer properties
    let dimField = 0;
    for (let f = 0x20; f < offsetField; f += 4) {
      if (known.every(([p]) => this.prop.get(p).readInt32LE(f) === 1 && this.prop.get(p).readInt32LE(f + 4) === this.P)) { dimField = f; break; }
    }
    if (!dimField) throw new Error('Could not find property sizes.');
    this.layout.offsetField = offsetField;
    this.layout.dimField = dimField;
    this.layout.archetypeOff = this.prop.get(archetype).readInt32LE(offsetField);

    // children of every struct/class, and each class's parent
    this.children = new Map();
    for (const a of propAddrs) {
      const owner = this.outer(a);
      if (!this.children.has(owner)) this.children.set(owner, new Map());
      this.children.get(owner).set(this.name(a).toLowerCase(), a);
    }
    const structs = this.addrs.filter(a => /^(Class|ScriptStruct)$/.test(this.name(this.cls(a))));
    const sbytes = await this.bridge.readMany(structs, FIELD_BYTES);
    const isStruct = new Set(structs);
    const find = this.byPath.get('Engine.Actor'), parent = this.byPath.get('Core.Object');
    let superField = 0;
    const actor = sbytes[structs.indexOf(find)];
    for (let f = 0x30; actor && f < FIELD_BYTES - 8; f += 4) if (this.ptr(actor, f) === parent) { superField = f; break; }
    if (!superField) throw new Error('Could not follow the class hierarchy.');
    this.parent = new Map(structs.map((a, i) => { const p = this.ptr(sbytes[i], superField); return [a, isStruct.has(p) ? p : 0]; }));

    await this.findTypeFields();
  }

  // UStructProperty.Struct, UArrayProperty.Inner and UBoolProperty.BitMask
  // sit directly after the base property fields, found by example.
  async findTypeFields() {
    const of = kind => [...this.prop.keys()].filter(a => this.name(this.cls(a)) === kind);
    const common = (list, test, read = (b, f) => this.ptr(b, f)) => {
      for (let f = this.layout.offsetField + 4; f < FIELD_BYTES - 8; f += 4) {
        const sample = list.slice(0, 200);
        if (sample.filter(a => test(read(this.prop.get(a), f), a)).length > sample.length * 0.97) return f;
      }
      return 0;
    };
    this.layout.structField = common(of('StructProperty'), v => this.name(this.cls(v)) === 'ScriptStruct');
    this.layout.innerField = common(of('ArrayProperty'), (v, a) => this.prop.has(v) && this.outer(v) === a);
    this.layout.maskField = common(of('BoolProperty'), v => v !== 0 && (v & (v - 1)) === 0, (b, f) => b.readUInt32LE(f));
  }

  findProperty(struct, name) {
    for (let s = struct; s; s = this.parent.get(s) || 0) {
      const p = this.children.get(s)?.get(name.toLowerCase());
      if (p) return p;
    }
    return 0;
  }
  info(p) {
    const b = this.prop.get(p);
    return {
      type: this.name(this.cls(p)),
      offset: b.readInt32LE(this.layout.offsetField),
      dim: b.readInt32LE(this.layout.dimField),
      size: b.readInt32LE(this.layout.dimField + 4),
      struct: this.ptr(b, this.layout.structField),
      inner: this.ptr(b, this.layout.innerField),
      mask: b.readUInt32LE(this.layout.maskField),
    };
  }

  // Levels create and destroy objects all the time, so look again before writing.
  async refresh() {
    if (Date.now() - this.scanned < 2000) return;
    const head = await this.bridge.read(this.table, this.P + 4);
    this.addrs = (await this.pointers(this.ptr(head, 0), head.readInt32LE(this.P))).filter(Boolean);
    const bytes = await this.bridge.readMany(this.addrs, OBJ_BYTES);
    this.raw = new Map(this.addrs.map((a, i) => [a, bytes[i]]));
    this.byPath = new Map();
    for (const a of this.addrs) this.byPath.set(this.path(a), a);
    this.scanned = Date.now();
  }

  // Follows an edit path ([[name,index], elementNumber, [name,index]...]) to an address.
  async locate(object, steps) {
    let base = object, struct = this.cls(object), info = null, list = [...steps];
    while (list.length) {
      const [name, index] = list.shift();
      const p = this.findProperty(struct, name);
      if (!p) throw new Error('The game has no property ' + name);
      info = this.info(p);
      if (!Number.isInteger(index) || index < 0 || index >= info.dim) throw new Error(name + ' index out of range');
      base += info.offset + index * info.size;
      if (!list.length) break;
      if (info.type === 'StructProperty') struct = info.struct;
      else if (info.type === 'ArrayProperty') {
        const element = list.shift();
        const inner = this.info(info.inner);
        const header = await this.bridge.read(base, this.P + 4);
        if (!Number.isInteger(element) || element < 0 || element >= header.readInt32LE(this.P) || !this.ptr(header, 0)) throw new Error(name + ' is shorter in the game');
        base = this.ptr(header, 0) + element * inner.size;
        if (!list.length) { info = inner; break; }
        struct = inner.struct;
      } else throw new Error('Cannot go inside ' + name);
    }
    return { address: base, info };
  }

  async writeValue(address, info, value) {
    const buf = n => Buffer.alloc(n);
    const floats = list => { const b = buf(list.length * 4); list.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; };
    let data;
    switch (info.type) {
      case 'IntProperty': data = buf(4); data.writeInt32LE(Math.round(value)); break;
      case 'FloatProperty': data = floats([value]); break;
      case 'BoolProperty': {
        const now = (await this.bridge.read(address, 4)).readUInt32LE(0);
        data = buf(4); data.writeUInt32LE((value ? now | info.mask : now & ~info.mask) >>> 0); break;
      }
      case 'ObjectProperty': case 'ClassProperty': case 'ComponentProperty': {
        const target = value ? this.byPath.get(value) : 0;
        if (target === undefined) throw new Error(value + ' is not loaded in the game right now');
        data = buf(this.P);
        if (this.P === 8) data.writeBigUInt64LE(BigInt(target)); else data.writeUInt32LE(target);
        break;
      }
      case 'StructProperty':
        if (!Array.isArray(value)) throw new Error('Unsupported struct value');
        // rotators are whole numbers, colours and vectors are floats
        if (this.name(info.struct) === 'Rotator') { data = buf(12); value.forEach((v, i) => data.writeInt32LE(v | 0, i * 4)); }
        else if (this.name(info.struct) === 'Color') data = Buffer.from([value[2], value[1], value[0], value[3]]);
        else data = floats(value);
        if (data.length !== info.size) throw new Error('Size mismatch for ' + this.name(info.struct));
        break;
      case 'ArrayProperty': {
        // same-length value arrays only (colour lists)
        const inner = this.info(info.inner);
        const header = await this.bridge.read(address, this.P + 4);
        const count = Math.min(header.readInt32LE(this.P), value.length), at = this.ptr(header, 0);
        for (let i = 0; i < count; i++) await this.writeValue(at + i * inner.size, inner, value[i]);
        return;
      }
      default: throw new Error(info.type.replace('Property', '') + ' values cannot be changed while the game runs');
    }
    if (!await this.bridge.write(address, data)) throw new Error('The game refused the write.');
  }

  // The bytes currently behind a property (used to compare two objects).
  async bytes(address, info) {
    if (info.type === 'BoolProperty') return Buffer.from([(await this.bridge.read(address, 4)).readUInt32LE(0) & info.mask ? 1 : 0]);
    if (info.type === 'ArrayProperty') {
      const header = await this.bridge.read(address, this.P + 4);
      const size = header.readInt32LE(this.P) * this.info(info.inner).size, at = this.ptr(header, 0);
      return size > 0 && size < 0x10000 && at ? await this.bridge.read(at, size) : Buffer.alloc(0);
    }
    return this.bridge.read(address, info.size);
  }
  // What to put back later. Object references are kept by name, never as raw
  // pointers: the game may unload and move the object in the meantime.
  async snapshot(address, info) {
    const isRef = t => /^(Object|Class|Component)Property$/.test(t);
    const toPath = (buf, o) => { const a = this.ptr(buf, o); return a ? this.path(a) : ''; };
    const data = await this.bytes(address, info);
    if (info.type === 'BoolProperty') return { value: !!data[0] };
    if (isRef(info.type)) return { value: toPath(data, 0) };
    if (info.type === 'ArrayProperty' && isRef(this.info(info.inner).type)) {
      const step = this.info(info.inner).size;
      return { value: Array.from({ length: data.length / step }, (_, i) => toPath(data, i * step)) };
    }
    return { raw: data, array: info.type === 'ArrayProperty' };
  }
  async putBack(address, info, saved) {
    if ('value' in saved) return this.writeValue(address, info, saved.value);
    let size = saved.raw.length;
    if (saved.array) {
      const header = await this.bridge.read(address, this.P + 4);
      size = Math.min(size, header.readInt32LE(this.P) * this.info(info.inner).size);
      address = this.ptr(header, 0);
      if (!address || size <= 0) return;
    }
    if (!await this.bridge.write(address, saved.raw.subarray(0, size))) throw new Error('The game refused the write.');
  }

  // Still the same object we scanned? Memory is reused when things are destroyed.
  async alive(object) {
    const seen = this.raw.get(object), now = await this.bridge.read(object, OBJ_BYTES);
    if (!seen || !now) return false;
    const { classOff, nameOff, archetypeOff } = this.layout;
    return this.ptr(now, 0) === this.ptr(seen, 0) && this.ptr(now, classOff) === this.ptr(seen, classOff) &&
      this.ptr(now, archetypeOff) === this.ptr(seen, archetypeOff) && now.readInt32LE(nameOff) === seen.readInt32LE(nameOff) &&
      now.readInt32LE(nameOff + 4) === seen.readInt32LE(nameOff + 4);
  }

  // Values we overwrote whose edit no longer exists.
/** Values we overwrote whose edit no longer exists. @param {(object: string, path: Array) => boolean} stillEdited @returns {Array<{object: string, path: Array, restore: true}>} */
  orphans(stillEdited) {
    return [...(this.originals?.values() || [])].filter(o => !stillEdited(o.object, o.path))
      .map(o => ({ object: o.object, path: o.path, restore: true }));
  }

  // Objects in the world that were created from a template.
  instances(template) {
    const arch = a => { const o = this.raw.get(a); return o ? this.ptr(o, this.layout.archetypeOff) : 0; };
    return this.addrs.filter(a => {
      for (let p = arch(a), n = 0; p && n < 6; p = arch(p), n++) if (p === template) return this.cls(a) === this.cls(template);
      return false;
    });
  }

  // changes: [{object: path, path: [...], value}] or {object, path, restore: true}
  async apply(changes, { world = true } = {}) {
    await this.connect();
    await this.refresh();
    const done = [], skipped = [], cache = new Map();
    for (const c of changes) {
      try {
        const template = this.byPath.get(c.object);
        if (!template || !await this.alive(template)) throw new Error('not loaded in the game right now');
        const { address, info } = await this.locate(template, c.path);
        const key = c.object + JSON.stringify(c.path);
        const saved = this.originals.get(key);
        if (c.restore && !saved) continue; // never sent, nothing to undo
        if (!c.restore && !/^(Int|Float|Bool|Object|Class|Component|Struct|Array)Property$/.test(info.type))
          throw new Error(info.type.replace('Property', '') + ' values cannot be changed while the game runs');
        const original = saved || { object: c.object, path: c.path, ...await this.snapshot(address, info) };
        const write = c.restore ? (a, i) => this.putBack(a, i, original) : (a, i) => this.writeValue(a, i, c.value);
        // Only copies that still hold the template's value follow it. Ones with
        // their own value (rolled or upgraded stats) are left alone.
        const before = await this.bytes(address, info);
        if (!c.restore) this.originals.set(key, original);
        await write(address, info);
        let copies = 0;
        if (world) {
          if (!cache.has(template)) cache.set(template, this.instances(template));
          for (const inst of cache.get(template)) {
            try {
              const t = await this.locate(inst, c.path);
              if (!(await this.bytes(t.address, t.info)).equals(before) || !await this.alive(inst)) continue;
              await write(t.address, t.info);
              copies++;
            } catch { /* this copy does not have it */ }
          }
        }
        if (c.restore) this.originals.delete(key);
        done.push({ object: c.object, property: c.path[0][0], copies });
      } catch (e) {
        skipped.push({ object: c.object, property: c.path[0][0], reason: e.message });
      }
    }
    return { done, skipped };
  }
}

module.exports = { Engine, Bridge };
