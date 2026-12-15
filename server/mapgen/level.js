'use strict';
// Level (ULevel) export reader/rewriter. Field map: research/newmaps/01-level-structure.md section 2.2.
const { readString } = require('../upk');
const MAGIC = 0x02080390;

function fstr(s) { const b = Buffer.alloc(4 + s.length + 1); b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1'); return b; }

function parseLevel(pkg, ref) {
  const b = pkg.data(ref);
  const pr = pkg.readProps(b, 4);
  if (!pr) throw new Error('Level: property list not readable');
  const L = { buf: b, propEnd: pr.end, props: pr.props };
  let o = pr.end;
  const i = () => { const v = b.readInt32LE(o); o += 4; return v; };
  L.ownerRef = i();
  const n = i(); L.actors = [];
  for (let k = 0; k < n; k++) L.actors.push(i());
  L.actorsEnd = o;
  const s = () => { const r = readString(b, o); o = r[1]; return r[0]; };
  L.url = { protocol: s(), host: s(), map: s(), portal: s() };
  const opc = i(); L.url.ops = []; for (let k = 0; k < opc; k++) L.url.ops.push(s());
  L.url.port = i(); L.url.valid = i();
  L.urlStart = L.actorsEnd; L.afterUrl = o;
  L.modelRef = i();
  const nmc = i(); for (let k = 0; k < nmc; k++) i();
  const ng = i(); L.gameSeq = []; for (let k = 0; k < ng; k++) L.gameSeq.push(i());
  L.ttiStart = o;
  const nt = i(); for (let k = 0; k < nt; k++) { i(); const c = i(); o += c * 20; }
  L.ttiEnd = o;
  L.bspStart = o;
  const ne = i(); for (let k = 0; k < ne; k++) { const l = i(); o += l; }
  L.bspEnd = o;
  const nsm = i(); o += nsm * 20;
  L.physStoreStart = o;
  // locate the version triple + 6 nav heads that follow the (undecoded) PhysX stores; validated against the actor list
  const actors = new Set(L.actors);
  const ok = v => v === 0 || actors.has(v);
  let found = -1;
  for (let q = o; q + 36 <= b.length; q++) {
    const a = b.readInt32LE(q), c = b.readInt32LE(q + 4), d = b.readInt32LE(q + 8);
    if (![a, c, d].every(v => v === 0 || v === MAGIC)) continue;
    const nav = []; for (let k = 0; k < 6; k++) nav.push(b.readInt32LE(q + 12 + 4 * k));
    if (!nav.every(ok)) continue;
    if ((nav[0] === 0) !== (nav[1] === 0) || (nav[4] === 0) !== (nav[5] === 0) || (nav[2] === 0) !== (nav[3] === 0)) continue;
    if (nav[0] === 0 && nav[4] === 0 && L.actors.length > 8) continue;
    found = q; break;
  }
  if (found < 0) throw new Error('Level: nav block not found');
  L.navPos = found;
  L.versions = [b.readInt32LE(found), b.readInt32LE(found + 4), b.readInt32LE(found + 8)];
  L.nav = []; for (let k = 0; k < 6; k++) L.nav.push(b.readInt32LE(found + 12 + 4 * k));
  L.trailer = [b.readInt32LE(found + 36), b.readInt32LE(found + 40)];
  L.end = found + 44;
  L.trailingBytes = b.length - L.end;
  return L;
}

// New Level data: new actor list, new map name in the FURL, empty texture-streaming map, new nav heads, no precomputed visibility.
function buildLevel(L, { actors, mapName, nav }) {
  const b = L.buf;
  const i32 = v => { const x = Buffer.alloc(4); x.writeInt32LE(v | 0); return x; };
  const parts = [b.subarray(0, L.propEnd), i32(L.ownerRef), i32(actors.length), ...actors.map(i32)];
  parts.push(fstr(L.url.protocol), fstr(L.url.host), fstr(mapName), fstr(L.url.portal), i32(L.url.ops.length));
  for (const op of L.url.ops) parts.push(fstr(op));
  parts.push(i32(L.url.port), i32(L.url.valid));
  // from Model ref up to the texture-streaming map is copied verbatim, then the map is emptied
  parts.push(b.subarray(L.afterUrl, L.ttiStart), i32(0));
  // CachedPhysBSPData: the skeleton's baked BSP collision would block the new layout; stock empty form is {1 element, 0 bytes}
  parts.push(i32(1), i32(0));
  parts.push(b.subarray(L.bspEnd, L.navPos));
  parts.push(i32(L.versions[0]), i32(L.versions[1]), i32(L.versions[2]));
  parts.push(...nav.map(i32));
  parts.push(i32(0), i32(0));
  return Buffer.concat(parts);
}
module.exports = { parseLevel, buildLevel, MAGIC };
