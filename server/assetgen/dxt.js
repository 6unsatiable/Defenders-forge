'use strict';
// S3TC / DXT block codecs on 8 bit RGBA (straight alpha), plus the simple uncompressed formats the game uses.
//   decode(fmt, data, w, h) -> rgba Buffer      (DXT1 / DXT3 / DXT5, A8R8G8B8, G8, V8U8)
//   encode(fmt, rgba, w, h, opts) -> Buffer      (DXT1 / DXT5, A8R8G8B8, G8, V8U8)
// The DXT encoders are "range fit" encoders: principal-axis endpoint estimate, 565 quantisation with both orderings tried,
// nearest-palette index assignment, then a few rounds of least-squares endpoint refinement from the assigned indices
// (the usual cluster-fit style refinement). DXT5 alpha uses the better of the 8-value and the 6-value+0+255 interpolation modes.
// Everything is deterministic (no random numbers) so encoding is reproducible byte for byte.

const bits565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
const exp5 = v => (v << 3) | (v >> 2);
const exp6 = v => (v << 2) | (v >> 4);
function unpack565(c) { return [exp5((c >> 11) & 31), exp6((c >> 5) & 63), exp5(c & 31)]; }

// quantise a 0..255 float colour to 565 and return [code, expandedRGB]
function quant565(r, g, b) {
  const cl = v => v < 0 ? 0 : v > 255 ? 255 : v;
  const r5 = Math.round(cl(r) * 31 / 255), g6 = Math.round(cl(g) * 63 / 255), b5 = Math.round(cl(b) * 31 / 255);
  return (r5 << 11) | (g6 << 5) | b5;
}

// ---------------------------------------------------------------- decoding
function colorPalette(c0, c1, forceFour) {
  const a = unpack565(c0), b = unpack565(c1);
  const four = forceFour || c0 > c1;
  const p = [[...a, 255], [...b, 255]];
  if (four) {
    p.push([0, 1, 2].map(i => Math.floor((2 * a[i] + b[i]) / 3)).concat(255));
    p.push([0, 1, 2].map(i => Math.floor((a[i] + 2 * b[i]) / 3)).concat(255));
  } else {
    p.push([0, 1, 2].map(i => (a[i] + b[i]) >> 1).concat(255));
    p.push([0, 0, 0, 0]);
  }
  return p;
}
function alphaPalette(x, y) {
  const a = [x, y];
  if (x > y) for (let i = 1; i < 7; i++) a.push(Math.floor(((7 - i) * x + i * y) / 7));
  else { for (let i = 1; i < 5; i++) a.push(Math.floor(((5 - i) * x + i * y) / 5)); a.push(0, 255); }
  return a;
}

function decodeDXT(fmt, data, w, h) {
  const out = Buffer.alloc(w * h * 4);
  const bs = fmt === 'PF_DXT1' ? 8 : 16;
  const bw = Math.max(1, (w + 3) >> 2), bh = Math.max(1, (h + 3) >> 2);
  if (data.length < bw * bh * bs) throw new Error(`${fmt}: ${data.length} bytes for ${w}x${h}, need ${bw * bh * bs}`);
  let p = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, p += bs) {
    const cp = bs === 16 ? p + 8 : p;
    const pal = colorPalette(data.readUInt16LE(cp), data.readUInt16LE(cp + 2), bs === 16);
    const bitsC = data.readUInt32LE(cp + 4);
    let alpha = null, abits = 0n;
    if (fmt === 'PF_DXT5') { alpha = alphaPalette(data[p], data[p + 1]); abits = data.readUIntLE(p + 2, 6); }
    for (let i = 0; i < 16; i++) {
      const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
      if (x >= w || y >= h) continue;
      const c = pal[(bitsC >>> (2 * i)) & 3];
      let al = c[3];
      if (fmt === 'PF_DXT5') al = alpha[Math.floor(abits / 2 ** (3 * i)) % 8];
      else if (fmt === 'PF_DXT3') al = ((data[p + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17;
      const o = (y * w + x) * 4;
      out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = al;
    }
  }
  return out;
}

// ---------------------------------------------------------------- encoding
// opts.weights = [wr, wg, wb] colour error weights (default perceptual 0.299/0.587/0.114 scaled)
const DEF_W = [0.299 * 3, 0.587 * 3, 0.114 * 3];

// encode the colour part of one block. px = array of 16 {r,g,b,a}; mode: 'four' (opaque) or 'three' (punch-through alpha)
function encodeColorBlock(px, w, threeColor) {
  const live = [];
  for (let i = 0; i < 16; i++) if (!threeColor || px[i][3] >= 128) live.push(i);
  if (!live.length) return { c0: 0, c1: 0, idx: 0xFFFFFFFF, err: 0 };   // all transparent: c0<=c1 mode, every index 3
  // mean and principal axis
  let mr = 0, mg = 0, mb = 0;
  for (const i of live) { mr += px[i][0]; mg += px[i][1]; mb += px[i][2]; }
  mr /= live.length; mg /= live.length; mb /= live.length;
  let cxx = 0, cxy = 0, cxz = 0, cyy = 0, cyz = 0, czz = 0, same = true;
  for (const i of live) {
    const r = (px[i][0] - mr) * Math.sqrt(w[0]), g = (px[i][1] - mg) * Math.sqrt(w[1]), b = (px[i][2] - mb) * Math.sqrt(w[2]);
    cxx += r * r; cxy += r * g; cxz += r * b; cyy += g * g; cyz += g * b; czz += b * b;
    if (px[i][0] !== px[live[0]][0] || px[i][1] !== px[live[0]][1] || px[i][2] !== px[live[0]][2]) same = false;
  }
  let ax = [0.57735, 0.57735, 0.57735];
  if (!same) {
    // power iteration (15 rounds is plenty for a 3x3 covariance)
    let v = [cxx + cxy + cxz + 0.01, cxy + cyy + cyz + 0.02, cxz + cyz + czz + 0.03];
    for (let k = 0; k < 15; k++) {
      const n = [cxx * v[0] + cxy * v[1] + cxz * v[2], cxy * v[0] + cyy * v[1] + cyz * v[2], cxz * v[0] + cyz * v[1] + czz * v[2]];
      const m = Math.hypot(n[0], n[1], n[2]) || 1;
      v = [n[0] / m, n[1] / m, n[2] / m];
    }
    ax = v;
  }
  // axis in raw colour space (undo weighting), project, take extremes
  const dir = [ax[0] * Math.sqrt(w[0]), ax[1] * Math.sqrt(w[1]), ax[2] * Math.sqrt(w[2])];
  let lo = Infinity, hi = -Infinity, loI = live[0], hiI = live[0];
  for (const i of live) {
    const t = (px[i][0] - mr) * dir[0] + (px[i][1] - mg) * dir[1] + (px[i][2] - mb) * dir[2];
    if (t < lo) { lo = t; loI = i; }
    if (t > hi) { hi = t; hiI = i; }
  }
  let e0 = [px[hiI][0], px[hiI][1], px[hiI][2]], e1 = [px[loI][0], px[loI][1], px[loI][2]];
  let best = null;
  const tryEndpoints = (A, B) => {
    for (let round = 0; round < 4; round++) {
      let q0 = quant565(A[0], A[1], A[2]), q1 = quant565(B[0], B[1], B[2]);
      // ordering: four colour mode needs c0 > c1, three colour mode needs c0 <= c1
      if (threeColor ? q0 > q1 : q0 < q1) { const t = q0; q0 = q1; q1 = t; }
      if (!threeColor && q0 === q1) {                                   // equal endpoints would select three colour mode
        if (q0 < 0xFFFF) q0++; else q1--;                               // nudge by one code (still tiny error)
      }
      const res = assign(q0, q1);
      if (!best || res.err < best.err) best = res;
      if (!res.refined) break;
      A = res.refined[0]; B = res.refined[1];
    }
  };
  // assign indices for the endpoint pair and compute the error and least-squares refined endpoints
  function assign(q0, q1) {
    const pal = colorPalette(q0, q1, !threeColor);
    const n = threeColor ? 3 : 4;
    let idx = 0, err = 0;
    const counts = [0, 0, 0, 0];
    const sel = new Array(16);
    for (let i = 0; i < 16; i++) {
      if (threeColor && px[i][3] < 128) { idx |= 3 << (2 * i); sel[i] = -1; continue; }
      let bi = 0, be = Infinity;
      for (let k = 0; k < n; k++) {
        const dr = px[i][0] - pal[k][0], dg = px[i][1] - pal[k][1], db = px[i][2] - pal[k][2];
        const e = w[0] * dr * dr + w[1] * dg * dg + w[2] * db * db;
        if (e < be) { be = e; bi = k; }
      }
      idx |= bi << (2 * i); err += be; counts[bi]++; sel[i] = bi;
    }
    // least squares: minimise sum |a*alpha_i + b*beta_i - x_i|^2 where weights per index
    const wa = threeColor ? [1, 0, 0.5] : [1, 0, 2 / 3, 1 / 3];
    const wb = threeColor ? [0, 1, 0.5] : [0, 1, 1 / 3, 2 / 3];
    let aa = 0, bb = 0, ab = 0; const ax_ = [0, 0, 0], bx_ = [0, 0, 0];
    for (let i = 0; i < 16; i++) {
      const k = sel[i]; if (k < 0) continue;
      aa += wa[k] * wa[k]; bb += wb[k] * wb[k]; ab += wa[k] * wb[k];
      for (let c = 0; c < 3; c++) { ax_[c] += wa[k] * px[i][c]; bx_[c] += wb[k] * px[i][c]; }
    }
    const det = aa * bb - ab * ab;
    let refined = null;
    if (Math.abs(det) > 1e-6) refined = [0, 1].map(which => [0, 1, 2].map(c => which === 0 ? (ax_[c] * bb - bx_[c] * ab) / det : (bx_[c] * aa - ax_[c] * ab) / det));
    return { c0: q0, c1: q1, idx: idx >>> 0, err, refined };
  }
  tryEndpoints(e0, e1);
  // fully opaque flat block: try exact-ish single colour encodings via both endpoints equal-colour search (cheap, helps flat areas)
  if (same && !threeColor) {
    const r = px[live[0]][0], g = px[live[0]][1], b = px[live[0]][2];
    for (const dq of [0, 1, 2]) {
      const base = quant565(r, g, b);
      const alt = [base, Math.min(0xFFFF, base + dq + 1), Math.max(0, base - dq - 1)];
      for (const q of alt) for (const q2 of alt) if (q !== q2) { const hiq = Math.max(q, q2), loq = Math.min(q, q2); const res = assign(hiq, loq); if (res.err < best.err) best = res; }
    }
  }
  return best;
}

function encodeAlphaBlock(a) {
  // returns 8 bytes. Try mode A (a0 > a1, 8 values) and mode B (a0 <= a1, 6 values + 0 and 255)
  let mn = 255, mx = 0, mn2 = 255, mx2 = 0;
  for (let i = 0; i < 16; i++) { if (a[i] < mn) mn = a[i]; if (a[i] > mx) mx = a[i]; if (a[i] !== 0 && a[i] !== 255) { if (a[i] < mn2) mn2 = a[i]; if (a[i] > mx2) mx2 = a[i]; } }
  const cands = [];
  const run = (e0, e1) => {
    const pal = alphaPalette(e0, e1);
    let bits = 0n, err = 0;
    for (let i = 0; i < 16; i++) {
      let bk = 0, be = Infinity;
      for (let k = 0; k < 8; k++) { const d = a[i] - pal[k]; const e = d * d; if (e < be) { be = e; bk = k; } }
      bits |= BigInt(bk) << BigInt(3 * i); err += be;
    }
    cands.push({ e0, e1, bits, err });
  };
  run(mx, mn);                       // mode A: a0 > a1 (a flat block gives a0 == a1, index 0 is still exact)
  if (mx2 >= mn2) run(mn2, mx2);     // mode B: a0 <= a1, 0 and 255 are exact palette entries
  cands.sort((p, q) => p.err - q.err);
  const c = cands[0];
  const out = Buffer.alloc(8);
  out[0] = c.e0; out[1] = c.e1;
  for (let i = 0; i < 6; i++) out[2 + i] = Number((c.bits >> BigInt(8 * i)) & 0xFFn);
  return out;
}

function encodeDXT(fmt, rgba, w, h, opts = {}) {
  const weights = opts.weights || DEF_W;
  const bw = Math.max(1, (w + 3) >> 2), bh = Math.max(1, (h + 3) >> 2), bs = fmt === 'PF_DXT1' ? 8 : 16;
  const out = Buffer.alloc(bw * bh * bs);
  const px = new Array(16);
  let p = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, p += bs) {
    let anyAlpha = false;
    for (let i = 0; i < 16; i++) {
      // pixels outside the image repeat the border (keeps the block error free of artificial colours)
      const x = Math.min(w - 1, bx * 4 + (i & 3)), y = Math.min(h - 1, by * 4 + (i >> 2));
      const o = (y * w + x) * 4;
      px[i] = [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]];
      if (px[i][3] < 128) anyAlpha = true;
    }
    if (fmt === 'PF_DXT1') {
      const r = encodeColorBlock(px, weights, anyAlpha);
      out.writeUInt16LE(r.c0, p); out.writeUInt16LE(r.c1, p + 2); out.writeUInt32LE(r.idx, p + 4);
    } else if (fmt === 'PF_DXT5') {
      encodeAlphaBlock(px.map(q => q[3])).copy(out, p);
      const r = encodeColorBlock(px, weights, false);
      out.writeUInt16LE(r.c0, p + 8); out.writeUInt16LE(r.c1, p + 10); out.writeUInt32LE(r.idx, p + 12);
    } else throw new Error('encodeDXT: ' + fmt);
  }
  return out;
}

// ---------------------------------------------------------------- uncompressed
function decode(fmt, data, w, h) {
  switch (fmt) {
    case 'PF_DXT1': case 'PF_DXT3': case 'PF_DXT5': return decodeDXT(fmt, data, w, h);
    case 'PF_A8R8G8B8': {
      if (data.length < w * h * 4) throw new Error('A8R8G8B8 data too short');
      const o = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h * 4; i += 4) { o[i] = data[i + 2]; o[i + 1] = data[i + 1]; o[i + 2] = data[i]; o[i + 3] = data[i + 3]; }
      return o;
    }
    case 'PF_G8': {
      const o = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h; i++) { o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = data[i]; o[i * 4 + 3] = 255; }
      return o;
    }
    case 'PF_V8U8': {   // signed two channel (normal map x,y); shown as r,g with z rebuilt, biased to 0..255
      const o = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const u = data.readInt8(i * 2), v = data.readInt8(i * 2 + 1);   // U then V
        const x = u / 127, y = v / 127, z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        o[i * 4] = Math.round((x * 0.5 + 0.5) * 255); o[i * 4 + 1] = Math.round((y * 0.5 + 0.5) * 255); o[i * 4 + 2] = Math.round((z * 0.5 + 0.5) * 255); o[i * 4 + 3] = 255;
      }
      return o;
    }
    default: throw new Error('decode: unsupported format ' + fmt);
  }
}

function encode(fmt, rgba, w, h, opts) {
  switch (fmt) {
    case 'PF_DXT1': case 'PF_DXT5': return encodeDXT(fmt, rgba, w, h, opts);
    case 'PF_A8R8G8B8': {
      const o = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h * 4; i += 4) { o[i] = rgba[i + 2]; o[i + 1] = rgba[i + 1]; o[i + 2] = rgba[i]; o[i + 3] = rgba[i + 3]; }
      return o;
    }
    case 'PF_G8': {
      const o = Buffer.alloc(w * h);
      for (let i = 0; i < w * h; i++) o[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
      return o;
    }
    case 'PF_V8U8': {   // input is a tangent-space normal map in rgb (0..255 = -1..1); stores x,y
      const o = Buffer.alloc(w * h * 2);
      for (let i = 0; i < w * h; i++) {
        o.writeInt8(Math.max(-127, Math.min(127, Math.round((rgba[i * 4] / 255 * 2 - 1) * 127))), i * 2);
        o.writeInt8(Math.max(-127, Math.min(127, Math.round((rgba[i * 4 + 1] / 255 * 2 - 1) * 127))), i * 2 + 1);
      }
      return o;
    }
    default: throw new Error('encode: unsupported format ' + fmt);
  }
}

// PSNR between two RGBA buffers over colour channels weighted by alpha-presence (alpha reported separately)
function psnr(a, b, channels = 3) {
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < channels; c++) { const d = a[i + c] - b[i + c]; se += d * d; n++; }
  const mse = se / Math.max(1, n);
  return mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
}

module.exports = { decode, encode, decodeDXT, encodeDXT, psnr, unpack565, bits565 };
