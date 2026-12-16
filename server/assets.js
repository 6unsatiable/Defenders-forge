'use strict';
// Textures -> PNG and meshes -> plain geometry, straight from the package.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chunked } = require('./upk');
const { decode } = require('./values');

function png(w, h, rgba) {
  const crc = b => { const o = Buffer.alloc(4); o.writeUInt32BE(zlib.crc32(b) >>> 0); return o; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([len, body, crc(body)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}

function dxt(src, w, h, fmt) {
  const out = Buffer.alloc(w * h * 4);
  const bs = fmt === 'PF_DXT1' ? 8 : 16;
  const col = c => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
  let p = 0;
  for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4, p += bs) {
    if (p + bs > src.length) return out;
    const cp = bs === 16 ? p + 8 : p;
    const c0 = src.readUInt16LE(cp), c1 = src.readUInt16LE(cp + 2), bits = src.readUInt32LE(cp + 4);
    const a = col(c0), b = col(c1);
    const four = c0 > c1 || bs === 16;
    const pal = [[...a, 255], [...b, 255],
      four ? [0, 1, 2].map(i => (2 * a[i] + b[i]) / 3).concat(255) : [0, 1, 2].map(i => (a[i] + b[i]) / 2).concat(255),
      four ? [0, 1, 2].map(i => (a[i] + 2 * b[i]) / 3).concat(255) : [0, 0, 0, 0]];
    let alpha, abits;
    if (fmt === 'PF_DXT5') {
      const x = src[p], y = src[p + 1];
      alpha = [x, y];
      if (x > y) for (let i = 1; i < 7; i++) alpha.push(((7 - i) * x + i * y) / 7);
      else { for (let i = 1; i < 5; i++) alpha.push(((5 - i) * x + i * y) / 5); alpha.push(0, 255); }
      abits = src.readUIntLE(p + 2, 6);
    }
    for (let i = 0; i < 16; i++) {
      const x = bx + (i & 3), y = by + (i >> 2);
      if (x >= w || y >= h) continue;
      const c = pal[(bits >>> (2 * i)) & 3];
      let al = c[3];
      if (fmt === 'PF_DXT5') al = alpha[Math.floor(abits / 2 ** (3 * i)) % 8];
      else if (fmt === 'PF_DXT3') al = ((src[p + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17;
      const o = (y * w + x) * 4;
      out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = al;
    }
  }
  return out;
}

/**
 * Reads textures, icons, materials and meshes out of a package (and the texture packages next to it) for the editor's previews.
 * Results are cached per object.
 */
class Assets {
/** @param {import('./upk').Package} pkg @param {string} cookedDir folder holding the other cooked packages (textures) */
  constructor(pkg, cookedDir) {
    this.pkg = pkg; this.dir = cookedDir; this.cache = new Map();
  }
/** Properties of an object including those inherited from its archetypes. @returns {Map<string, object>} keyed 'Name#index' */
  props(ref) {
    const map = new Map();
    const seen = new Set();
    // own properties first, then whatever the archetype chain provides
    while (ref > 0 && !seen.has(ref)) {
      seen.add(ref);
      const x = this.pkg.parseExport(ref);
      if (x) for (const p of x.props) { const k = p.name + '#' + p.index; if (!map.has(k)) map.set(k, p); }
      ref = this.pkg.exports[ref - 1].arch;
    }
    return map;
  }
  value(map, name) { const p = map.get(name + '#0'); return p ? decode(this.pkg, p) : null; }

/** A Texture2D as PNG bytes (shrunk to maxSize), or null when it cannot be read. @returns {Buffer|null} */
  texture(ref, maxSize = 512) {
    const t = this.pixels(ref, maxSize);
    return t ? png(t.w, t.h, t.rgba) : null;
  }

  // Icon as the game composes it: base art plus the two colour layers.
/** Item icon as PNG bytes. @param {number} material @param {number[][]} colors two RGB triples for the colour layers @returns {Buffer|null} */
  icon(material, colors) {
    const list = this.materialTextures(material);
    const base = list.find(t => t.param === 'EquipmentIcon');
    const art = this.pixels(base ? base.ref : this.diffuse(material), 128);
    if (!art) return null;
    const layer = list.find(t => t.param === 'EquipmentIconColorLayers');
    const mask = layer && this.pixels(layer.ref, 128);
    const out = Buffer.from(art.rgba);
    if (base && mask && mask.w === art.w && mask.h === art.h)
      for (let i = 0; i < out.length; i += 4) for (let k = 0; k < 3; k++)
        out[i + k] = Math.min(255, out[i + k] + 1.6 * (mask.rgba[i] * colors[0][k] + mask.rgba[i + 1] * colors[1][k]));
    return png(art.w, art.h, out);
  }

  pixels(ref, maxSize) {
    const key = 'T' + ref + ':' + maxSize;
    if (this.cache.has(key)) return this.cache.get(key);
    const x = this.pkg.parseExport(ref);
    if (!x) return null;
    const get = n => { const p = x.props.find(q => q.name === n); return p ? decode(this.pkg, p).value : undefined; };
    const fmt = get('Format'), tfc = get('TextureFileCacheName');
    const e = this.pkg.exports[ref - 1], d = this.pkg.d;
    let p = e.offset + e.size - x.tail.length;
    // source art bulk header, then the mip array
    p += 16 + (d.readInt32LE(p) & 0x21 ? 0 : Math.max(0, d.readInt32LE(p + 8)));
    const count = d.readInt32LE(p); p += 4;
    let result = null;
    for (let i = 0; i < count && !result; i++) {
      const flags = d.readInt32LE(p), elements = d.readInt32LE(p + 4), disk = d.readInt32LE(p + 8), off = d.readInt32LE(p + 12);
      p += 16;
      const inline = !(flags & 0x21);
      const dataAt = p;
      if (inline) p += disk;
      const w = d.readInt32LE(p), h = d.readInt32LE(p + 4); p += 8;
      if (Math.max(w, h) > maxSize && i < count - 1) continue;
      if (flags & 0x20 || elements <= 0) continue;
      let data;
      if (inline) data = d.subarray(dataAt, dataAt + disk);
      else {
        const file = path.join(this.dir, tfc + '.tfc');
        if (!fs.existsSync(file)) continue;
        const fd = fs.openSync(file, 'r');
        data = Buffer.alloc(disk);
        fs.readSync(fd, data, 0, disk, off);
        fs.closeSync(fd);
      }
      if (flags & 0x10) { const u = Buffer.alloc(elements); chunked(data, 0, u, 0); data = u; }
      let rgba;
      if (/PF_DXT/.test(fmt)) rgba = dxt(data, w, h, fmt);
      else if (fmt === 'PF_A8R8G8B8') {
        rgba = Buffer.from(data.subarray(0, w * h * 4));
        for (let k = 0; k < rgba.length; k += 4) { const t = rgba[k]; rgba[k] = rgba[k + 2]; rgba[k + 2] = t; }
      } else if (fmt === 'PF_G8') {
        rgba = Buffer.alloc(w * h * 4);
        for (let k = 0; k < w * h; k++) rgba.fill(data[k], k * 4, k * 4 + 3), rgba[k * 4 + 3] = 255;
      } else break;
      result = { w, h, rgba };
    }
    this.cache.set(key, result);
    return result;
  }

  // All textures a material uses, with their parameter names.
  materialTextures(ref, depth = 0) {
    if (ref <= 0 || depth > 6) return [];
    const pkg = this.pkg, cls = pkg.className(ref), out = [];
    const map = this.props(ref);
    if (cls.startsWith('MaterialInstance')) {
      const list = this.value(map, 'TextureParameterValues');
      if (list && list.kind === 'structs') for (const item of list.items) {
        const n = item.find(p => p.name === 'ParameterName'), v = item.find(p => p.name === 'ParameterValue');
        if (v && v.raw.readInt32LE(0) > 0) out.push({ param: n ? decode(pkg, n).value : '', ref: v.raw.readInt32LE(0) });
      }
      const parent = this.value(map, 'Parent');
      if (parent) for (const t of this.materialTextures(parent.ref, depth + 1))
        if (!out.some(o => o.param === t.param && t.param)) out.push(t);
    } else {
      if (!this.expressions) {
        this.expressions = new Map();
        pkg.exports.forEach((e, i) => {
          if (!pkg.className(i + 1).startsWith('MaterialExpressionTexture')) return;
          if (!this.expressions.has(e.outer)) this.expressions.set(e.outer, []);
          this.expressions.get(e.outer).push(i + 1);
        });
      }
      for (const x of this.expressions.get(ref) || []) {
        const m = this.props(x), t = this.value(m, 'Texture'), n = this.value(m, 'ParameterName');
        if (t && t.ref > 0) out.push({ param: n ? n.value : '', ref: t.ref });
      }
    }
    return out.filter(t => pkg.className(t.ref) === 'Texture2D');
  }

  diffuse(material) {
    const list = this.materialTextures(material);
    const score = t => {
      const s = (t.param + ' ' + this.pkg.name(t.ref)).toLowerCase();
      let n = 0;
      if (t.param.toLowerCase() === 'color map') n += 30;
      if (/cloud/.test(s)) n -= 20;
      if (/diff|albedo|(_|\b)d(\b|$)|_dif|color$|_c$/.test(s)) n += 10;
      if (/norm|_n\b|_n$|spec|_s$|mask|emiss|_e$|noise|cube|_m$/.test(s)) n -= 8;
      return n;
    };
    return list.sort((a, b) => score(b) - score(a))[0]?.ref || 0;
  }

  // ---- meshes ----
  skeletal(ref) {
    const e = this.pkg.exports[ref - 1], x = this.pkg.parseExport(ref);
    const b = this.pkg.d.subarray(e.offset + e.size - x.tail.length, e.offset + e.size);
    const i32 = o => b.readInt32LE(o);
    const materials = [];
    const nm = i32(28);
    if (nm >= 0 && nm < 64) for (let i = 0; i < nm; i++) materials.push(i32(32 + i * 4));
    // GPU vertex buffer: fullUV, packedPos, extension, origin, stride, count, vertices
    for (let o = 32; o + 44 < b.length; o++) {
      const full = i32(o), packed = i32(o + 4);
      if (full >>> 0 > 1 || packed >>> 0 > 1) continue;
      const stride = i32(o + 32), n = i32(o + 36);
      const uvSize = full ? 8 : 4;
      // PC builds store plain float positions even when the packed flag is set
      if (stride < 28 + uvSize || stride > 28 + 4 * uvSize || (stride - 28) % uvSize) continue;
      if (n < 3 || n > 200000 || o + 40 + n * stride > b.length) continue;
      if (![0, 1, 2].every(k => Number.isFinite(b.readFloatLE(o + 8 + k * 4)))) continue;
      const pos = [], nrm = [], uv = [];
      for (let v = 0, p = o + 40; v < n; v++, p += stride) {
        for (let k = 0; k < 3; k++) nrm.push(b[p + 4 + k] / 127.5 - 1);
        for (let k = 0; k < 3; k++) pos.push(b.readFloatLE(p + 16 + k * 4));
        if (full) uv.push(b.readFloatLE(p + 28), b.readFloatLE(p + 32));
        else uv.push(half(b.readUInt16LE(p + 28)), half(b.readUInt16LE(p + 30)));
      }
      if (!pos.every(c => Math.abs(c) < 1e5)) continue;
      const idx = this.findIndices(b, 32, o, n);
      if (!idx) continue;
      orient(b, 32 + materials.length * 4, pos, nrm);
      return { pos, nrm, uv, idx: idx.list, sections: this.findSections(b, 32, idx), materials };
    }
    return null;
  }

  findIndices(b, from, to, nverts) {
    let best = null;
    for (let o = from; o + 8 < to; o++) {
      const s = b.readInt32LE(o);
      if (s !== 2 && s !== 4) continue;
      const n = b.readInt32LE(o + 4);
      if (n < 3 || n % 3 || o + 8 + n * s > b.length || (best && n <= best.list.length)) continue;
      const list = new Array(n);
      let max = 0, k = 0;
      for (; k < n; k++) {
        const v = s === 2 ? b.readUInt16LE(o + 8 + k * 2) : b.readUInt32LE(o + 8 + k * 4);
        if (v >= nverts) break;
        list[k] = v; if (v > max) max = v;
      }
      if (k === n && max >= nverts * 0.9 - 1) best = { list, at: o };
    }
    return best;
  }

  // Sections tile the index buffer: (material u16, chunk u16, first i32, tris i32|u16, ...)
  findSections(b, from, idx) {
    const total = idx.list.length;
    for (let o = from; o < idx.at - 12; o++) {
      const count = b.readInt32LE(o);
      if (count < 1 || count > 32) continue;
      for (const [size, wide] of [[13, true], [12, true], [11, false], [10, false], [9, false]]) {
        let p = o + 4, base = 0;
        const out = [];
        for (let i = 0; i < count && p + size <= b.length; i++, p += size) {
          const mat = b.readUInt16LE(p), first = b.readUInt32LE(p + 4);
          const tris = wide ? b.readUInt32LE(p + 8) : b.readUInt16LE(p + 8);
          if (first !== base || !tris || mat > 63) break;
          out.push({ material: mat, first, count: tris * 3 });
          base += tris * 3;
        }
        if (out.length === count && base === total) return out;
      }
    }
    return [{ material: 0, first: 0, count: total }];
  }

  static_(ref) {
    const e = this.pkg.exports[ref - 1], x = this.pkg.parseExport(ref);
    const b = this.pkg.d.subarray(e.offset + e.size - x.tail.length, e.offset + e.size);
    const i32 = o => b.readInt32LE(o);
    for (let o = 0; o + 16 < b.length; o++) {
      // position buffer: stride 12, count, bulk(12, count)
      if (i32(o) !== 12 || i32(o + 8) !== 12) continue;
      const n = i32(o + 4);
      if (n < 3 || n > 200000 || i32(o + 12) !== n || o + 16 + n * 12 > b.length) continue;
      const pos = [];
      for (let k = 0; k < n * 3; k++) pos.push(b.readFloatLE(o + 16 + k * 4));
      let p = o + 16 + n * 12;
      // vertex buffer: uvSets, stride, count, fullUV, bulk(stride, count)
      const uvs = i32(p), stride = i32(p + 4), full = i32(p + 12);
      if (i32(p + 8) !== n || i32(p + 16) !== stride || i32(p + 20) !== n || uvs < 1 || uvs > 8) continue;
      p += 24;
      const nrm = [], uv = [];
      for (let v = 0; v < n; v++, p += stride) {
        for (let k = 0; k < 3; k++) nrm.push(b[p + 4 + k] / 127.5 - 1);
        if (full) uv.push(b.readFloatLE(p + 8), b.readFloatLE(p + 12));
        else uv.push(half(b.readUInt16LE(p + 8)), half(b.readUInt16LE(p + 10)));
      }
      const idx = this.findIndices(b, p, b.length - 8, n);
      if (!idx) continue;
      // static mesh elements are not located; use the first material referenced
      const materials = [];
      for (let q = 0; q < o && !materials.length; q += 1) {
        const r = i32(q);
        if (r > 0 && r <= this.pkg.exports.length && /^Material(InstanceConstant)?$/.test(this.pkg.className(r))) materials.push(r);
      }
      return { pos, nrm, uv, idx: idx.list, sections: [{ material: 0, first: 0, count: idx.list.length }], materials };
    }
    return null;
  }

/** Static or skeletal mesh as JSON-able vertex / index data for the viewer, or null when unreadable. @param {number} ref @param {number[]} [overrides] material refs */
  mesh(ref, overrides = []) {
    const cls = this.pkg.className(ref);
    const key = 'M' + ref;
    if (!this.cache.has(key)) {
      let m = null;
      try { m = cls === 'SkeletalMesh' ? this.skeletal(ref) : cls === 'StaticMesh' ? this.static_(ref) : null; }
      catch (err) { console.warn('mesh', this.pkg.path(ref), err.message); }
      this.cache.set(key, m);
    }
    const m = this.cache.get(key);
    if (!m) return null;
    const textures = m.sections.map(s => this.diffuse(overrides[s.material] || m.materials[s.material] || m.materials[0] || 0));
    const masks = m.sections.map(s => {
      const mat = overrides[s.material] || m.materials[s.material] || m.materials[0] || 0;
      const list = this.materialTextures(mat);
      return (list.find(t => /colorize/i.test(t.param)) ||
        list.find(t => /mask|merge|colorlayer/i.test(t.param + ' ' + this.pkg.name(t.ref)) && !/opacity|emis|spec|accessory|cloud/i.test(t.param + ' ' + this.pkg.name(t.ref))))?.ref || 0;
    });
    const materials = m.sections.map(s => overrides[s.material] || m.materials[s.material] || m.materials[0] || 0);
    return { ...m, name: this.pkg.path(ref), textures, masks, materials };
  }
}

// FSkeletalMesh Origin (vector) and RotOrigin (rotator) follow the material list.
function orient(b, at, pos, nrm) {
  const origin = [0, 1, 2].map(k => b.readFloatLE(at + k * 4));
  const [p, y, r] = [0, 1, 2].map(k => b.readInt32LE(at + 12 + k * 4) * Math.PI / 32768);
  const sp = Math.sin(p), cp = Math.cos(p), sy = Math.sin(y), cy = Math.cos(y), sr = Math.sin(r), cr = Math.cos(r);
  const m = [
    [cp * cy, cp * sy, sp],
    [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp],
    [-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp],
  ];
  const turn = (list, shift) => {
    for (let i = 0; i < list.length; i += 3) {
      const v = [0, 1, 2].map(k => list[i + k] - (shift ? shift[k] : 0));
      for (let k = 0; k < 3; k++) list[i + k] = v[0] * m[0][k] + v[1] * m[1][k] + v[2] * m[2][k];
    }
  };
  turn(pos, origin); turn(nrm);
}

function half(h) {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return 0;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}

module.exports = { Assets };
