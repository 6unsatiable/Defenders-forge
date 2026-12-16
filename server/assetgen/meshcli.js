'use strict';
// `asset-cli.js mesh ...` commands (StaticMesh). Own argument parser so boolean flags cannot disturb the shared one.
//   mesh info    <pkg.upk> [filter]                       StaticMesh exports: LODs, vertices, triangles, element/material slots, UV sets, bounds
//   mesh verify  <pkg.upk>                                parse -> serialize every StaticMesh, compare bytes; run the structural validator
//   mesh export-obj <pkg.upk> <Mesh.Path> --out f.obj [--lod 0]
//   mesh import  <in.obj> --out <dir> [--name Name] [--package FG_Mesh_Name] [--axes ue|y-up|z-up|<x,y,z like -z,x,y>] [--scale s|sx,sy,sz]
//                [--flip-v 0|1] [--by material|group|single] [--collision none|box|hull] [--material slot=Package.Group.Material]...
//                [--normal-angle 60] [--uv auto|half|full] [--seed text] [--lightmap-res N]
//   mesh check   <pkg.upk>                                independent re-parse + consistency check of a (generated) package
//   mesh demo    --out <dir>                              textured cube + two-material tower, as OBJ and as packages (box / hull collision variants)
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const pos = [], opts = {}, multi = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2), v = argv[i + 1]; (multi[k] = multi[k] || []).push(v); opts[k] = v; i++; } else pos.push(a);
  }
  return { pos, opts, multi };
}

function run(argv, env) {
  const { loadPkg, outDir, fail } = env;
  const { pos: P, opts, multi } = parseArgs(argv);
  const sub = P[0];
  const SM = require('./staticmesh'), OBJ = require('./obj'), MP = require('./meshpkg');
  if (sub === 'info' || sub === 'verify') {
    const pkg = loadPkg(P[1] || fail(`usage: mesh ${sub} <pkg.upk>${sub === 'info' ? ' [filter]' : ''}`, 2));
    const filt = (P[2] || '').toLowerCase();
    let ok = 0, bad = 0, invalid = 0;
    for (let r = 1; r <= pkg.exports.length; r++) {
      if (pkg.className(r) !== 'StaticMesh') continue;
      const p = pkg.path(r);
      if (sub === 'info' && filt && !p.toLowerCase().includes(filt)) continue;
      let o, m;
      try { o = pkg.parseObj(r); m = SM.parse(o.tail); } catch (e) { console.log(`${p}  (${e.message})`); bad++; continue; }
      if (sub === 'info') {
        const l = m.lods[0];
        console.log(`${p}  lods=${m.lods.length} verts=${l.numVertices} tris=${l.index.count / 3} elements=${l.elements.length} uv=${l.uv.numUV}${l.uv.full ? 'F' : 'h'} color=${l.color.n ? 'y' : 'n'} kdop=${m.kdopNodes.count}n/${m.kdopTris.count}t bounds=[${m.bounds.origin.map(x => x.toFixed(1))}]+-[${m.bounds.extent.map(x => x.toFixed(1))}] materials=[${l.elements.map(e => e.material ? pkg.path(e.material) : '-').join(', ')}]`);
      } else {
        if (SM.build(m).equals(o.tail)) ok++; else { bad++; console.log('MISMATCH ' + p); }
        const v = SM.validate(m); if (v.length) { invalid++; console.log(`  note ${p}: ${v[0]}`); }
      }
    }
    if (sub === 'verify') { console.log(`identical: ${ok}, mismatched/unparsed: ${bad}, with structural notes: ${invalid}`); process.exit(bad ? 1 : 0); }
  } else if (sub === 'export-obj') {
    const pkg = loadPkg(P[1] || fail('usage: mesh export-obj <pkg.upk> <Mesh.Path> --out f.obj', 2));
    const r = pkg.findPath(P[2] || '');
    if (!r || pkg.className(r) !== 'StaticMesh') fail('no such StaticMesh: ' + P[2]);
    const m = SM.parse(pkg.parseObj(r).tail);
    const geo = SM.decode(m, +(opts.lod || 0));
    geo.elements.forEach((e, i) => { e.materialName = e.material ? pkg.path(e.material).replace(/[^A-Za-z0-9_.]/g, '_') : 'slot' + i; });
    const out = opts.out || fail('--out file.obj required', 2);
    fs.writeFileSync(out, OBJ.writeObj(geo, { name: P[2] }));
    console.log(`wrote ${out}: ${geo.positions.length / 3} vertices, ${geo.indices.length / 3} triangles, ${geo.elements.length} material slot(s)`);
  } else if (sub === 'import') {
    const file = P[1] || fail('usage: mesh import <in.obj> --out <dir> [...]', 2);
    const dir = outDir(opts.out);
    const name = (opts.name || path.basename(file).replace(/\.[^.]*$/, '')).replace(/[^A-Za-z0-9_]/g, '_');
    const stem = opts.package || ('FG_Mesh_' + name);
    let axes = opts.axes || 'ue';
    if (axes.includes(',')) axes = axes.split(',');
    let scale = opts.scale === undefined ? 1 : opts.scale.includes(',') ? opts.scale.split(',').map(Number) : +opts.scale;
    const mats = {};
    for (const s of multi.material || []) { const i = s.indexOf('='); if (i < 1) fail('--material expects slot=Package.Group.Material', 2); mats[s.slice(0, i)] = s.slice(i + 1); }
    const obj = OBJ.parseObj(fs.readFileSync(file, 'utf8'));
    const md = OBJ.toMeshData(obj, { axes, scale, flipV: opts['flip-v'] !== '0', by: opts.by });
    const r = MP.makeMeshPackage(stem, [{
      name, md, materials: mats, collision: opts.collision || 'none',
      build: { normalAngle: opts['normal-angle'] === undefined ? 60 : +opts['normal-angle'], uv: opts.uv },
      lightMapResolution: opts['lightmap-res'] ? +opts['lightmap-res'] : 0,
    }], { seed: opts.seed });
    const chk = MP.validatePackage(r.buf);
    if (chk.problems.length) fail('generated package failed validation:\n  ' + chk.problems.join('\n  '));
    const outFile = path.join(dir, stem + '.upk');
    fs.writeFileSync(outFile, r.buf);
    const m = r.meshes[0];
    console.log(`wrote ${outFile} (${r.buf.length} bytes): ${m.path}  verts=${chk.meshes[0].verts} tris=${chk.meshes[0].tris} slots=[${m.slots.join(', ')}] collision=${m.collision}${md.stats.mirrored ? ' (axis map mirrors: winding kept)' : ''}`);
    console.log('material slots use: ' + m.slots.map((s, i) => `${s} -> ${m.materialPaths[i]}`).join('; '));
  } else if (sub === 'check') {
    const f = P[1] || fail('usage: mesh check <pkg.upk>', 2);
    const res = MP.validatePackage(fs.readFileSync(f));
    res.meshes.forEach(m => console.log(`${m.path}: lods=${m.lods} verts=${m.verts} tris=${m.tris} elements=${m.elements} bodySetup=${m.bodySetup}`));
    if (res.problems.length) { console.log('PROBLEMS:\n  ' + res.problems.join('\n  ')); process.exit(1); }
    console.log('ok: package re-parses and every StaticMesh is consistent');
  } else if (sub === 'demo') {
    const dir = outDir(opts.out);
    const demo = require('./meshdemo');
    const objs = { Cube: demo.cubeObj(), Tower: demo.towerObj() };
    for (const [n, text] of Object.entries(objs)) {
      fs.writeFileSync(path.join(dir, `FG_Demo_${n}.obj`), text);
      const md = OBJ.toMeshData(OBJ.parseObj(text), {});
      for (const col of ['none', 'box', 'hull']) {
        const stem = `FG_Demo_${n}_${col}`;
        const r = MP.makeMeshPackage(stem, [{ name: n, md, collision: col, materials: n === 'Tower' ? { Stone: 'JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', Roof: 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat' } : { Brick: 'JordansGameplay_Assets.Materials.LeaderboardStone_Mat' } }], { seed: 'demo' });
        const chk = MP.validatePackage(r.buf);
        if (chk.problems.length) fail(stem + ' failed validation: ' + chk.problems.join('; '));
        fs.writeFileSync(path.join(dir, stem + '.upk'), r.buf);
        console.log(`wrote ${stem}.upk (${r.buf.length} bytes) mesh ${r.meshes[0].path}`);
      }
    }
  } else fail('usage: mesh info|verify|export-obj|import|check|demo', 2);
}
module.exports = { run };
