'use strict';
// Writes the two test textures of research/assets/04-ingame-test-plan.md section 1:
//   checker64.png  64x64: 8x8 cells, every cell its own colour, an L-shaped white orientation mark in the TOP-LEFT cell
//   grid256.png    256x256: gradient with grid lines every 32 px and a white up-arrow in the top-left quarter (a flipped/rotated texture is obvious)
const fs = require('fs');
const path = require('path');
const png = require('../../../server/assetgen/png');
const hsv = (h, s, v) => { const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map(x => Math.round(x * 255)); };
{
  const w = 64, rgba = Buffer.alloc(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const cx = x >> 3, cy = y >> 3, idx = cy * 8 + cx;
    let c = hsv(idx / 64, 0.75, 0.55 + 0.4 * ((cx + cy) & 1));
    if (cx === 0 && cy === 0 && ((x % 8 < 2) || (y % 8 < 2))) c = [255, 255, 255];
    const o = (y * w + x) * 4; rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
  }
  fs.writeFileSync(path.join(__dirname, 'checker64.png'), png.encode(w, w, rgba));
}
{
  const w = 256, rgba = Buffer.alloc(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    let c = [x, y, 255 - ((x + y) >> 1)];
    if (x % 32 === 0 || y % 32 === 0) c = [20, 20, 20];
    // up arrow: shaft x 56..72, y 40..110; head triangle apex (64, 12)
    const shaft = x >= 56 && x < 72 && y >= 40 && y < 110, head = y >= 12 && y < 40 && Math.abs(x - 64) <= (y - 12) * 0.6;
    if (shaft || head) c = [255, 255, 255];
    const o = (y * w + x) * 4; rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
  }
  fs.writeFileSync(path.join(__dirname, 'grid256.png'), png.encode(w, w, rgba));
}
console.log('wrote checker64.png and grid256.png');
