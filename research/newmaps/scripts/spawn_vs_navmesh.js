'use strict';
// Research 2 evidence: how far are stock spawn Notes / PlayerStarts / crystal core from the path nav mesh (2D containment + height above poly)?
// Usage: node spawn_vs_navmesh.js <decompressed.upk> <path-mesh export index 1-based>
const fs = require('fs');
// Actors carry a 26 byte state-frame header + 4 byte net index before their property list (server/upk.js only tries start offsets up to 28)
const { Package } = require('../../../server/upk.js');
const R = require('./navmesh_roundtrip.js');
const pk = new Package(fs.readFileSync(process.argv[2]));
function props(ref) { const x = pk.exports[ref - 1], b = pk.d.subarray(x.offset, x.offset + x.size); const r = pk.readProps(b, 30); return r && r.props; }
const e = pk.exports[+process.argv[3] - 1];
const m = R.parseMesh(pk.d.subarray(e.offset, e.offset + e.size), pk.nameIndex.get('FNavMeshEdgeBase'));
if (m.hasSpecialEdges) { /* edges not needed here: re-parse geometry only */ }
function inPoly(p, vs) { let c = false; for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) { const a = vs[i], b = vs[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function locate(pt) {
  let best = null;
  m.polys.forEach((poly, i) => { const vs = poly.v.map(k => m.verts[k].p); if (inPoly(pt, vs)) { const dz = pt[2] - poly.c[2]; if (!best || Math.abs(dz) < Math.abs(best.dz)) best = { poly: i, dz }; } });
  return best;
}
const lv = pk.findPath('TheWorld.PersistentLevel'); const out = {};
pk.exports.forEach((x, i) => {
  const cls = pk.className(i + 1);
  if (x.outer !== lv || !/^(Note|PlayerStart|DunDefCrystalCore|DunDefCustomNode)$/.test(cls)) return;
  const pr = props(i + 1); if (!pr) return;
  const loc = pr.find(p => p.name === 'Location'); if (!loc) return;
  const pt = [loc.raw.readFloatLE(0), loc.raw.readFloatLE(4), loc.raw.readFloatLE(8)];
  const hit = locate(pt);
  const key = cls; out[key] = out[key] || { n: 0, inside: 0, dz: [] };
  out[key].n++; if (hit) { out[key].inside++; out[key].dz.push(Math.round(hit.dz)); }
});
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(20), 'count', v.n, 'XY inside a path poly', v.inside, 'height above poly (min/max)', v.dz.length ? Math.min(...v.dz) + '/' + Math.max(...v.dz) : '-');
