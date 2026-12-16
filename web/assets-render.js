'use strict';
// Small software triangle renderer for the Assets page (no WebGL, no dependencies; also loaded by tests/assets-import-tests.js in node).
//   render(mesh, o) -> { width, height, data: Uint8ClampedArray(RGBA), drawn, backFaces, coverage }
//   mesh = the server's previewMesh() result: positions[3n*3] (UE units, Z up), uvs[3n*2], normals[3n*3], sections[n] (slot index per triangle), min, max
//   o    = { width, height, yaw, pitch (radians), zoom (1 = fits), textures: [ {width,height,data(RGBA)} | null per slot ], wire, backMark, box, bg:[r,g,b], flat }
// Winding: UE front faces have (e1 x e2) pointing AGAINST the surface normal, so a front face seen from outside has the opposite
// screen winding to a typical OBJ; the server already puts the front normal in `normals`. Back faces (seen from behind) are painted dark red when
// `backMark` is on: a mesh that is mostly red has flipped winding.
(function (root) {
  function render(mesh, o) {
    const W = o.width | 0, H = o.height | 0;
    const data = new Uint8ClampedArray(W * H * 4);
    const bg = o.bg || [10, 11, 15];
    for (let i = 0; i < W * H; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
    const out = { width: W, height: H, data, drawn: 0, backFaces: 0, coverage: 0 };
    const nTri = mesh.sections ? mesh.sections.length : 0;
    if (!nTri) return out;
    const mn = mesh.min, mx = mesh.max;
    const c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    const radius = Math.max(1e-3, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
    const fov = 40 * Math.PI / 180, f = 1 / Math.tan(fov / 2);
    const dist = radius * 2.6 / Math.max(0.2, o.zoom || 1);
    const cy = Math.cos(o.yaw || 0), sy = Math.sin(o.yaw || 0), cp = Math.cos(o.pitch || 0), sp = Math.sin(o.pitch || 0);
    const dir = [cp * cy, cp * sy, sp];                           // from the target towards the eye
    const eye = [c[0] + dir[0] * dist, c[1] + dir[1] * dist, c[2] + dir[2] * dist];
    // camera basis (right-handed, Z up)
    let fwd = [-dir[0], -dir[1], -dir[2]];
    let right = [fwd[1] * 1 - fwd[2] * 0, fwd[2] * 0 - fwd[0] * 1, 0];       // fwd x up(0,0,1)
    const rl = Math.hypot(right[0], right[1]) || 1; right = [right[0] / rl, right[1] / rl, 0];
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const aspect = W / H, near = radius * 0.05;
    const proj = p => {
      const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
      const cx = x * right[0] + y * right[1] + z * right[2], cyv = x * up[0] + y * up[1] + z * up[2], cz = x * fwd[0] + y * fwd[1] + z * fwd[2];
      return { cz, x: (cx * f / aspect / Math.max(cz, 1e-6) * 0.5 + 0.5) * W, y: (0.5 - cyv * f / Math.max(cz, 1e-6) * 0.5) * H };
    };
    const zbuf = new Float32Array(W * H).fill(Infinity);
    const P = mesh.positions, UV = mesh.uvs, N = mesh.normals;
    const light = [0.35, 0.45, 0.82];
    const shadeVec = [dir[0] * 0.8 + light[0] * 0.2, dir[1] * 0.8 + light[1] * 0.2, dir[2] * 0.8 + light[2] * 0.2];
    const sl = Math.hypot(...shadeVec); for (let i = 0; i < 3; i++) shadeVec[i] /= sl;
    const line = (a, b, col) => {
      let x0 = Math.round(a.x), y0 = Math.round(a.y); const x1 = Math.round(b.x), y1 = Math.round(b.y);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy2 = y0 < y1 ? 1 : -1;
      let err = dx + dy, guard = 4000;
      while (guard-- > 0) {
        if (x0 >= 0 && y0 >= 0 && x0 < W && y0 < H) { const k = (y0 * W + x0) * 4; data[k] = col[0]; data[k + 1] = col[1]; data[k + 2] = col[2]; }
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy2; }
      }
    };
    const verts = [];
    for (let t = 0; t < nTri; t++) {
      const v = [0, 1, 2].map(k => { const i = (t * 3 + k) * 3; return [P[i], P[i + 1], P[i + 2]]; });
      const pr = v.map(proj);
      if (pr.some(q => q.cz < near)) continue;
      verts.push(pr);
      const fnRaw = cross(sub(v[1], v[0]), sub(v[2], v[0]));
      const fl = Math.hypot(...fnRaw) || 1;
      const fn = [-fnRaw[0] / fl, -fnRaw[1] / fl, -fnRaw[2] / fl];                    // UE front normal
      const toEye = sub(eye, v[0]);
      const front = fn[0] * toEye[0] + fn[1] * toEye[1] + fn[2] * toEye[2] > 0;
      if (!front) out.backFaces++;
      const tex = o.textures && o.textures[mesh.sections[t]];
      const minX = Math.max(0, Math.floor(Math.min(pr[0].x, pr[1].x, pr[2].x))), maxX = Math.min(W - 1, Math.ceil(Math.max(pr[0].x, pr[1].x, pr[2].x)));
      const minY = Math.max(0, Math.floor(Math.min(pr[0].y, pr[1].y, pr[2].y))), maxY = Math.min(H - 1, Math.ceil(Math.max(pr[0].y, pr[1].y, pr[2].y)));
      const area = (pr[1].x - pr[0].x) * (pr[2].y - pr[0].y) - (pr[2].x - pr[0].x) * (pr[1].y - pr[0].y);
      if (Math.abs(area) < 1e-6) continue;
      const nn = [0, 1, 2].map(k => { const i = (t * 3 + k) * 3; return [N[i], N[i + 1], N[i + 2]]; });
      const iz = pr.map(q => 1 / q.cz);
      const uvs = [0, 1, 2].map(k => [UV[(t * 3 + k) * 2], UV[(t * 3 + k) * 2 + 1]]);
      out.drawn++;
      if (!o.wire || o.solidWire) for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        let w0 = ((pr[1].x - px) * (pr[2].y - py) - (pr[2].x - px) * (pr[1].y - py)) / area;
        let w1 = ((pr[2].x - px) * (pr[0].y - py) - (pr[0].x - px) * (pr[2].y - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const izp = w0 * iz[0] + w1 * iz[1] + w2 * iz[2], z = 1 / izp;
        const zi = y * W + x;
        if (z >= zbuf[zi]) continue;
        zbuf[zi] = z;
        let r, g, b;
        if (!front && o.backMark) { r = 150; g = 30; b = 30; }
        else {
          let nx = 0, ny = 0, nz = 0;
          if (o.flat) { nx = fn[0]; ny = fn[1]; nz = fn[2]; }
          else for (let k = 0; k < 3; k++) { const w = [w0, w1, w2][k] * iz[k] * z; nx += nn[k][0] * w; ny += nn[k][1] * w; nz += nn[k][2] * w; }
          const nl = Math.hypot(nx, ny, nz) || 1;
          let d = (nx * shadeVec[0] + ny * shadeVec[1] + nz * shadeVec[2]) / nl;
          if (!front) d = -d;
          const lum = 0.28 + 0.72 * Math.max(0, d);
          r = g = b = 200;
          if (tex && o.textures) {
            const u = (w0 * iz[0] * z) * uvs[0][0] + (w1 * iz[1] * z) * uvs[1][0] + (w2 * iz[2] * z) * uvs[2][0];
            const v = (w0 * iz[0] * z) * uvs[0][1] + (w1 * iz[1] * z) * uvs[1][1] + (w2 * iz[2] * z) * uvs[2][1];
            const tu = ((u % 1) + 1) % 1, tv = ((v % 1) + 1) % 1;
            const tx = Math.min(tex.width - 1, Math.floor(tu * tex.width)), ty = Math.min(tex.height - 1, Math.floor(tv * tex.height));
            const ti = (ty * tex.width + tx) * 4;
            r = tex.data[ti]; g = tex.data[ti + 1]; b = tex.data[ti + 2];
          }
          r *= lum; g *= lum; b *= lum;
        }
        const k = zi * 4; data[k] = r; data[k + 1] = g; data[k + 2] = b; out.coverage++;
      }
      if (o.wire) { const col = [232, 180, 85]; line(pr[0], pr[1], col); line(pr[1], pr[2], col); line(pr[2], pr[0], col); }
    }
    if (o.box) {
      const cs = [];
      for (let i = 0; i < 8; i++) cs.push(proj([i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]]));
      for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) if (cs[a].cz > near && cs[b].cz > near) line(cs[a], cs[b], [98, 176, 255]);
    }
    return out;
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  // image channel view for the texture viewer: rgba Uint8 -> rgba Uint8 (alpha shown on its own, or over the checker background by the page)
  function channelView(rgba, mode) {
    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      let r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
      if (mode === 'a') { r = g = b = a; a = 255; }
      else if (mode === 'r') { g = b = r; a = 255; }
      else if (mode === 'g') { r = b = g; a = 255; }
      else if (mode === 'b') { r = g = b; a = 255; }
      else if (mode === 'rgb') a = 255;
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;
    }
    return out;
  }
  const api = { render, channelView };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AssetRender = api;
})(typeof window !== 'undefined' ? window : globalThis);
