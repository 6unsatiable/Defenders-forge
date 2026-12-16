'use strict';
// Procedural OBJ text for the demo meshes (UE units, Z up, no axis conversion needed: use axes 'ue'). Faces are counter clockwise seen from outside (OBJ convention).
class ObjBuilder {
  constructor() { this.v = []; this.vt = []; this.vn = []; this.lines = []; this.mat = ''; }
  add(arr, p) { arr.push(p); return arr.length; }
  material(name) { this.mat = name; this.lines.push('usemtl ' + name); }
  // quad a,b,c,d counter clockwise from outside; uv corners (0,0) (1,0) (1,1) (0,1) scaled by (su, sv)
  quad(a, b, c, d, su = 1, sv = 1) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1;
    const ni = this.add(this.vn, n.map(x => x / l));
    const ids = [a, b, c, d].map((p, k) => [this.add(this.v, p), this.add(this.vt, [[0, 0], [su, 0], [su, sv], [0, sv]][k]), ni]);
    this.lines.push('f ' + ids.map(i => i.join('/')).join(' '));
  }
  tri(a, b, c) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1;
    const ni = this.add(this.vn, n.map(x => x / l));
    const ids = [a, b, c].map((p, k) => [this.add(this.v, p), this.add(this.vt, [[0, 0], [1, 0], [0.5, 1]][k]), ni]);
    this.lines.push('f ' + ids.map(i => i.join('/')).join(' '));
  }
  text() {
    const f = x => String(+x.toFixed(4));
    return ['# generated demo', ...this.v.map(p => 'v ' + p.map(f).join(' ')), ...this.vt.map(p => 'vt ' + p.map(f).join(' ')), ...this.vn.map(p => 'vn ' + p.map(f).join(' ')), ...this.lines].join('\n') + '\n';
  }
}

// frustum from a square of half size h0 at z0 to half size h1 at z1 (closed top and bottom optional)
function frustum(b, h0, z0, h1, z1, { top = true, bottom = true, su = 1 } = {}) {
  const lo = [[-h0, -h0, z0], [h0, -h0, z0], [h0, h0, z0], [-h0, h0, z0]], hi = [[-h1, -h1, z1], [h1, -h1, z1], [h1, h1, z1], [-h1, h1, z1]];
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; b.quad(lo[i], lo[j], hi[j], hi[i], su, 1); }
  if (top) b.quad(hi[0], hi[3], hi[2], hi[1]);        // seen from above: counter clockwise = (-,-) (-,+)?? chosen so the normal points +z
  if (bottom) b.quad(lo[0], lo[1], lo[2], lo[3]);     // normal -z
}

function cubeObj(size = 128) {
  const b = new ObjBuilder(), h = size / 2;
  b.material('Brick');
  const p = (x, y, z) => [x * h, y * h, z * h + h];
  const q = (...pts) => b.quad(...pts);
  q(p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1));    // bottom (-z)
  q(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1));       // top (+z)
  q(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1));   // -y
  q(p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1));       // +x
  q(p(1, 1, -1), p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1));       // +y
  q(p(-1, 1, -1), p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1));   // -x
  return b.text();
}

// a three tier tower with a pyramid roof: two material slots (Stone walls, Roof)
function towerObj() {
  const b = new ObjBuilder();
  b.material('Stone');
  frustum(b, 160, 0, 120, 200, { top: false, su: 2 });
  frustum(b, 120, 200, 100, 380, { top: false, bottom: false, su: 2 });
  frustum(b, 100, 380, 100, 520, { top: false, bottom: false, su: 2 });
  frustum(b, 140, 520, 140, 560, { top: true, bottom: true });      // battlement slab
  b.material('Roof');
  const a = [-110, -110, 560], c = [110, -110, 560], d = [110, 110, 560], e = [-110, 110, 560], apex = [0, 0, 760];
  b.tri(a, c, apex); b.tri(c, d, apex); b.tri(d, e, apex); b.tri(e, a, apex);
  return b.text();
}
module.exports = { cubeObj, towerObj, ObjBuilder };
