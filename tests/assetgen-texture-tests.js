'use strict';
/*
 * Tests for the custom texture / material generator (server/assetgen/{png,dxt,texture2d,material,pkgnew}.js, tools/asset-cli.js).
 *
 *   node tests/assetgen-texture-tests.js [work dir outside the game] [--full]
 *
 * Reads stock packages from <game>\UDKGame\CookedPCConsole (never writes there). Without the game the real-data sections are skipped.
 * --full also round-trips every Texture2D of Startup_INT (about 4,900 textures, slow). What this proves: PNG decoding of every legal
 * colour type / depth / interlace, DXT codecs, parse -> serialize byte identity on real textures, generated packages re-parse and
 * every offset / count / reference is consistent. What it cannot prove: that the game renders them (research/assets/04-ingame-test-plan.md).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const WORK = path.resolve(args.find(a => !a.startsWith('--')) || path.join(os.tmpdir(), 'forge-assetgen-texture-tests'));
const GAME = path.resolve(ROOT, '..');
if (WORK.toLowerCase().startsWith(GAME.toLowerCase() + path.sep) && !WORK.toLowerCase().startsWith(ROOT.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.mkdirSync(WORK, { recursive: true });

const png = require('../server/assetgen/png');
const dxt = require('../server/assetgen/dxt');
const T = require('../server/assetgen/texture2d');
const M = require('../server/assetgen/material');
const { newPackage, addPackage } = require('../server/assetgen/pkgnew');
const { Pkg } = require('../server/mapgen/pkgmodel');

const results = []; let section = '';
const check = (name, ok, detail) => {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`);
  return !!ok;
};
const begin = s => { section = s; console.log(`\n== ${s}`); };
const skip = why => { results.push({ section, name: 'skipped: ' + why, ok: true, skipped: true }); console.log('  skipped: ' + why); };
const md5 = b => crypto.createHash('md5').update(b).digest('hex');

// ------------------------------------------------------------------ a tiny PNG writer covering every legal combination
function writePng({ w, h, ct, depth, interlace = 0, sample, plte, trns, filters = [0, 1, 2, 3, 4] }) {
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], bitsPP = ch * depth, bpp = Math.max(1, bitsPP >> 3);
  const pass = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rowsOut = [];
  for (const [x0, y0, dx, dy] of pass) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const rb = Math.ceil(pw * bitsPP / 8);
    let prev = Buffer.alloc(rb);
    for (let y = 0; y < ph; y++) {
      const raw = Buffer.alloc(rb);
      for (let x = 0; x < pw; x++) for (let c = 0; c < ch; c++) {
        const v = sample(x0 + x * dx, y0 + y * dy, c);
        if (depth === 8) raw[x * ch + c] = v;
        else if (depth === 16) { raw[(x * ch + c) * 2] = v >> 8; raw[(x * ch + c) * 2 + 1] = v & 255; }
        else { const bit = (x * ch + c) * depth; raw[bit >> 3] |= v << (8 - depth - (bit & 7)); }
      }
      const ft = filters[(y + rowsOut.length) % filters.length];
      const out = Buffer.alloc(rb + 1); out[0] = ft;
      for (let i = 0; i < rb; i++) {
        const a = i >= bpp ? raw[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let pr = 0;
        if (ft === 1) pr = a; else if (ft === 2) pr = b; else if (ft === 3) pr = (a + b) >> 1;
        else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        out[i + 1] = (raw[i] - pr) & 255;
      }
      rowsOut.push(out); prev = raw;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = ct; ihdr[12] = interlace;
  const parts = [png.SIG, png.chunk('IHDR', ihdr)];
  if (plte) parts.push(png.chunk('PLTE', plte));
  if (trns) parts.push(png.chunk('tRNS', trns));
  const z = zlib.deflateSync(Buffer.concat(rowsOut));
  // split IDAT in two to exercise chunk joining
  const cut = Math.floor(z.length / 2);
  parts.push(png.chunk('IDAT', z.subarray(0, cut)), png.chunk('IDAT', z.subarray(cut)), png.chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// ------------------------------------------------------------------ 1. PNG
begin('PNG decoder: every colour type, bit depth, interlace');
{
  let combos = 0, bad = 0;
  const plte = Buffer.alloc(3 * 16); for (let i = 0; i < 16; i++) { plte[i * 3] = i * 16; plte[i * 3 + 1] = 255 - i * 16; plte[i * 3 + 2] = (i * 37) & 255; }
  const trnsPal = Buffer.from([0, 128, 255]);
  for (const [ct, depths] of Object.entries({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] })) {
    for (const depth of depths) for (const il of [0, 1]) for (const [w, h] of [[1, 1], [5, 3], [17, 13]]) {
      const max = (1 << depth) - 1, nch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[+ct];
      const sample = (x, y, c) => ((x * 7 + y * 13 + c * 29 + x * y) % (+ct === 3 ? Math.min(1 << depth, 16) : max + 1));
      const file = writePng({ w, h, ct: +ct, depth, interlace: il, sample, plte: +ct === 3 ? plte : undefined, trns: +ct === 3 ? trnsPal : undefined });
      let img;
      try { img = png.decode(file); } catch (e) { bad++; check(`ct${ct} d${depth} il${il} ${w}x${h} decodes`, false, e.message); continue; }
      combos++;
      let ok = img.width === w && img.height === h;
      const to8 = v => depth === 8 ? v : depth === 16 ? Math.round(v * 255 / 65535) : Math.round(v * 255 / max);
      for (let y = 0; y < h && ok; y++) for (let x = 0; x < w && ok; x++) {
        const o = (y * w + x) * 4, px = [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2], img.rgba[o + 3]];
        let exp;
        if (+ct === 3) { const i = sample(x, y, 0); exp = [plte[i * 3], plte[i * 3 + 1], plte[i * 3 + 2], i < 3 ? trnsPal[i] : 255]; }
        else if (+ct === 0) { const g = to8(sample(x, y, 0)); exp = [g, g, g, 255]; }
        else if (+ct === 4) { const g = to8(sample(x, y, 0)); exp = [g, g, g, to8(sample(x, y, 1))]; }
        else if (+ct === 2) exp = [to8(sample(x, y, 0)), to8(sample(x, y, 1)), to8(sample(x, y, 2)), 255];
        else exp = [0, 1, 2, 3].map(c => to8(sample(x, y, c)));
        ok = exp.every((v, k) => v === px[k]);
      }
      if (!ok) { bad++; check(`ct${ct} d${depth} il${il} ${w}x${h} pixels`, false); }
    }
  }
  check(`${combos} colour type / depth / interlace / size combinations decode to the expected pixels`, bad === 0 && combos === 3 * 2 * (5 + 2 + 4 + 2 + 2));
  // transparent colour keys
  const key = png.decode(writePng({ w: 2, h: 1, ct: 2, depth: 8, sample: (x, y, c) => x ? [1, 2, 3][c] : [9, 9, 9][c], trns: Buffer.from([0, 1, 0, 2, 0, 3]) }));
  check('tRNS colour key on RGB makes that colour transparent', key.rgba[3] === 255 && key.rgba[7] === 0);
  const gkey = png.decode(writePng({ w: 2, h: 1, ct: 0, depth: 8, sample: (x) => x ? 77 : 5, trns: Buffer.from([0, 77]) }));
  check('tRNS key on grey', gkey.rgba[3] === 255 && gkey.rgba[7] === 0);
  // all five filters on a larger image
  const big = writePng({ w: 64, h: 40, ct: 6, depth: 8, sample: (x, y, c) => (x * 3 + y * 5 + c * 11) & 255, filters: [4, 3, 2, 1, 0] });
  const bi = png.decode(big); check('filters 0..4 on 64x40 RGBA', bi.rgba[(7 * 64 + 9) * 4 + 2] === ((9 * 3 + 7 * 5 + 22) & 255));
  // damage
  let threw = 0;
  for (const mut of [b => b.subarray(0, 40), b => { const c = Buffer.from(b); c[30] ^= 0xff; return c; }, b => Buffer.from('not a png at all')]) { try { png.decode(mut(big)); } catch { threw++; } }
  check('truncated / corrupt / foreign input is rejected', threw === 3);
  // encode -> decode
  const rgba = Buffer.alloc(8 * 8 * 4); for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 31) & 255;
  check('encode -> decode round trip', png.decode(png.encode(8, 8, rgba)).rgba.equals(rgba));
}

// ------------------------------------------------------------------ 2. DXT
begin('DXT1 / DXT5 codecs');
{
  const solid = (r, g, b, a = 255, w = 8, h = 8) => { const o = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) { o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = a; } return o; };
  // hand built blocks: spec decoding
  const blk = Buffer.alloc(8); blk.writeUInt16LE(0xF800, 0); blk.writeUInt16LE(0x001F, 2); blk.writeUInt32LE(0xE4, 4);   // red, blue, then indices 0,1,2,3 in the first row
  const d1 = dxt.decode('PF_DXT1', blk, 4, 4);
  check('DXT1 4-colour block: c0 red, c1 blue, 2/3 and 1/3 mixes', d1[0] === 255 && d1[1] === 0 && d1[2] === 0 && d1[4] === 0 && d1[6] === 255 && d1[8] === 170 && d1[10] === 85 && d1[12] === 85 && d1[14] === 170 && d1[3] === 255, [...d1.subarray(0, 16)]);
  const blk3 = Buffer.alloc(8); blk3.writeUInt16LE(0x001F, 0); blk3.writeUInt16LE(0xF800, 2); blk3.writeUInt32LE(0xE4, 4);   // c0 <= c1: 3 colour + transparent
  const d3 = dxt.decode('PF_DXT1', blk3, 4, 4);
  check('DXT1 3-colour block: index 3 is transparent black, index 2 the midpoint', d3[15] === 0 && d3[8] === 127 && d3[10] === 127, [...d3.subarray(0, 16)]);
  const a5 = Buffer.alloc(16); a5[0] = 255; a5[1] = 0; a5.writeUInt16LE(0xFFFF, 8); a5.writeUInt16LE(0xFFFF, 10);
  a5[2] = 0x88; a5[3] = 0xC6; a5[4] = 0xFA;     // indices 0,1,2,3,4,5,6,7 (3 bits each, first 8 pixels)
  const d5 = dxt.decode('PF_DXT5', a5, 4, 4);
  check('DXT5 8-value alpha ramp 255..0', [0, 1, 2, 3, 4, 5, 6, 7].map(i => d5[i * 4 + 3]).join() === '255,0,218,182,145,109,72,36', [0, 1, 2, 3, 4, 5, 6, 7].map(i => d5[i * 4 + 3]));
  // encoder
  const same = (a, b) => a.equals(b);
  for (const c of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [8, 16, 24], [123, 45, 200]]) {
    const img = solid(...c), e = dxt.encode('PF_DXT1', img, 8, 8), back = dxt.decode('PF_DXT1', e, 8, 8);
    const err = Math.max(...[0, 1, 2].map(k => Math.abs(back[k] - c[k])));
    check(`DXT1 flat colour ${c} within 565 quantisation (err ${err})`, err <= 4 && back[3] === 255);
  }
  check('DXT1 flat white / black / red are exact', [[255, 255, 255], [0, 0, 0], [255, 0, 0]].every(c => same(dxt.decode('PF_DXT1', dxt.encode('PF_DXT1', solid(...c), 8, 8), 8, 8), solid(...c))));
  // two colour block is exact
  const two = Buffer.alloc(64); for (let i = 0; i < 16; i++) { const c = i & 1 ? [255, 0, 0] : [0, 0, 255]; two[i * 4] = c[0]; two[i * 4 + 1] = c[1]; two[i * 4 + 2] = c[2]; two[i * 4 + 3] = 255; }
  check('DXT1 two-colour block exact', same(dxt.decode('PF_DXT1', dxt.encode('PF_DXT1', two, 4, 4), 4, 4), two));
  // gradient quality
  const grad = Buffer.alloc(64 * 64 * 4); for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; grad[o] = x * 4; grad[o + 1] = y * 4; grad[o + 2] = (x + y) * 2; grad[o + 3] = 255; }
  const ps1 = dxt.psnr(grad, dxt.decode('PF_DXT1', dxt.encode('PF_DXT1', grad, 64, 64), 64, 64));
  check(`DXT1 smooth gradient PSNR ${ps1.toFixed(1)} dB >= 38`, ps1 >= 38);
  // noise stays sane
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const noise = Buffer.alloc(32 * 32 * 4); for (let i = 0; i < noise.length; i++) noise[i] = (i & 3) === 3 ? 255 : Math.floor(rnd() * 256);
  const psn = dxt.psnr(noise, dxt.decode('PF_DXT1', dxt.encode('PF_DXT1', noise, 32, 32), 32, 32));
  check(`DXT1 white noise PSNR ${psn.toFixed(1)} dB >= 12 (worst case input)`, psn >= 12);
  // alpha
  const al = Buffer.alloc(8 * 8 * 4); for (let i = 0; i < 64; i++) { al[i * 4] = 200; al[i * 4 + 1] = 100; al[i * 4 + 2] = 50; al[i * 4 + 3] = (i % 8) * 36; }
  const d5a = dxt.decode('PF_DXT5', dxt.encode('PF_DXT5', al, 8, 8), 8, 8);
  let amax = 0; for (let i = 0; i < 64; i++) amax = Math.max(amax, Math.abs(d5a[i * 4 + 3] - al[i * 4 + 3]));
  check(`DXT5 alpha ramp max error ${amax} <= 9`, amax <= 9);
  const bin = Buffer.alloc(16 * 4); for (let i = 0; i < 16; i++) { bin[i * 4] = 10; bin[i * 4 + 1] = 200; bin[i * 4 + 2] = 90; bin[i * 4 + 3] = i < 8 ? 0 : 255; }
  const d5b = dxt.decode('PF_DXT5', dxt.encode('PF_DXT5', bin, 4, 4), 4, 4);
  check('DXT5 keeps exact 0 and 255 alpha', [...Array(16).keys()].every(i => d5b[i * 4 + 3] === bin[i * 4 + 3]));
  const pun = dxt.decode('PF_DXT1', dxt.encode('PF_DXT1', bin, 4, 4), 4, 4);
  check('DXT1 punch-through alpha keeps transparent texels transparent', [...Array(16).keys()].every(i => (pun[i * 4 + 3] === 0) === (bin[i * 4 + 3] === 0)));
  // non multiples of 4, deterministic
  const odd = grad.subarray(0, 6 * 5 * 4); check('non multiple of 4 sizes encode to ceil(w/4)*ceil(h/4) blocks', dxt.encode('PF_DXT1', Buffer.from(odd), 6, 5).length === 2 * 2 * 8);
  check('encoder is deterministic', dxt.encode('PF_DXT5', grad, 64, 64).equals(dxt.encode('PF_DXT5', grad, 64, 64)));
  // uncompressed
  const g8 = dxt.decode('PF_G8', dxt.encode('PF_G8', grad, 64, 64), 64, 64); check('G8 encode/decode luma', Math.abs(g8[(10 * 64 + 20) * 4] - Math.round(0.299 * 80 + 0.587 * 40 + 0.114 * 60)) <= 1);
  check('A8R8G8B8 is exact BGRA', dxt.decode('PF_A8R8G8B8', dxt.encode('PF_A8R8G8B8', noise, 32, 32), 32, 32).equals(noise) && dxt.encode('PF_A8R8G8B8', noise, 32, 32)[0] === noise[2]);
}

// ------------------------------------------------------------------ 3. mips and resampling
begin('Mip generation and power-of-two handling');
{
  const mk = (w, h, f) => { const b = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; [b[o], b[o + 1], b[o + 2], b[o + 3]] = f(x, y); } return { width: w, height: h, rgba: b }; };
  const a = mk(4, 4, (x, y) => [x * 40, y * 40, 100, 255]);
  const half = T.resize(a, 2, 2, { filter: 'box' });
  check('box filter halves with exact 2x2 averages', half.rgba[0] === Math.round((0 + 40 + 0 + 40) / 4) && half.rgba[1] === Math.round((0 + 0 + 40 + 40) / 4) && half.rgba[4] === Math.round((80 + 120 + 80 + 120) / 4));
  const lan = T.resize(mk(64, 64, () => [200, 100, 50, 255]), 16, 16, { filter: 'lanczos' });
  check('lanczos keeps a flat colour flat', lan.rgba.every((v, i) => v === [200, 100, 50, 255][i & 3]));
  const tr = T.resize(mk(2, 2, (x) => x ? [0, 0, 0, 0] : [255, 0, 0, 255]), 1, 1, { filter: 'box' });
  check('alpha weighted: transparent texels do not darken the colour', tr.rgba[0] === 255 && tr.rgba[3] === 128, [...tr.rgba]);
  check('mip count = log2(max side) + 1', T.mipCountFor(1024, 1024) === 11 && T.mipCountFor(256, 64) === 9 && T.mipCountFor(4, 4) === 3 && T.mipCountFor(1, 1) === 1);
  check('DXT mip dimensions clamp at 4x4, others at 1x1', T.mipDims('PF_DXT1', 1024, 1024, 10).join() === '4,4' && T.mipDims('PF_V8U8', 1024, 1024, 10).join() === '1,1' && T.mipDims('PF_DXT5', 256, 64, 6).join() === '4,4');
  const np = T.toPow2(mk(100, 60, () => [1, 2, 3, 255]), 'stretch');
  check('100x60 -> 128x64 (nearest power of two)', np.width === 128 && np.height === 64);
  check('down / up modes', T.toPow2(mk(100, 60, () => [1, 2, 3, 255]), 'down').width === 64 && T.toPow2(mk(100, 60, () => [1, 2, 3, 255]), 'up').width === 128);
  check('maxSize clamps', T.toPow2(mk(4096, 4096, () => [1, 2, 3, 255]), 'stretch', 256).width === 256);
  const wrapT = T.resize(mk(8, 1, (x) => [x * 30, 0, 0, 255]), 4, 1, { filter: 'triangle', wrap: true });
  check('wrap mode filters across the seam', wrapT.rgba[0] !== T.resize(mk(8, 1, (x) => [x * 30, 0, 0, 255]), 4, 1, { filter: 'triangle', wrap: false }).rgba[0]);
  const built = T.build(mk(100, 60, (x, y) => [x * 2, y * 4, 9, 255]), {});
  check('build(): 100x60 RGB -> PF_DXT1, 128x64, 8 mips, sizes match the stock rule', built.format === 'PF_DXT1' && built.width === 128 && built.height === 64 && built.mips.length === 8 && built.mips.every((m, l) => m.data.length === T.mipBytes('PF_DXT1', m.w, m.h) && m.w === Math.max(4, 128 >> l)));
  check('build(): image with alpha -> PF_DXT5', T.build(mk(8, 8, () => [1, 2, 3, 100]), {}).format === 'PF_DXT5');
  check('build(): mips:false gives one level', T.build(mk(8, 8, () => [1, 2, 3, 255]), { mips: false }).mips.length === 1);
}

// ------------------------------------------------------------------ 4. real textures
const COOKED = path.join(process.env.DD_GAME_DIR || GAME, 'UDKGame', 'CookedPCConsole');
const have = f => fs.existsSync(path.join(COOKED, f));
begin('Real Texture2D exports: parse -> serialize is byte identical');
{
  const pkgs = ['DD_BurningArena.upk', 'EmptyRoom.upk', 'UDKGame.upk', 'DD_Lev_02.upk'].filter(have);
  if (!pkgs.length) skip('stock packages not found');
  const seen = {}; let total = 0, ident = 0, shifted = 0, valid = 0, skipped = 0;
  for (const f of pkgs) {
    const pkg = Pkg.fromRaw(fs.readFileSync(path.join(COOKED, f)));
    for (let r = 1; r <= pkg.exports.length; r++) {
      if (pkg.className(r) !== 'Texture2D') continue;
      let m; try { m = T.parse(pkg, r); } catch { skipped++; continue; }
      total++; seen[m.format] = (seen[m.format] || 0) + 1;
      const orig = pkg.data(r), e = pkg.exports[r - 1];
      if (T.serialize(pkg, m).equals(orig) && T.serialize(pkg, m, { fileOffset: e.offset }).equals(orig)) ident++;
      else check(`${f} ${pkg.path(r)} identical`, false);
      // moved by 4096 bytes: only the offset fields of inline bulk data may change
      const moved = T.serialize(pkg, T.parse(pkg, r), { fileOffset: e.offset + 4096 });
      let diffs = 0, inlineN = 1 + m.mips.filter(x => T.hasInline(x.flags)).length;
      for (let i = 0; i < orig.length; i++) if (orig[i] !== moved[i]) diffs++;
      if (moved.length === orig.length && diffs <= 4 * inlineN && diffs >= (inlineN ? 1 : 0)) shifted++;
      if (!T.validate(pkg, r).length) valid++; else check(`${f} ${pkg.path(r)} validates`, false, T.validate(pkg, r));
    }
  }
  check(`${ident}/${total} real textures serialize back to identical bytes`, total > 100 && ident === total);
  check('relocating a texture changes only bulk-data offset fields', shifted === total);
  check('validate() accepts all real textures', valid === total);
  check('formats covered: ' + Object.keys(seen).join(','), ['PF_DXT1', 'PF_DXT5', 'PF_A8R8G8B8', 'PF_G8', 'PF_V8U8'].every(k => seen[k] > 0), seen);
  console.log(`  ${total} textures in ${pkgs.join(', ')} (${skipped} without native data skipped)`);
}
begin('Real textures: decode, re-encode quality');
{
  if (!have('DD_Lev_02.upk')) skip('DD_Lev_02 not found');
  else {
    const pkg = Pkg.fromRaw(fs.readFileSync(path.join(COOKED, 'DD_Lev_02.upk')));
    let n = 0, sum = 0, min = 999;
    for (let r = 1; r <= pkg.exports.length && n < 12; r++) {
      if (pkg.className(r) !== 'Texture2D') continue;
      let m; try { m = T.parse(pkg, r); } catch { continue; }
      if (m.format !== 'PF_DXT1' && m.format !== 'PF_DXT5') continue;
      const lv = m.mips.findIndex(x => x.data && !(x.flags & 0x30) && x.w >= 64 && x.w <= 256);
      if (lv < 0) continue;
      const px = T.mipPixels(m, lv), mp = m.mips[lv];
      const ps = dxt.psnr(px, dxt.decode(m.format, dxt.encode(m.format, px, mp.w, mp.h), mp.w, mp.h)); n++; sum += Math.min(ps, 80); min = Math.min(min, ps);
    }
    check(`re-encoding ${n} stock DXT textures: mean ${(sum / n).toFixed(1)} dB, min ${min.toFixed(1)} dB (>= 38)`, n >= 5 && min >= 38);
  }
}
if (args.includes('--full')) {
  begin('FULL: every Texture2D of Startup_INT');
  if (!have('Startup_INT.upk')) skip('Startup_INT.upk not found');
  else {
    const pkg = Pkg.fromRaw(fs.readFileSync(path.join(COOKED, 'Startup_INT.upk')));
    let total = 0, ident = 0;
    for (let r = 1; r <= pkg.exports.length; r++) {
      if (pkg.className(r) !== 'Texture2D') continue;
      let m; try { m = T.parse(pkg, r); } catch { continue; }
      total++; if (T.serialize(pkg, m, { fileOffset: pkg.exports[r - 1].offset }).equals(pkg.data(r))) ident++;
    }
    check(`${ident}/${total} identical`, total > 4000 && ident === total);
  }
}

// ------------------------------------------------------------------ 5. generated package
begin('Generated package: textures + MIC re-parse and validate');
let genFile = null;
{
  const mk = (w, h, f) => { const b = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; [b[o], b[o + 1], b[o + 2], b[o + 3]] = f(x, y); } return { width: w, height: h, rgba: b }; };
  const checker = mk(64, 64, (x, y) => ((x >> 3) + (y >> 3)) & 1 ? [230, 190, 40, 255] : [30, 60, 160, 255]);
  const alpha = mk(32, 32, (x, y) => [255, 80, 80, Math.min(255, x * 8)]);
  const build = (seed) => {
    const { pkg, root } = newPackage('FG_AssetTest', { seed });
    const cases = [['Checker_d', checker, {}], ['Alpha_d', alpha, {}], ['Raw_d', checker, { format: 'PF_A8R8G8B8' }], ['Grey_d', checker, { format: 'PF_G8', srgb: false }], ['Norm_n', checker, { format: 'PF_V8U8', srgb: false }],
      ['Small_d', mk(2, 2, () => [9, 9, 9, 255]), {}], ['Wide_d', mk(128, 16, (x) => [x * 2, 0, 0, 255]), { mipFilter: 'lanczos' }]];
    const refs = {};
    for (const [name, img, o] of cases) refs[name] = T.addToPackage(pkg, img, { outer: root, name, seed, ...o });
    const mic = M.addMIC(pkg, { outer: root, name: 'Checker_MIC', parent: 'unlit', texture: refs.Checker_d, seed });
    const mic2 = M.addMIC(pkg, { outer: root, name: 'Checker_Lit_MIC', parent: 'lit', textures: { DiffuseMap: refs.Checker_d, NormalMap: refs.Norm_n }, seed });
    const buf = pkg.serialize(); const fixed = T.fixOffsets(buf, Pkg);
    return { buf, fixed, refs, mic, mic2 };
  };
  const g = build('t');
  genFile = path.join(WORK, 'FG_AssetTest.upk'); fs.writeFileSync(genFile, g.buf);
  const p = new Pkg(g.buf);
  check('package re-parses: 1 Package + 7 Texture2D + 2 MIC exports', p.exports.length === 10 && p.className(1) === 'Package');
  check('offsets of appended textures were patched after layout', g.fixed === 7, g.fixed);
  const problems = [];
  for (let r = 1; r <= p.exports.length; r++) {
    const e = p.exports[r - 1];
    if (e.offset < 0 || e.offset + e.size > g.buf.length) problems.push('range ' + p.path(r));
    if (p.className(r) === 'Texture2D') problems.push(...T.validate(p, r).map(x => p.path(r) + ': ' + x));
  }
  check('every export lies inside the file and every texture validates', !problems.length, problems);
  check('names / imports are all resolvable and used classes are imported', p.imports.every((im, k) => p.path(-(k + 1)) && p.path(-(k + 1)).length > 0) && ['Engine.Texture2D', 'Engine.MaterialInstanceConstant', 'EngineMaterials.EmissiveTexturedMaterial', 'Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit'].every(x => p.findPath(x) < 0));
  // pixels
  const m = T.parse(p, p.findPath('FG_AssetTest.Checker_d'));
  const px = T.mipPixels(m, 0), refImg = checker.rgba;
  check(`Checker_d level 0 decodes within 40 dB of the source (${dxt.psnr(refImg, px).toFixed(1)} dB)`, dxt.psnr(refImg, px) > 40);
  const mA = T.parse(p, p.findPath('FG_AssetTest.Alpha_d'));
  check('Alpha_d is PF_DXT5 and keeps alpha ramp', mA.format === 'PF_DXT5' && Math.abs(T.mipPixels(mA, 0)[(0 * 32 + 20) * 4 + 3] - 160) <= 12);
  const mR = T.parse(p, p.findPath('FG_AssetTest.Raw_d'));
  check('A8R8G8B8 texture is bit exact', T.mipPixels(mR, 0).equals(checker.rgba));
  const mS = T.parse(p, p.findPath('FG_AssetTest.Small_d'));
  check('2x2 source is padded to a 4x4 DXT1 with 3 mips', mS.width === 4 && mS.mips.length === 3 && mS.mips.every(x => x.w === 4 && x.h === 4));
  const mN = T.parse(p, p.findPath('FG_AssetTest.Norm_n'));
  check('V8U8 normal map: 2 bytes per texel, 7 mips down to 1x1', mN.mips[0].data.length === 64 * 64 * 2 && mN.mips[6].w === 1 && mN.mips[6].data.length === 2);
  // props
  const props = {}; for (const pr of m.props) props[pr.name] = pr;
  check('properties: SizeX/SizeY/Format/MipTailBaseIdx/NeverStream', props.SizeX.raw.readInt32LE(0) === 64 && props.MipTailBaseIdx.raw.readInt32LE(0) === 6 && props.NeverStream.raw[0] === 1 && p.fname([props.Format.raw.readInt32LE(0), props.Format.raw.readInt32LE(4)]) === 'PF_DXT1');
  const gprops = T.parse(p, p.findPath('FG_AssetTest.Grey_d')).props.map(x => x.name);
  check('non-sRGB texture carries SRGB=false', gprops.includes('SRGB'));
  // MIC
  const mic = M.parseMIC(p, g.mic);
  check('MIC (unlit): parent EngineMaterials.EmissiveTexturedMaterial, Texture -> our texture, empty native tail', mic.parent === 'EngineMaterials.EmissiveTexturedMaterial' && mic.textures.Texture === 'FG_AssetTest.Checker_d' && mic.tail === 0, mic);
  const mic2 = M.parseMIC(p, g.mic2);
  check('MIC (lit): DiffuseMap and NormalMap set', mic2.parent === 'Base_Materials.StaticMeshes.StaticLit.SM_Opaque_Lit' && mic2.textures.DiffuseMap === 'FG_AssetTest.Checker_d' && mic2.textures.NormalMap === 'FG_AssetTest.Norm_n', mic2);
  check('MIC has no bHasStaticPermutationResource (parent shaders are reused)', !mic.props.includes('bHasStaticPermutationResource'));
  let threw = false; try { M.addMIC(newPackage('X').pkg, { outer: 1, name: 'Bad', parent: 'unlit', textures: { NoSuchParam: 1 } }); } catch { threw = true; }
  check('unknown texture parameter name is rejected', threw);
  // presets
  {
    const { pkg: pp2, root: rr } = newPackage('FG_Presets', { seed: 'p' });
    const rn = T.addToPackage(pp2, checker, { outer: rr, name: 'N_n', kind: 'normal', seed: 'p' }), ru = T.addToPackage(pp2, checker, { outer: rr, name: 'U_ui', kind: 'ui', seed: 'p' });
    const bb = pp2.serialize(); T.fixOffsets(bb, Pkg); const q = new Pkg(bb);
    const pn = T.parse(q, q.findPath('FG_Presets.N_n')), pu = T.parse(q, q.findPath('FG_Presets.U_ui'));
    const nm = (x, n) => { const p = x.props.find(y => y.name === n); return p && q.fname([p.raw.readInt32LE(0), p.raw.readInt32LE(4)]); };
    check('kind normal: PF_V8U8, TC_NormalmapUncompressed, WorldNormalMap group, UnpackMin x3, SRGB off', pn.format === 'PF_V8U8' && nm(pn, 'CompressionSettings') === 'TC_NormalmapUncompressed' && nm(pn, 'LODGroup') === 'TEXTUREGROUP_WorldNormalMap' && pn.props.filter(x => x.name === 'UnpackMin').length === 3 && pn.props.some(x => x.name === 'SRGB'));
    check('kind ui: one mip, clamped, UI group, CompressionNoMipmaps', pu.mips.length === 1 && nm(pu, 'AddressX') === 'TA_Clamp' && nm(pu, 'LODGroup') === 'TEXTUREGROUP_UI' && pu.props.some(x => x.name === 'CompressionNoMipmaps') && !T.validate(q, q.findPath('FG_Presets.U_ui')).length);
  }
  // determinism
  const g2 = build('t'), g3 = build('other');
  check('same seed -> identical bytes; other seed -> different bytes', g.buf.equals(g2.buf) && !g.buf.equals(g3.buf));
  // header sanity
  check('header: tag, version 679, 125 byte header, no compression', g.buf.readUInt32LE(0) === 0x9E2A83C1 && g.buf.readUInt16LE(4) === 679 && p.totalHeaderSize === 125 && p.compressionFlags === 0);
  // corrupting a payload is visible to validate()
  const bad = Buffer.from(g.buf); const pe = p.exports[p.findPath('FG_AssetTest.Checker_d') - 1];
  const pp = new Pkg(bad); const mm = T.parse(pp, p.findPath('FG_AssetTest.Checker_d'));
  T.serialize(pp, mm, { fileOffset: pe.offset + 1 }).copy(bad, pe.offset);   // same length, every bulk offset now off by one
  const pb = new Pkg(bad);
  check('validate() notices a wrong bulk offset', T.validate(pb, p.findPath('FG_AssetTest.Checker_d')).length > 0);
}

// ------------------------------------------------------------------ 5b. inside a real map
begin('Adding a texture + MIC to a real map package (append strategy)');
{
  if (!have('DD_BurningArena.upk')) skip('DD_BurningArena not found');
  else {
    const pkg = Pkg.fromRaw(fs.readFileSync(path.join(COOKED, 'DD_BurningArena.upk')));
    const before = pkg.exports.length;
    const container = addPackage(pkg, 'FG_Assets');
    const img = { width: 32, height: 32, rgba: Buffer.alloc(32 * 32 * 4, 200) };
    const t = T.addToPackage(pkg, img, { outer: container, name: 'FG_Test_d', seed: 'm' });
    const mic = M.addMIC(pkg, { outer: container, name: 'FG_Test_MIC', parent: 'unlit', texture: t, seed: 'm' });
    const buf = pkg.serialize(); const n = T.fixOffsets(buf, Pkg);
    const p2 = new Pkg(buf);
    check('map re-parses with 3 more exports', p2.exports.length === before + 3, p2.exports.length);
    check('only our texture needed offset patching (stock textures untouched)', n === 1, n);
    let same = 0, tot = 0;
    for (let r = 1; r <= before; r++) { if (pkg.className(r) !== 'Texture2D') continue; tot++; if (p2.data(r).equals(pkg.buf.subarray(pkg.exports[r - 1].offset, pkg.exports[r - 1].offset + pkg.exports[r - 1].size))) same++; }
    check(`all ${tot} stock textures of the map are still byte identical`, tot > 20 && same === tot);
    check('FG_Assets.FG_Test_d validates; MIC resolves its texture', !T.validate(p2, p2.findPath('FG_Assets.FG_Test_d')).length && M.parseMIC(p2, p2.findPath('FG_Assets.FG_Test_MIC')).textures.Texture === 'FG_Assets.FG_Test_d');
    check('stock texture validation still passes after the rewrite', T.validate(p2, p2.findPath('Caverns_Geo.Lava_c')).length === 0);
  }
}

// ------------------------------------------------------------------ 6. CLI
begin('tools/asset-cli.js');
{
  const cli = path.join(ROOT, 'tools', 'asset-cli.js');
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' });
  const src = path.join(WORK, 'cli-src.png');
  const img = Buffer.alloc(40 * 24 * 4); for (let i = 0; i < 40 * 24; i++) { img[i * 4] = i % 40 * 6; img[i * 4 + 1] = Math.floor(i / 40) * 10; img[i * 4 + 2] = 77; img[i * 4 + 3] = 255; }
  fs.writeFileSync(src, png.encode(40, 24, img));
  const out = path.join(WORK, 'cli-out');
  let r = run('texture', 'build', src, '--out', out, '--name', 'Gradient', '--seed', 's');
  check('texture build exits 0', r.status === 0, r.stdout + r.stderr);
  const up = path.join(out, 'FG_Tex_Gradient.upk');
  check('output package exists', fs.existsSync(up));
  r = run('texture', 'info', up); check('texture info lists PF_DXT1 32x32 with 6 mips', /Gradient\s+PF_DXT1 32x32\s+mips=6/.test(r.stdout), r.stdout);
  r = run('texture', 'verify', up); check('texture verify: identical 1', r.status === 0 && /identical: 1, mismatched: 0/.test(r.stdout), r.stdout);
  r = run('texture', 'extract', up, 'FG_Tex_Gradient.Gradient', '--out', path.join(WORK, 'cli-back.png'));
  const back = r.status === 0 && png.decode(fs.readFileSync(path.join(WORK, 'cli-back.png')));
  check('texture extract writes a decodable 32x32 PNG', back && back.width === 32 && back.height === 32, r.stdout + r.stderr);
  r = run('material', 'info', up); check('material info shows the MIC', /Gradient_MIC/.test(r.stdout) && /EmissiveTexturedMaterial/.test(r.stdout), r.stdout);
  r = run('material', 'parents'); check('material parents lists unlit and lit', /unlit:/.test(r.stdout) && /lit:/.test(r.stdout));
  const a1 = fs.readFileSync(up); run('texture', 'build', src, '--out', out, '--name', 'Gradient', '--seed', 's');
  check('same seed -> byte identical output', a1.equals(fs.readFileSync(up)));
  r = run('texture', 'build', src, '--out', GAME);
  check('refuses an output folder inside the game install', r.status === 2 && /refusing/.test(r.stderr), r.stderr);
}

// ------------------------------------------------------------------ summary
const failed = results.filter(r => !r.ok), skipped = results.filter(r => r.skipped);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed (${skipped.length} skipped sections)`);
process.exit(failed.length ? 1 : 0);
