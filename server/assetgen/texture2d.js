'use strict';
// Texture2D (UE3 v679, Dungeon Defenders) native layout: parse, byte exact serialize, build from RGBA, add to a package.
//
// Layout of a Texture2D export (measured on 64,765 stock exports, see research/assets/02-texture-material.md):
//   int32  head                 (NetIndex slot, kept verbatim; -1 for objects created by us)
//   tagged property list        (SizeX, SizeY, OriginalSizeX/Y, Format, TextureFileCacheName, UpdateGUID, MipTailBaseIdx,
//                                SRGB, UnpackMin[3], CompressionSettings, LODGroup, NeverStream, AddressX/Y ... ... None)
//   FByteBulkData SourceArt     16 byte header {flags, elementCount, sizeOnDisk, offsetInFile} (+ payload if not flagged away).
//                               Stock cooked textures: {0,0,0, offset = file position right after this header}
//   int32  mipCount
//   mipCount x { FByteBulkData (16 byte header + payload inline when flags & 0x21 == 0), int32 SizeX, int32 SizeY }
//   FGuid  TextureFileCacheGuid (16 bytes)
//   int32  0                    (empty trailing array, always 0 in stock data)
//
// Bulk data flags seen: 0x00 inline raw, 0x01 stored in a .tfc file (offset = tfc position), 0x10 LZO compressed, 0x11 both,
// 0x20 unused/empty. OffsetInFile of an inline bulk is the ABSOLUTE position of its payload in the (decompressed) package file,
// so a container that moves or re-lays-out export data must rewrite those fields: serialize({fileOffset}) and fixOffsets() do.

const crypto = require('crypto');
const png = require('./png');
const dxt = require('./dxt');

const BULK_SEPARATE = 0x01, BULK_LZO = 0x10, BULK_UNUSED = 0x20;
const hasInline = f => !(f & (BULK_SEPARATE | BULK_UNUSED));

// per format: block size in pixels, bytes per block, minimum mip dimension as stored by the cooker
const FORMATS = {
  PF_DXT1: { block: 4, bytes: 8, min: 4 },
  PF_DXT3: { block: 4, bytes: 16, min: 4 },
  PF_DXT5: { block: 4, bytes: 16, min: 4 },
  PF_A8R8G8B8: { block: 1, bytes: 4, min: 1 },
  PF_G8: { block: 1, bytes: 1, min: 1 },
  PF_V8U8: { block: 1, bytes: 2, min: 1 },
};

const isPow2 = n => n > 0 && (n & (n - 1)) === 0;
const log2i = n => 31 - Math.clz32(n);

// number of mips the cooker writes: down to 1x1 by the larger side
const mipCountFor = (w, h) => log2i(Math.max(w, h)) + 1;
// stored dimensions of mip `level` (DXT mips never go below 4x4)
function mipDims(fmt, w, h, level) {
  const f = FORMATS[fmt];
  return [Math.max(f.min, w >> level), Math.max(f.min, h >> level)];
}
function mipBytes(fmt, w, h) {
  const f = FORMATS[fmt];
  return Math.max(1, Math.ceil(w / f.block)) * Math.max(1, Math.ceil(h / f.block)) * f.bytes;
}

// ------------------------------------------------------------------ parse / serialize
// pkg: server/mapgen/pkgmodel Pkg. Returns the model; serialize(model) gives the export bytes back.
function parse(pkg, ref) {
  const buf = pkg.data(ref);
  const o = pkg.parseObj(ref);
  if (!o) throw new Error('Texture2D: property list does not parse');
  const e = pkg.exports[ref - 1];
  const propsLen = pkg.writeProps(o.props).length;
  const tailAt = o.head.length + propsLen;           // relative to the export start
  const tail = buf.subarray(tailAt);
  if (tail.length < 40) throw new Error('Texture2D: no native data (class default object?)');
  const base = e.offset >= 0 ? e.offset : null;      // absolute export start (null for objects not placed yet)
  let p = 0;
  const i32 = () => { const v = tail.readInt32LE(p); p += 4; return v; };
  const bulk = () => {
    const b = { flags: i32(), elements: i32(), disk: i32(), offset: i32(), data: null };
    if (hasInline(b.flags)) { if (b.disk < 0 || p + b.disk > tail.length) throw new Error('Texture2D: bulk payload out of range'); b.data = Buffer.from(tail.subarray(p, p + b.disk)); p += b.disk; }
    return b;
  };
  const src = bulk();
  const n = i32();
  if (n < 0 || n > 64) throw new Error('Texture2D: implausible mip count ' + n);
  const mips = [];
  for (let k = 0; k < n; k++) { const b = bulk(); b.w = i32(); b.h = i32(); mips.push(b); }
  const rest = Buffer.from(tail.subarray(p));
  const get = name => { const pr = o.props.find(q => q.name === name && !q.index); return pr; };
  const int = name => { const pr = get(name); return pr ? pr.raw.readInt32LE(0) : undefined; };
  const fmtProp = get('Format');
  const model = {
    head: Buffer.from(o.head), props: o.props, src, mips, rest, base,
    width: int('SizeX'), height: int('SizeY'),
    format: fmtProp ? pkg.fname([fmtProp.raw.readInt32LE(0), fmtProp.raw.readInt32LE(4)]) : 'PF_A8R8G8B8',
    tailAt,
  };
  return model;
}

// Serialize the export body. opts.fileOffset = absolute position of the export's first byte in the final file; when given, the
// offset fields of inline bulk data (and the empty SourceArt) are recomputed, otherwise stored values are kept (round trip).
function serialize(pkg, m, opts = {}) {
  const props = pkg.writeProps(m.props);
  const base = opts.fileOffset;
  const parts = [m.head, props];
  let pos = m.head.length + props.length;   // relative position in the export
  const bulkOut = (b) => {
    const h = Buffer.alloc(16);
    let off = b.offset;
    if (base !== undefined && base !== null && (hasInline(b.flags) || b.flags === 0)) off = base + pos + 16;
    h.writeInt32LE(b.flags, 0); h.writeInt32LE(b.elements, 4); h.writeInt32LE(b.disk, 8); h.writeInt32LE(off, 12);
    parts.push(h); pos += 16;
    if (hasInline(b.flags)) { parts.push(b.data); pos += b.data.length; }
  };
  // the SourceArt bulk: stock = empty with offset pointing right behind its header
  const srcB = m.src;
  {
    const h = Buffer.alloc(16);
    let off = srcB.offset;
    if (base !== undefined && base !== null && !(srcB.flags & BULK_SEPARATE)) off = base + pos + 16;
    h.writeInt32LE(srcB.flags, 0); h.writeInt32LE(srcB.elements, 4); h.writeInt32LE(srcB.disk, 8); h.writeInt32LE(off, 12);
    parts.push(h); pos += 16;
    if (hasInline(srcB.flags)) { parts.push(srcB.data); pos += srcB.data.length; }
  }
  const cnt = Buffer.alloc(4); cnt.writeInt32LE(m.mips.length); parts.push(cnt); pos += 4;
  for (const mip of m.mips) {
    bulkOut(mip);
    const wh = Buffer.alloc(8); wh.writeInt32LE(mip.w, 0); wh.writeInt32LE(mip.h, 4); parts.push(wh); pos += 8;
  }
  parts.push(m.rest);
  return Buffer.concat(parts);
}

// Rewrite inline bulk offsets of every Texture2D export in a finished package buffer (output of Pkg.serialize()).
// Needed because Pkg.serialize() decides where appended exports land. Returns the number of textures patched.
function fixOffsets(buf, Pkg) {
  const pkg = new Pkg(buf);
  let n = 0;
  for (let ref = 1; ref <= pkg.exports.length; ref++) {
    if (pkg.className(ref) !== 'Texture2D') continue;
    const e = pkg.exports[ref - 1];
    const m = parse(pkg, ref);
    const out = serialize(pkg, m, { fileOffset: e.offset });
    if (out.length !== e.size) throw new Error('fixOffsets: size changed for ' + pkg.path(ref));
    if (!out.equals(buf.subarray(e.offset, e.offset + e.size))) { out.copy(buf, e.offset); n++; }
  }
  return n;
}

// Structural checks of one Texture2D export in a loaded package. Returns a list of problems (empty = fine).
function validate(pkg, ref) {
  const bad = [];
  let m;
  try { m = parse(pkg, ref); } catch (e) { return ['parse: ' + e.message]; }
  const e = pkg.exports[ref - 1], f = FORMATS[m.format];
  if (!f) bad.push('format ' + m.format + ' is not one the game ships');
  if (!m.width || !m.height) bad.push('missing SizeX/SizeY');
  if (f && m.mips.length !== 1 && m.mips.length !== mipCountFor(m.width, m.height)) bad.push('mip count ' + m.mips.length + ' for ' + m.width + 'x' + m.height);
  m.mips.forEach((mp, l) => {
    if (f) {
      const [dw, dh] = mipDims(m.format, m.width, m.height, l);
      if (mp.w !== dw || mp.h !== dh) bad.push(`mip ${l} is ${mp.w}x${mp.h}, expected ${dw}x${dh}`);
      if (mp.flags === 0 && (mp.elements !== mipBytes(m.format, mp.w, mp.h) || mp.disk !== mp.elements)) bad.push(`mip ${l} byte count ${mp.elements}/${mp.disk}`);
    }
    if (hasInline(mp.flags) && !(mp.flags & BULK_LZO) && mp.data.length !== mp.disk) bad.push('mip ' + l + ' payload length');
  });
  if (m.rest.length !== 20) bad.push('trailing native data is ' + m.rest.length + ' bytes, stock is 20');
  if (e.offset >= 0) {
    // absolute offsets must point at the payload they describe
    const buf = pkg.buf, tail = e.offset + m.tailAt;
    if (m.src.offset !== tail + 16) bad.push('SourceArt offset');
    const out = serialize(pkg, m, { fileOffset: e.offset });
    if (!out.equals(buf.subarray(e.offset, e.offset + e.size))) bad.push('stored bulk offsets differ from the real positions');
  }
  return bad;
}

// ------------------------------------------------------------------ pixels
function mipPixels(m, level) {
  const mip = m.mips[level];
  if (!mip.data) return null;                       // lives in a .tfc file
  let data = mip.data;
  if (mip.flags & BULK_LZO) return null;            // compressed inline: not needed for our own textures
  return dxt.decode(m.format, data, mip.w, mip.h);
}

// ------------------------------------------------------------------ image operations
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
const srgbToLin = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; srgbToLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const linToSrgb = v => { v = v < 0 ? 0 : v > 1 ? 1 : v; return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); };

const KERNELS = {
  box: { r: 0.5, f: x => (x >= -0.5 && x < 0.5 ? 1 : 0) },
  triangle: { r: 1, f: x => Math.max(0, 1 - Math.abs(x)) },
  lanczos: { r: 3, f: x => { x = Math.abs(x); if (x < 1e-8) return 1; if (x >= 3) return 0; const px = Math.PI * x; return 3 * Math.sin(px) * Math.sin(px / 3) / (px * px); } },
};

// Separable resample of straight-alpha RGBA. Colour is weighted by alpha so transparent texels do not bleed black.
// opts: filter 'box'|'triangle'|'lanczos', linear (filter in linear light, default false), wrap (tiling edges, default false)
function resize(img, nw, nh, opts = {}) {
  const k = KERNELS[opts.filter || 'lanczos'];
  const linear = !!opts.linear, wrap = !!opts.wrap;
  const { width: w, height: h } = img;
  if (nw === w && nh === h) return { width: w, height: h, rgba: Buffer.from(img.rgba) };
  // float working copy: premultiplied (by alpha) colour, alpha
  const src = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = img.rgba[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) { const v = linear ? srgbToLin[img.rgba[i * 4 + c]] : img.rgba[i * 4 + c] / 255; src[i * 4 + c] = v * a; }
    src[i * 4 + 3] = a;
  }
  const pass = (inp, iw, ih, ow, oh, horiz) => {
    const out = new Float32Array(ow * oh * 4);
    const n = horiz ? ow : oh, srcN = horiz ? iw : ih, scale = srcN / n;
    const fscale = Math.max(1, scale), rad = k.r * fscale;
    for (let o = 0; o < n; o++) {
      const centre = (o + 0.5) * scale;
      const lo = Math.floor(centre - rad), hi = Math.ceil(centre + rad);
      const wts = [], idxs = []; let sum = 0;
      for (let s = lo; s < hi; s++) {
        const wt = k.f((s + 0.5 - centre) / fscale);
        if (!wt) continue;
        let si = s;
        if (wrap) si = ((s % srcN) + srcN) % srcN; else si = Math.min(srcN - 1, Math.max(0, s));
        wts.push(wt); idxs.push(si); sum += wt;
      }
      for (let j = 0; j < (horiz ? ih : iw); j++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let t = 0; t < wts.length; t++) {
          const q = (horiz ? j * iw + idxs[t] : idxs[t] * iw + j) * 4, wt = wts[t] / sum;
          r += inp[q] * wt; g += inp[q + 1] * wt; b += inp[q + 2] * wt; a += inp[q + 3] * wt;
        }
        const qo = (horiz ? j * ow + o : o * ow + j) * 4;
        out[qo] = r; out[qo + 1] = g; out[qo + 2] = b; out[qo + 3] = a;
      }
    }
    return out;
  };
  const tmp = pass(src, w, h, nw, h, true);
  const fin = pass(tmp, nw, h, nw, nh, false);
  const rgba = Buffer.alloc(nw * nh * 4);
  for (let i = 0; i < nw * nh; i++) {
    const a = Math.min(1, Math.max(0, fin[i * 4 + 3]));
    for (let c = 0; c < 3; c++) {
      let v = a > 1e-6 ? fin[i * 4 + c] / a : 0;
      rgba[i * 4 + c] = clamp8(linear ? linToSrgb(v) : v * 255);
    }
    rgba[i * 4 + 3] = clamp8(a * 255);
  }
  return { width: nw, height: nh, rgba };
}

// Full mip chain: level 0 first. filter 'box' halves with exact 2x2 averages, 'lanczos' resamples each level from level 0.
function buildMips(img, count, opts = {}) {
  const levels = [img];
  const filter = opts.filter || 'box';
  for (let l = 1; l < count; l++) {
    const w = Math.max(1, img.width >> l), h = Math.max(1, img.height >> l);
    // box: successive halvings (each level from the previous one), others: from the base image
    levels.push(filter === 'box' ? resize(levels[l - 1], w, h, { filter: 'box', linear: opts.linear, wrap: opts.wrap })
      : resize(img, w, h, { filter, linear: opts.linear, wrap: opts.wrap }));
  }
  return levels;
}

// Make an image power-of-two. mode: 'stretch' (resample to the nearest pow2, default), 'down' (next lower), 'up' (next higher)
function toPow2(img, mode = 'stretch', maxSize = 2048, opts = {}) {
  const pick = (n) => {
    if (isPow2(n)) return Math.min(n, maxSize);
    const lo = 1 << log2i(n), hi = lo * 2;
    const v = mode === 'down' ? lo : mode === 'up' ? hi : (n - lo < hi - n ? lo : hi);
    return Math.min(v, maxSize);
  };
  const w = pick(img.width), h = pick(img.height);
  if (w === img.width && h === img.height) return img;
  return resize(img, w, h, { filter: opts.filter || 'lanczos', linear: opts.linear });
}

// ------------------------------------------------------------------ build
// image: {width, height, rgba} (or a PNG Buffer). opts:
//   format      'PF_DXT1' | 'PF_DXT5' | 'PF_A8R8G8B8' | 'PF_G8' | 'PF_V8U8'   (default: DXT5 when the image has real alpha, else DXT1)
//   srgb        default true for colour textures; false for normal maps / masks
//   mips        false = single level; default full chain
//   mipFilter   'box' (default) | 'triangle' | 'lanczos'
//   npot        'stretch' | 'down' | 'up'   how a non power-of-two image is made power-of-two (default 'stretch')
//   maxSize     default 2048
//   wrap        tiling image: mips filter across the edges (default true)
//   weights     colour error weights for the DXT encoder
// Returns a model without a package (see addToPackage).
function build(image, opts = {}) {
  if (Buffer.isBuffer(image)) image = png.decode(image);
  let img = { width: image.width, height: image.height, rgba: image.rgba };
  const origW = img.width, origH = img.height;
  img = toPow2(img, opts.npot || 'stretch', opts.maxSize || 2048, { filter: opts.resizeFilter, linear: opts.linearFilter });
  let hasAlpha = false;
  for (let i = 3; i < img.rgba.length; i += 4) if (img.rgba[i] !== 255) { hasAlpha = true; break; }
  const format = opts.format || (hasAlpha ? 'PF_DXT5' : 'PF_DXT1');
  if (!FORMATS[format]) throw new Error('unsupported format ' + format);
  const f = FORMATS[format];
  if (f.block === 4 && (img.width < 4 || img.height < 4)) img = resize(img, Math.max(4, img.width), Math.max(4, img.height), { filter: 'box' });
  const count = opts.mips === false ? 1 : mipCountFor(img.width, img.height);
  const levels = buildMips(img, count, { filter: opts.mipFilter || 'box', linear: opts.linearFilter, wrap: opts.wrap !== false });
  const mips = [];
  for (let l = 0; l < count; l++) {
    const [w, h] = mipDims(format, img.width, img.height, l);
    // for sizes the cooker clamps (DXT below 4) the level is encoded from an image padded by border repetition
    let lv = levels[l];
    if (lv.width !== w || lv.height !== h) lv = resize(lv, w, h, { filter: 'box' });
    const data = dxt.encode(format, lv.rgba, w, h, { weights: opts.weights });
    if (data.length !== mipBytes(format, w, h)) throw new Error('internal: mip size mismatch');
    mips.push({ flags: 0, elements: data.length, disk: data.length, offset: 0, data, w, h });
  }
  return {
    width: img.width, height: img.height, originalWidth: origW, originalHeight: origH, format, mips, hasAlpha,
    srgb: opts.srgb !== undefined ? !!opts.srgb : true, opts,
  };
}

// ------------------------------------------------------------------ add to a package (mapgen/pkgmodel Pkg)
const TEX_FLAGS = 0x000F000400000000n;     // Public | Standalone | Transactional.. as the stock Texture2D exports (ForcedExport = 1)

// 16 random bytes, or reproducible ones when opts.seed is set (builds are then byte for byte repeatable)
function guidFor(opts, label) {
  return opts && opts.seed !== undefined ? crypto.createHash('md5').update(String(opts.seed) + '|' + label).digest() : crypto.randomBytes(16);
}

function prop(pkg, name, type, raw, sub) { return pkg.mkProp(name, type, raw, sub); }
const i32b = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const f32b = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };

// Create the export. opts: outer (package export ref, required), name, and everything build() takes plus
//   lodGroup 'TEXTUREGROUP_World' etc (default none -> engine default), compression 'TC_Default'|'TC_Normalmap'|..., neverStream (default true),
//   addressX / addressY 'TA_Wrap'|'TA_Clamp'|'TA_Mirror', unpackMin (normal maps)
// Returns the export ref. After pkg.serialize() call fixOffsets(buffer, Pkg).
// Presets that mirror the property sets of stock textures of the same purpose (measured in Startup_INT / UDKGame, see research doc).
const PRESETS = {
  color: {},
  normal: { format: 'PF_V8U8', srgb: false, compression: 'TC_NormalmapUncompressed', lodGroup: 'TEXTUREGROUP_WorldNormalMap', unpackMin: -1 },
  grey: { format: 'PF_G8', srgb: false, compression: 'TC_Grayscale' },
  ui: { mips: false, addressX: 'TA_Clamp', addressY: 'TA_Clamp', lodGroup: 'TEXTUREGROUP_UI', noMipmaps: true },
};

function addToPackage(pkg, image, opts) {
  if (opts && opts.kind) {
    if (!PRESETS[opts.kind]) throw new Error('unknown texture kind ' + opts.kind + ' (have: ' + Object.keys(PRESETS).join(', ') + ')');
    opts = Object.assign({}, PRESETS[opts.kind], opts);
  }
  const m = image && image.mips && image.format ? image : build(image, opts);
  const imp = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'Texture2D', pkg: 'Core', cls: 'Class' }]);
  const enumProp = (name, enumName, value) => {
    const p = prop(pkg, name, 'ByteProperty', pkg.nameBytes(value), enumName);
    return p;
  };
  const props = [
    prop(pkg, 'SizeX', 'IntProperty', i32b(m.width)),
    prop(pkg, 'SizeY', 'IntProperty', i32b(m.height)),
    prop(pkg, 'OriginalSizeX', 'IntProperty', i32b(m.originalWidth)),
    prop(pkg, 'OriginalSizeY', 'IntProperty', i32b(m.originalHeight)),
    enumProp('Format', 'EPixelFormat', m.format),
    prop(pkg, 'UpdateGUID', 'StructProperty', guidFor(opts, opts.name + ':update'), 'Guid'),
    prop(pkg, 'MipTailBaseIdx', 'IntProperty', i32b(m.mips.length - 1)),
  ];
  const srgb = opts && opts.srgb !== undefined ? !!opts.srgb : m.srgb;
  if (!srgb) props.push(prop(pkg, 'SRGB', 'BoolProperty', Buffer.from([0])));
  if (opts && opts.unpackMin !== undefined) for (let k = 0; k < 3; k++) { const p = prop(pkg, 'UnpackMin', 'FloatProperty', f32b(opts.unpackMin)); p.index = k; props.push(p); }
  if (opts && opts.compression) props.push(enumProp('CompressionSettings', 'TextureCompressionSettings', opts.compression));
  if (opts && opts.lodGroup) props.push(enumProp('LODGroup', 'TextureGroup', opts.lodGroup));
  if (opts && opts.noMipmaps) props.push(prop(pkg, 'CompressionNoMipmaps', 'BoolProperty', Buffer.from([1])));
  if (!opts || opts.neverStream !== false) props.push(prop(pkg, 'NeverStream', 'BoolProperty', Buffer.from([1])));
  if (opts && opts.addressX) props.push(enumProp('AddressX', 'TextureAddress', opts.addressX));
  if (opts && opts.addressY) props.push(enumProp('AddressY', 'TextureAddress', opts.addressY));
  const model = {
    head: i32b(-1), props, base: null,
    src: { flags: 0, elements: 0, disk: 0, offset: 0, data: Buffer.alloc(0) },
    mips: m.mips, rest: Buffer.concat([guidFor(opts, opts.name + ":tfc"), Buffer.alloc(4)]),
  };
  const data = serialize(pkg, model);
  const ref = pkg.addExport({
    cls: imp, sup: 0, outer: opts.outer, name: pkg.nameRef(opts.name), arch: 0, flags: TEX_FLAGS, eflags: 1, nets: [], guid: Buffer.alloc(16), pflags: 0,
  }, data);
  return ref;
}

module.exports = {
  FORMATS, BULK_SEPARATE, BULK_LZO, BULK_UNUSED, hasInline, mipCountFor, mipDims, mipBytes, isPow2,
  parse, serialize, fixOffsets, validate, mipPixels, guidFor,
  resize, buildMips, toPow2, build, addToPackage, TEX_FLAGS, PRESETS,
};
