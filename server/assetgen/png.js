'use strict';
// PNG decoder / encoder (Node zlib only). decode() returns {width, height, rgba} (8 bit RGBA, straight alpha) for every
// legal PNG: colour types 0 (grey), 2 (RGB), 3 (palette), 4 (grey+alpha), 6 (RGBA); bit depths 1, 2, 4, 8, 16; Adam7 interlace;
// tRNS transparency (palette alphas and the single transparent grey/RGB key); all five scanline filters.
// 16 bit samples are reduced to 8 bit with rounding (v * 255 / 65535). Gamma / ICC chunks are ignored (sRGB is assumed,
// the caller decides the SRGB flag of the texture).
const zlib = require('zlib');

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const MAX_DIM = 16384, MAX_PIXELS = 64 * 1024 * 1024;
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

let crcTable = null;
function crc32(buf) {
  if (zlib.crc32) return zlib.crc32(buf) >>> 0;
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// undo the scanline filters of one (sub)image; returns raw rows without filter bytes
function unfilter(data, at, rowBytes, rows, bpp) {
  const out = Buffer.alloc(rowBytes * rows);
  for (let y = 0; y < rows; y++) {
    const ft = data[at++];
    const o = y * rowBytes, up = o - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const v = data[at + x];
      const a = x >= bpp ? out[o + x - bpp] : 0;
      const b = y ? out[up + x] : 0;
      const c = x >= bpp && y ? out[up + x - bpp] : 0;
      let r;
      switch (ft) {
        case 0: r = v; break;
        case 1: r = v + a; break;
        case 2: r = v + b; break;
        case 3: r = v + ((a + b) >> 1); break;
        case 4: r = v + paeth(a, b, c); break;
        default: throw new Error('PNG: bad filter type ' + ft);
      }
      out[o + x] = r & 255;
    }
    at += rowBytes;
  }
  return { raw: out, next: at };
}

function decode(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error('PNG: bad signature');
  let p = 8, hdr = null, plte = null, trns = null;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
    if (p + 12 + len > buf.length) throw new Error('PNG: truncated chunk ' + type);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (buf.readUInt32BE(p + 8 + len) !== crc32(buf.subarray(p + 4, p + 8 + len))) throw new Error('PNG: CRC error in ' + type);
    if (type === 'IHDR') hdr = { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], ct: body[9], interlace: body[12], comp: body[10], filt: body[11] };
    else if (type === 'PLTE') plte = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!hdr) throw new Error('PNG: no IHDR');
  if (!(hdr.ct in CHANNELS) || !DEPTHS[hdr.ct].includes(hdr.depth)) throw new Error(`PNG: illegal colour type ${hdr.ct} / depth ${hdr.depth}`);
  if (hdr.comp || hdr.filt || hdr.interlace > 1) throw new Error('PNG: unsupported compression/filter/interlace method');
  if (hdr.ct === 3 && !plte) throw new Error('PNG: palette image without PLTE');
  if (!hdr.w || !hdr.h) throw new Error('PNG: zero size');
  const { w, h, depth, ct } = hdr;
  // resource limits: checked BEFORE anything is allocated (a 3 MB file can claim 4 billion pixels or inflate to gigabytes)
  if (w > MAX_DIM || h > MAX_DIM || w * h > MAX_PIXELS) throw new Error(`PNG: ${w}x${h} is too large (limit ${MAX_DIM} per side, ${MAX_PIXELS / 1e6} megapixels)`);
  const ch = CHANNELS[ct], bitsPP = ch * depth, bpp = Math.max(1, bitsPP >> 3);
  const maxInflated = Math.ceil(w * bitsPP / 8) * h + h * 2 + 7 * (h + 1) + 64 + (hdr.interlace ? 7 * h + 4096 : 0);
  let data;
  try { data = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: maxInflated + 1024 }); }
  catch (e) { throw new Error(/larger than|maxOutputLength|Cannot create a Buffer/i.test(e.message) ? 'PNG: the compressed data inflates to more than the header allows (decompression bomb?)' : 'PNG: ' + e.message); }
  const rgba = Buffer.alloc(w * h * 4);
  // the transparent colour key of grey / RGB images
  const key = trns && ct === 0 && trns.length >= 2 ? [trns.readUInt16BE(0)]
    : trns && ct === 2 && trns.length >= 6 ? [trns.readUInt16BE(0), trns.readUInt16BE(2), trns.readUInt16BE(4)] : null;
  const maxv = (1 << depth) - 1;
  const to8 = (v) => depth === 8 ? v : depth === 16 ? Math.round(v * 255 / 65535) : Math.round(v * 255 / maxv);

  const sample = (raw, rowOff, x, c) => {   // sample c of pixel x as an integer in [0, 2^depth)
    if (depth === 8) return raw[rowOff + x * ch + c];
    if (depth === 16) return (raw[rowOff + (x * ch + c) * 2] << 8) | raw[rowOff + (x * ch + c) * 2 + 1];
    const bit = (x * ch + c) * depth;
    return (raw[rowOff + (bit >> 3)] >> (8 - depth - (bit & 7))) & maxv;
  };
  const put = (raw, rowOff, x, dx, dy) => {
    const o = (dy * w + dx) * 4;
    if (ct === 3) {
      const i = sample(raw, rowOff, x, 0);
      rgba[o] = plte[i * 3]; rgba[o + 1] = plte[i * 3 + 1]; rgba[o + 2] = plte[i * 3 + 2];
      rgba[o + 3] = trns && i < trns.length ? trns[i] : 255;
    } else if (ct === 0 || ct === 4) {
      const g = sample(raw, rowOff, x, 0), g8 = to8(g);
      rgba[o] = rgba[o + 1] = rgba[o + 2] = g8;
      rgba[o + 3] = ct === 4 ? to8(sample(raw, rowOff, x, 1)) : key && key[0] === g ? 0 : 255;
    } else {
      const r = sample(raw, rowOff, x, 0), g = sample(raw, rowOff, x, 1), b = sample(raw, rowOff, x, 2);
      rgba[o] = to8(r); rgba[o + 1] = to8(g); rgba[o + 2] = to8(b);
      rgba[o + 3] = ct === 6 ? to8(sample(raw, rowOff, x, 3)) : key && key[0] === r && key[1] === g && key[2] === b ? 0 : 255;
    }
  };

  if (!hdr.interlace) {
    const rowBytes = Math.ceil(w * bitsPP / 8);
    if (data.length < (rowBytes + 1) * h) throw new Error('PNG: image data too short');
    const { raw } = unfilter(data, 0, rowBytes, h, bpp);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(raw, y * rowBytes, x, x, y);
  } else {
    // Adam7: seven sub-images
    const pass = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    let at = 0;
    for (const [x0, y0, dx, dy] of pass) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      const rowBytes = Math.ceil(pw * bitsPP / 8);
      if (at + (rowBytes + 1) * ph > data.length) throw new Error('PNG: image data too short (interlaced)');
      const r = unfilter(data, at, rowBytes, ph, bpp); at = r.next;
      for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) put(r.raw, y * rowBytes, x, x0 + x * dx, y0 + y * dy);
    }
  }
  return { width: w, height: h, rgba, info: { colorType: ct, bitDepth: depth, interlaced: !!hdr.interlace, hasAlpha: ct === 4 || ct === 6 || !!trns } };
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// 8 bit RGBA -> PNG (filter 0 per row, deflate level 6)
function encode(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('PNG encode: buffer size mismatch');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { decode, encode, crc32, chunk, SIG };
