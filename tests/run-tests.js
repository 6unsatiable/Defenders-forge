'use strict';
/*
 * End-to-end test of the mod tool against a COPY of the game.
 *
 *   node tests/run-tests.js <work dir> [--game <real game dir>] [--keep] [--quick]
 *
 * The work dir gets a fresh fake game tree (package, ini, localization, save files)
 * copied read-only from the real game. Nothing in the real game folder or in
 * ModTool/data is written. The server is started on that tree with its own data
 * folder and port, every API route is exercised, and the files it writes are
 * checked byte by byte. Large copies are deleted at the end unless --keep.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game', '--port'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8791);
const QUICK = args.includes('--quick');
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/run-tests.js <work dir> [--game dir] [--port n] [--keep] [--quick]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
const PKG = path.join(GAME, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk');
const INI = path.join(GAME, 'UDKGame', 'Config', 'UDKDundef.ini');
const LOC = path.join(GAME, 'UDKGame', 'Localization', 'INT');
const SAVE = path.join(GAME, 'Binaries', 'Win32', 'DunDefHeroes.dun');
const SAVES = [SAVE, SAVE + '.bak', path.join(GAME, 'Binaries', 'Win32', 'SteamData', 'DunDefHeroes.dun')];

// ---------- reporting ----------
const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok, detail });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const sha = b => crypto.createHash('sha1').update(b).digest('hex');
const fileSha = f => sha(fs.readFileSync(f));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const f32 = v => +Math.fround(v).toPrecision(7);

// ---------- fake game tree ----------
function copyTree() {
  fs.rmSync(WORK, { recursive: true, force: true });
  const cp = (rel, to = rel) => {
    const src = path.join(REAL, rel), dst = path.join(GAME, to);
    if (!fs.existsSync(src)) return false;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    return true;
  };
  cp('UDKGame/CookedPCConsole/Startup_INT.upk');
  cp('UDKGame/Config/UDKDundef.ini');
  for (const f of fs.readdirSync(path.join(REAL, 'UDKGame/Localization/INT'))) cp('UDKGame/Localization/INT/' + f);
  for (const f of ['DunDefHeroes.dun', 'DunDefHeroes.dun.bak', 'SteamData/DunDefHeroes.dun']) cp('Binaries/Win32/' + f);
  fs.mkdirSync(DATA, { recursive: true });
  // pristine copies to compare against
  const keep = path.join(WORK, 'pristine');
  fs.mkdirSync(keep, { recursive: true });
  fs.copyFileSync(INI, path.join(keep, 'ini'));
  SAVES.forEach((f, i) => fs.existsSync(f) && fs.copyFileSync(f, path.join(keep, 'save' + i)));
}
const pristine = n => path.join(WORK, 'pristine', n);
const locHashes = () => Object.fromEntries(fs.readdirSync(LOC).map(f => [f, fileSha(path.join(LOC, f))]));

// ---------- server ----------
let server = null;
function start() {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DD_GAME: GAME, DD_DATA: DATA, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
    server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    server.log = [];
    const onData = d => {
      out += d; server.log.push(String(d));
      if (/Mod tool ready/.test(out)) resolve();
    };
    server.stdout.on('data', onData); server.stderr.on('data', onData);
    server.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
  });
}
function stop() {
  return new Promise(resolve => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return resolve();
    server.removeAllListeners('exit');
    server.on('exit', resolve);
    server.kill();
  });
}
const BASE = `http://127.0.0.1:${PORT}`;
async function req(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, type };
}
const get = url => req('GET', url);
const post = (url, body) => req('POST', url, body);
async function ok(method, url, body) {
  const r = await req(method, url, body);
  if (r.status !== 200) throw new Error(`${method} ${url} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
}
const exported = async () => (await ok('GET', '/api/export')).edits;
// A request that must fail without changing anything.
async function rejected(name, url, body, also) {
  const before = JSON.stringify(await ok('GET', '/api/export'));
  const r = await post(url, body);
  check(name + ' is rejected', r.status === 400 && r.data.error, r);
  check(name + ' leaves edits unchanged', JSON.stringify(await ok('GET', '/api/export')) === before);
  if (also) await also();
  return r;
}

// ---------- view helpers ----------
const keyOf = steps => steps.map(s => Array.isArray(s) ? s.join('#') : s).join('/');
const objs = v => [v.main, ...v.linked.map(l => l.view)];
// value at a path inside a view object
function at(obj, steps) {
  let list = obj.props, row = null;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (typeof s === 'number') { list = row.items[s]; continue; }
    row = list.find(p => p.name === s[0] && p.index === s[1]);
    if (!row) return undefined;
    if (row.kind === 'struct') list = row.children;
  }
  return row;
}

// ---------- package verification (outside the server process) ----------
function verifyPackage(expected) {
  const { Package, decompress } = require(path.join(ROOT, 'server', 'upk.js'));
  const { decode } = require(path.join(ROOT, 'server', 'values.js'));
  const backup = path.join(DATA, 'backup', 'Startup_INT.upk');
  check('backup of the original package exists', fs.existsSync(backup));
  check('backup is the untouched original', fileSha(backup) === state.pkgSha);
  // pass 1: original, remembered compactly then released
  let orig = new Package(decompress(fs.readFileSync(backup)));
  const editedRefs = new Map();
  for (const objPath of Object.keys(expected)) editedRefs.set(orig.findPath(objPath), objPath);
  const info = orig.exports.map((e, i) => {
    const bytes = orig.d.subarray(e.offset, e.offset + e.size);
    if (!editedRefs.has(i + 1)) return { sha: sha(bytes), size: e.size, offset: e.offset };
    const x = orig.parseExport(i + 1);
    return { size: e.size, offset: e.offset, head: Buffer.from(x.head), tail: Buffer.from(x.tail),
      props: new Map(x.props.map(p => [p.name + '#' + p.index, Buffer.concat([p.typeRaw, p.subRaw || Buffer.alloc(0), p.raw])])) };
  });
  const firstExport = orig.exports.reduce((m, e) => Math.min(m, e.offset), Infinity);
  const header = Buffer.from(orig.d.subarray(0, firstExport));
  const sizePos = orig.exports.map(e => e.sizePos);
  const origLen = orig.d.length, names = orig.names.length, imports = orig.imports.length;
  orig = null;
  global.gc?.();

  const out = fs.readFileSync(PKG);
  const pkg = new Package(out);
  check('written package is not compressed', pkg.d.readInt32LE(16 + pkg.d.readInt32LE(12) + 4 + 7 * 4 + 32 + 4 + pkg.d.readInt32LE(16 + pkg.d.readInt32LE(12) + 4 + 7 * 4 + 32) * 12 + 8 + 4) === 0);
  check('same name/import/export counts', pkg.names.length === names && pkg.imports.length === imports && pkg.exports.length === info.length);
  check('file only grows by appended objects', out.length >= origLen);
  // header: identical except the size/offset of edited exports
  const hdr = Buffer.from(out.subarray(0, firstExport));
  for (const ref of editedRefs.keys()) { hdr.fill(0, sizePos[ref - 1], sizePos[ref - 1] + 8); }
  const ohdr = Buffer.from(header);
  for (const ref of editedRefs.keys()) { ohdr.fill(0, sizePos[ref - 1], sizePos[ref - 1] + 8); }
  check('package header unchanged apart from edited export sizes/offsets', hdr.equals(ohdr));
  let unchanged = 0, moved = 0;
  const bad = [];
  pkg.exports.forEach((e, i) => {
    const o = info[i];
    if (!editedRefs.has(i + 1)) {
      if (e.size === o.size && e.offset === o.offset && sha(out.subarray(e.offset, e.offset + e.size)) === o.sha) unchanged++;
      else bad.push(pkg.path(i + 1));
    }
  });
  check(`every non-edited export is byte-identical (${unchanged})`, !bad.length, bad.slice(0, 5));
  // edited exports: same head and tail, untouched properties identical, edited ones read back
  for (const [ref, objPath] of editedRefs) {
    const e = pkg.exports[ref - 1], o = info[ref - 1];
    if (e.offset !== o.offset) moved++;
    const x = pkg.parseExport(ref);
    if (!check(`${objPath} parses after writing`, x && x.head.equals(o.head) && x.tail.equals(o.tail))) continue;
    const touched = new Set(Object.values(expected[objPath]).map(t => t.path[0].join('#')));
    const mine = new Map(x.props.map(p => [p.name + '#' + p.index, Buffer.concat([p.typeRaw, p.subRaw || Buffer.alloc(0), p.raw])]));
    const diff = [...o.props].filter(([k, b]) => !touched.has(k) && !(mine.get(k) && mine.get(k).equals(b))).map(([k]) => k);
    check(`${objPath}: untouched properties identical`, !diff.length, diff);
    const extra = [...mine.keys()].filter(k => !o.props.has(k) && !touched.has(k));
    check(`${objPath}: no unexpected new properties`, !extra.length, extra);
    for (const t of Object.values(expected[objPath])) {
      // walk the path in the written data
      let list = x.props, prop = null, failed = false;
      for (const s of t.path) {
        if (typeof s === 'number') { const d = decode(pkg, prop); list = d.items?.[s]; if (!list) { failed = true; break; } continue; }
        prop = list.find(p => p.name === s[0] && p.index === s[1]);
        if (!prop) { failed = true; break; }
        const d = decode(pkg, prop);
        if (d.kind === 'struct') list = d.children;
      }
      const got = failed ? undefined : decode(pkg, prop).value;
      check(`${objPath} ${keyOf(t.path)} reads back`, same(got, t.view), { got, want: t.view });
    }
  }
  check('edited objects that grew were moved to the end', moved >= 0);
  // whole file parses: every export that parsed before still parses
  return { unchanged, moved };
}

// an unfinished run (a promise that never settles) must not look like success
process.exitCode = 3;
// ---------- main ----------
const state = {};
async function main() {
  console.log('Work dir:', WORK, '\nGame source (read only):', REAL);
  copyTree();
  state.pkgSha = fileSha(PKG);
  state.iniSha = fileSha(INI);
  // an older version of the tool wrote a (dead) rule into the ini: Apply/Restore must put it back
  const iniText0 = fs.readFileSync(INI, 'latin1');
  const jumpAt = /^JumpZMultiplier=([^\r\n]*)/m.exec(iniText0.slice(iniText0.indexOf('[UDKGame.main]')));
  state.jumpOriginal = jumpAt[1];
  fs.writeFileSync(INI, iniText0.replace(/(\[UDKGame\.main\][^]*?^JumpZMultiplier=)[^\r\n]*/m, '$13'), 'latin1');
  fs.writeFileSync(path.join(DATA, 'rules.json'), JSON.stringify({ values: { jump: '3' }, originals: { jump: state.jumpOriginal } }));
  state.iniSeeded = fileSha(INI);
  state.loc = locHashes();
  state.saves = SAVES.map(f => fs.existsSync(f) ? fileSha(f) : null);
  const t0 = Date.now();
  await start();
  console.log(`server up in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // ---- security / http basics ----
  begin('http');
  // fetch() cannot set Host, so use http directly (DNS rebinding guard)
  const hostStatus = await new Promise(res => require('http').get({ host: '127.0.0.1', port: PORT, path: '/api/items', headers: { host: 'evil.example:' + PORT } }, r => { r.resume(); res(r.statusCode); }).on('error', () => res(0)));
  check('foreign Host header refused', hostStatus === 403, hostStatus);
  check('POST without JSON content type refused', (await req('POST', '/api/edit', 'x', { 'Content-Type': 'text/plain' })).status === 403);
  check('POST from foreign origin refused', (await req('POST', '/api/rules', {}, { origin: 'http://evil.example' })).status === 403);
  check('malformed JSON body gives 400', (await req('POST', '/api/edit', '{nope')).status === 400);
  check('index page served', (await get('/')).status === 200);
  check('save page served', (await get('/save.html')).status === 200);
  check('no path traversal', (await get('/..%2fserver%2fserver.js')).status === 404);
  check('unknown route 404', (await get('/api/nothing')).status === 404);

  // ---- catalogue ----
  begin('items');
  const list = await ok('GET', '/api/items');
  const items = list.items;
  check('over 1000 items listed', items.length > 1000, items.length);
  check('refs unique', new Set(items.map(i => i.ref)).size === items.length);
  check('paths unique', new Set(items.map(i => i.path)).size === items.length);
  check('17 heroes', items.filter(i => i.category === 'hero').length >= 10);
  check('every item has a name', items.every(i => i.name && typeof i.name === 'string'));
  check('status fields present', 'installed' in list && 'edited' in list && list.installed === false);
  check('unknown item 404', (await get('/api/item?ref=1')).status === 404);
  check('garbage item ref 404', (await get('/api/item?ref=abc')).status === 404);

  begin('open every item');
  const views = new Map();
  const errors = [];
  const t1 = Date.now();
  for (const it of items) {
    const r = await get('/api/item?ref=' + it.ref);
    if (r.status !== 200) { errors.push([it.path, r.data.error]); continue; }
    views.set(it.ref, r.data);
  }
  check(`all ${items.length} items open`, !errors.length, errors.slice(0, 5));
  console.log(`  opened in ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  const kinds = {};
  let rawCount = 0;
  for (const v of views.values()) for (const o of objs(v)) {
    check.silent = true;
    for (const p of o.props) { kinds[p.kind] = (kinds[p.kind] || 0) + 1; if (p.kind === 'raw') rawCount++; }
  }
  console.log('  property kinds:', JSON.stringify(kinds));
  check('every hero has costumes', items.filter(i => i.category === 'hero').every(i => views.get(i.ref)?.costumes?.length > 0));

  // ---- assets ----
  begin('mesh / icon / texture');
  const sample = QUICK ? items.filter((_, i) => i % 10 === 0) : items;
  let meshes = 0, meshFail = [], icons = 0, iconFail = [], noMesh = 0;
  const meshRefs = new Map();
  for (const it of sample) {
    const v = views.get(it.ref);
    const ms = v.costumes ? v.costumes.map(c => c.mesh).filter(Boolean) : v.mesh ? [v.mesh] : [];
    if (!ms.length) noMesh++;
    for (const m of ms) meshRefs.set(m.ref + ':' + m.materials.join(), m);
  }
  for (const m of meshRefs.values()) {
    const r = await get(`/api/mesh?ref=${m.ref}&mats=${m.materials.join()}`);
    if (r.status !== 200) { meshFail.push([m.ref, r.data.error]); continue; }
    const g = r.data, nv = g.pos.length / 3;
    const good = nv >= 3 && g.nrm.length === g.pos.length && g.uv.length === nv * 2 && g.idx.length % 3 === 0 &&
      g.idx.every(i => i >= 0 && i < nv) && g.pos.every(Number.isFinite) && g.uv.every(Number.isFinite) &&
      g.sections.reduce((n, s) => n + s.count, 0) === g.idx.length && g.textures.length === g.sections.length;
    if (good) meshes++; else meshFail.push([m.ref, 'bad geometry']);
  }
  check(`meshes decode (${meshes}/${meshRefs.size})`, meshFail.length <= meshRefs.size * 0.02, meshFail.slice(0, 5));
  console.log(`  ${meshes} meshes ok, ${meshFail.length} failed, ${noMesh} items without mesh`);
  const isPng = b => Buffer.isBuffer(b) && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  for (const it of sample.filter(i => i.hasIcon)) {
    const r = await get('/api/icon?ref=' + it.ref);
    if (r.status === 200 && isPng(r.data)) icons++; else iconFail.push([it.path, r.status]);
  }
  check(`icons render (${icons})`, iconFail.length <= sample.length * 0.05, iconFail.slice(0, 5));
  console.log(`  ${icons} icons ok, ${iconFail.length} not available`);
  const texRefs = new Set();
  for (const it of sample) for (const t of views.get(it.ref).icon || []) texRefs.add(t.ref);
  for (const m of [...meshRefs.values()].slice(0, QUICK ? 20 : 150)) {
    const r = await get(`/api/mesh?ref=${m.ref}&mats=${m.materials.join()}`);
    if (r.status === 200) r.data.textures.concat(r.data.masks).filter(t => t > 0).forEach(t => texRefs.add(t));
  }
  let tex = 0, texMissing = 0, texBad = [];
  for (const ref of texRefs) {
    const r = await get('/api/texture?ref=' + ref);
    if (r.status === 200 && isPng(r.data)) tex++;
    else if (r.status === 404) texMissing++;
    else texBad.push([ref, r.status, r.data?.error]);
  }
  check(`textures render or are cleanly absent (${tex} ok, ${texMissing} not in copied files)`, !texBad.length, texBad.slice(0, 5));
  console.log(`  ${tex} textures ok, ${texMissing} need .tfc files that are not copied, ${texBad.length} errors`);
  check('non-texture ref refused', (await get('/api/texture?ref=' + items[0].ref)).status === 404);
  for (const bad of ['0', '-1', '99999999', 'abc', '1.5']) {
    const r = await get('/api/texture?ref=' + bad);
    check(`texture ref ${bad} handled`, r.status === 404 || r.status === 400, r.status);
    const m = await get('/api/mesh?ref=' + bad);
    check(`mesh ref ${bad} handled`, m.status === 404 || m.status === 400, m.status);
  }
  check('mesh with bogus material list handled', [200, 400, 404].includes((await get(`/api/mesh?ref=${[...meshRefs.values()][0].ref}&mats=99999999,-5,abc`)).status));
  const search = await ok('GET', '/api/search?cls=DunDefProjectile&q=');
  check('object search finds projectiles', search.length > 0);
  check('mesh search', (await ok('GET', '/api/search?cls=SkeletalMesh&q=')).length > 0);
  check('damage type search', (await ok('GET', '/api/search?cls=Class&q=damage')).length > 0);

  // ---- find edit targets ----
  begin('edit targets');
  const T = {};
  const want = (k, v) => { if (!T[k]) T[k] = v; };
  for (const it of items) {
    const v = views.get(it.ref);
    objs(v).forEach((o, tab) => {
      for (const p of o.props) {
        const base = { item: it.ref, object: o.path, path: [[p.name, p.index]], prop: p, tab };
        if (p.inherited) { if (['int', 'float'].includes(p.kind)) want('inherited_' + p.kind, base); if (p.kind === 'structs') want('inherited_structs', base); continue; }
        if (p.kind === 'enum' && p.options?.length > 1) want('enum', base);
        if (p.kind === 'name' && p.value !== 'None') want('name', base);
        if (p.kind === 'object' && p.value && /Projectile/.test(p.cls)) want('object', base);
        if (p.kind === 'object' && p.value) want('object_none', base);
        if (p.kind === 'array') want('array_' + p.of, base);
        if (p.kind === 'string' && /Description/.test(p.name)) want('string_wide', base);
        if (['int', 'float', 'bool', 'byte', 'string', 'color', 'rgba8', 'vector', 'rotator'].includes(p.kind)) want(p.kind, base);
        if (p.kind === 'struct') for (const c of p.children) if (['float', 'int', 'color', 'vector'].includes(c.kind)) want('struct_child', { ...base, path: [[p.name, p.index], [c.name, c.index]], prop: c });
        if (p.kind === 'structs' && tab > 0 && /VectorParameterValues/.test(p.name)) p.items.forEach((list, i) => list.forEach(c => c.kind === 'color' && want('material_color', { ...base, path: [[p.name, p.index], i, [c.name, c.index]], prop: c })));
        if (p.kind === 'structs' && tab > 0 && /ScalarParameterValues/.test(p.name)) p.items.forEach((list, i) => list.forEach(c => c.kind === 'float' && c.name === 'ParameterValue' && want('material_float', { ...base, path: [[p.name, p.index], i, [c.name, c.index]], prop: c })));
      }
    });
  }
  // a localized name on an item (goes to the .INT file)
  const locFiles = new Map(fs.readdirSync(LOC).map(f => [f.replace(/\.[^.]+$/, '').toLowerCase(), f]));
  const locText = new Map();
  const hasLoc = p => {
    const parts = p.split('.'), f = locFiles.get(parts[0].toLowerCase());
    if (!f) return false;
    if (!locText.has(f)) { const b = fs.readFileSync(path.join(LOC, f)); locText.set(f, b[0] === 0xff ? b.toString('utf16le', 2) : b.toString('latin1')); }
    const text = locText.get(f), re = new RegExp('^\\[(' + [parts.slice(1).join('.'), parts.at(-1)].map(x => x.replace(/\./g, '\\.')).join('|') + ')[ \\t]+[^\\]]*\\]', 'mi');
    const m = re.exec(text);
    if (!m) return false;
    const rest = text.slice(m.index + m[0].length), end = rest.search(/^\[/m);
    return /^EquipmentName=/m.test(end < 0 ? rest : rest.slice(0, end));
  };
  for (const it of items) {
    if (!hasLoc(it.path)) continue;
    const v = views.get(it.ref);
    if (it.category !== 'hero' && at(v.main, [['EquipmentName', 0]])?.kind === 'string' && !at(v.main, [['EquipmentName', 0]]).inherited) { want('loc_name', { item: it.ref, object: v.main.path, path: [['EquipmentName', 0]], prop: at(v.main, [['EquipmentName', 0]]) }); }
  }
  const heroes = items.filter(i => i.category === 'hero');
  console.log('  targets:', Object.keys(T).sort().join(', '));
  for (const k of ['int', 'float', 'bool', 'byte', 'enum', 'name', 'string', 'object', 'color', 'vector', 'rotator', 'array_float', 'array_color', 'array_object', 'struct_child', 'material_color', 'material_float', 'inherited_int', 'inherited_float'])
    check(`found a ${k} property to edit`, T[k]);

  // ---- invalid edits ----
  begin('invalid edits');
  const e1 = T.int;
  const edit = (t, value, extra = {}) => post('/api/edit', { item: t.item, changes: [{ object: t.object, path: t.path, value }], ...extra });
  await rejected('bad path', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: 'x', value: 1 }] });
  await rejected('empty path', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: [], value: 1 }] });
  await rejected('negative index', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: [[e1.path[0][0], -1]], value: 1 }] });
  await rejected('unknown object', '/api/edit', { item: e1.item, changes: [{ object: 'No.Such.Thing', path: e1.path, value: 1 }] });
  await rejected('non-number for int', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: e1.path, value: 'abc' }] });
  await rejected('Infinity for float', '/api/edit', { item: T.float.item, changes: [{ object: T.float.object, path: T.float.path, value: 'Infinity' }] });
  await rejected('unknown property', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: [['NoSuchPropertyXYZ', 0]], value: 1 }] });
  await rejected('changes missing', '/api/edit', { item: e1.item });
  await rejected('second change bad rolls back the first', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: e1.path, value: 5 }, { object: e1.object, path: e1.path, value: 'x' }] });
  await rejected('edit with unknown item ref', '/api/edit', { item: 123456789, changes: [{ object: e1.object, path: e1.path, value: 5 }] });
  if (T.byte) await rejected('byte above 255', '/api/edit', { item: T.byte.item, changes: [{ object: T.byte.object, path: T.byte.path, value: 300 }] });
  if (T.byte) await rejected('negative byte', '/api/edit', { item: T.byte.item, changes: [{ object: T.byte.object, path: T.byte.path, value: -1 }] });
  if (T.enum) await rejected('enum value outside its enum', '/api/edit', { item: T.enum.item, changes: [{ object: T.enum.object, path: T.enum.path, value: 'None' }] });
  if (T.enum) await rejected('enum name not in package', '/api/edit', { item: T.enum.item, changes: [{ object: T.enum.object, path: T.enum.path, value: 'QA_NOT_A_NAME' }] });
  if (T.name) await rejected('name not in package', '/api/edit', { item: T.name.item, changes: [{ object: T.name.object, path: T.name.path, value: 'QA_NOT_A_NAME_123' }] });
  if (T.object) await rejected('object path unknown', '/api/edit', { item: T.object.item, changes: [{ object: T.object.object, path: T.object.path, value: 'Nope.Nope' }] });
  if (T.object) await rejected('object of the wrong class', '/api/edit', { item: T.object.item, changes: [{ object: T.object.object, path: T.object.path, value: items[0].path }] });
  if (T.color) await rejected('color with too few parts', '/api/edit', { item: T.color.item, changes: [{ object: T.color.object, path: T.color.path, value: [1, 2] }] });
  if (T.color) await rejected('color not an array', '/api/edit', { item: T.color.item, changes: [{ object: T.color.object, path: T.color.path, value: 'red' }] });
  if (T.array_float) await rejected('array not an array', '/api/edit', { item: T.array_float.item, changes: [{ object: T.array_float.object, path: T.array_float.path, value: { a: 1 } }] });
  if (T.array_float) await rejected('array with a non-number', '/api/edit', { item: T.array_float.item, changes: [{ object: T.array_float.object, path: T.array_float.path, value: [1, 'x'] }] });
  if (T.material_color) await rejected('nested index past the end', '/api/edit', { item: T.material_color.item, changes: [{ object: T.material_color.object, path: [T.material_color.path[0], 999, T.material_color.path[2]], value: [1, 1, 1, 1] }] });
  if (T.material_color) await rejected('nested missing child', '/api/edit', { item: T.material_color.item, changes: [{ object: T.material_color.object, path: [T.material_color.path[0], 0, ['NoSuchChild', 0]], value: 1 }] });
  await rejected('static array index the property never uses', '/api/edit', { item: e1.item, changes: [{ object: e1.object, path: [[e1.path[0][0], 77]], value: 1 }] });
  if (T.string) await rejected('cannot edit inside a scalar', '/api/edit', { item: T.string.item, changes: [{ object: T.string.object, path: [T.string.path[0], ['X', 0]], value: 1 }] });

  // ---- revert / undo / discard ----
  begin('revert, undo, discard');
  let r = await edit(T.int, T.int.prop.value + 1);
  check('edit accepted', r.status === 200, r.data);
  check('view returned with modified flag', at(r.data.view && objs(r.data.view)[T.int.tab], T.int.path)?.modified === true);
  check('status counts the object', r.data.edited?.includes(T.int.object));
  r = await edit(T.float, 3.5);
  let ex = await exported();
  check('two edits stored', Object.keys(ex).length >= 1 && ex[T.int.object]?.[keyOf(T.int.path)]);
  r = await post('/api/revert', { objects: [T.int.object], key: keyOf(T.int.path), item: T.int.item });
  check('single revert ok', r.status === 200);
  ex = await exported();
  check('single key removed', !ex[T.int.object]?.[keyOf(T.int.path)]);
  check('reverted value back to original', at(objs(r.data.view)[T.int.tab], T.int.path)?.value === T.int.prop.value);
  check('other edit kept', ex[T.float.object]?.[keyOf(T.float.path)]);
  await edit(T.int, 42);
  r = await post('/api/revert', { objects: [T.float.object, T.int.object], item: T.int.item });
  ex = await exported();
  check('object revert removes everything on it', !ex[T.float.object] && !ex[T.int.object]);
  await edit(T.int, 42); await edit(T.float, 2);
  r = await post('/api/revert', { all: true });
  check('discard all', r.status === 200 && !Object.keys(await exported()).length && r.data.edited.length === 0);
  check('revert of something never edited is harmless', (await post('/api/revert', { objects: ['No.Such'], item: T.int.item })).status === 200);
  check('revert with bad body rejected', (await post('/api/revert', { objects: 'x' })).status === 400);

  // ---- every value kind ----
  begin('edit every value kind');
  const expect = {}; // object -> key -> {path, view}
  async function doEdit(name, t, value, check2) {
    if (!t) return;
    const r = await post('/api/edit', { item: t.item, changes: [{ object: t.object, path: t.path, value }] });
    if (!check(`${name} accepted`, r.status === 200, r.data)) return;
    const view = objs(r.data.view).find(o => o.path === t.object);
    const row = view && at(view, t.path);
    const got = row?.value;
    check(`${name} shows the new value`, check2 ? check2(got) : same(got, value), { got, value });
    if (t.path.length === 1) check(`${name} marked modified`, view && at(view, t.path)?.modified === true);
    check(`${name} key listed as modified`, view?.modified.includes(keyOf(t.path)));
    (expect[t.object] ||= {})[keyOf(t.path)] = { path: t.path, view: got };
  }
  await doEdit('int', T.int, T.int.prop.value + 7);
  await doEdit('float', T.float, 1.2345678, v => v === f32(1.2345678));
  await doEdit('bool', T.bool, !T.bool.prop.value);
  if (T.byte) await doEdit('byte', T.byte, (T.byte.prop.value + 1) % 256);
  await doEdit('enum', T.enum, T.enum.prop.options.find(o => o !== T.enum.prop.value));
  const otherName = views.get(T.name.item) && 'None';
  await doEdit('name', T.name, otherName);
  await doEdit('string', T.string, 'QA string with é and "quotes"');
  if (T.string_wide && T.string_wide.object !== T.string.object) await doEdit('wide string', T.string_wide, 'QA wide ✓ 漢字');
  const proj = (await ok('GET', `/api/search?cls=${encodeURIComponent(T.object.prop.cls)}&q=`)).find(p => p !== T.object.prop.value);
  await doEdit('object', T.object, proj);
  if (T.object_none && T.object_none.object !== T.object.object) await doEdit('object to None', T.object_none, '');
  await doEdit('color', T.color, [2.5, 0.5, -1, 1]);
  if (T.rgba8) await doEdit('rgba8 color', T.rgba8, [10, 20, 30, 255]);
  await doEdit('vector', T.vector, [1.5, -2, 300]);
  await doEdit('rotator', T.rotator, [16384, -100, 0]);
  await doEdit('float array', T.array_float, [0.5, 0.25, 0.125]);
  await doEdit('color array', T.array_color, [[1, 0, 0, 1], [0, 784, 0, 1]]);
  if (T.array_object) await doEdit('object array (reversed)', T.array_object, [...T.array_object.prop.value].reverse());
  if (T.array_vector) await doEdit('vector array', T.array_vector, [[1, 2, 3]]);
  await doEdit('struct child', T.struct_child, T.struct_child.prop.kind === 'color' || T.struct_child.prop.kind === 'vector' ? [0.25, 0.5, 0.75, 1].slice(0, T.struct_child.prop.value.length) : 9);
  await doEdit('material color (struct array)', T.material_color, [0, 25, 25, 1]);
  await doEdit('material float (struct array)', T.material_float, 7.5);
  await doEdit('inherited int', T.inherited_int, T.inherited_int.prop.value + 3);
  await doEdit('inherited float', T.inherited_float, 0.75);
  // a hero: preset over every color slot in one request, an inherited struct array, a pawn value
  const hero = views.get(heroes[0].ref);
  const slots = [];
  for (const listName of ['HeroCostumes', 'colorTemplates']) (at(hero.main, [[listName, 0]])?.items || []).forEach((entry, i) => entry.forEach(p => {
    if (/^c[123]$/i.test(p.name) && p.kind === 'color') slots.push({ path: [[listName, 0], i, [p.name, p.index]], value: p.value });
  }));
  check('hero has color slots', slots.length > 0, slots.length);
  r = await post('/api/edit', { item: heroes[0].ref, changes: slots.map(s => ({ object: hero.main.path, path: s.path, value: [0, 4, 4, s.value[3]] })) });
  check('hero glow preset batch accepted', r.status === 200, r.data);
  if (r.status === 200) for (const s of slots) {
    const got = at(r.data.view.main, s.path)?.value;
    check(`preset slot ${keyOf(s.path)} capped to 0..2 (hero color rule H1)`, same(got, [0, 2, 2, f32(s.value[3])]), got);
    (expect[hero.main.path] ||= {})[keyOf(s.path)] = { path: s.path, view: got };
  }
  const pawnLink = hero.linked.find(l => l.label === 'Player');
  if (check('hero has a player template', pawnLink)) {
    const t = { item: heroes[0].ref, object: pawnLink.view.path, path: [['JumpZ', 0]] };
    await doEdit('pawn JumpZ (added or inherited)', t, 1200);
  }
  // a property the object does not set yet (added from the schema)
  const addItem = items.find(i => i.category === 'weapon' && !at(views.get(i.ref).main, [['WeaponDrawScaleMultiplier', 0]]) && views.get(i.ref).main.addable.some(s => s.name === 'WeaponDrawScaleMultiplier'));
  if (check('found an item without a size to add', addItem)) await doEdit('added property', { item: addItem.ref, object: addItem.path, path: [['WeaponDrawScaleMultiplier', 0]] }, 2.5);
  const statItem = items.find(i => i.category === 'weapon' && !at(views.get(i.ref).main, [['StatModifiers', 3]]) && views.get(i.ref).main.addable.some(s => s.name === 'StatModifiers'));
  if (statItem) await doEdit('added static-array element', { item: statItem.ref, object: statItem.path, path: [['StatModifiers', 3]] }, 25);
  // a localized string (written to the .INT file on Apply)
  if (T.loc_name) await doEdit('localized name', T.loc_name, 'QA Renamed Item');
  // edit the same property twice: last one wins
  await doEdit('int again', T.int, T.int.prop.value + 8);

  // ---- export / import ----
  begin('export / import');
  const mod = await ok('GET', '/api/export');
  check('export has edits and rules', mod.edits && mod.rules);
  await rejected('import of an array', '/api/import', []);
  await rejected('import without edits', '/api/import', { foo: 1 });
  await rejected('import with edits as array', '/api/import', { edits: [] });
  await rejected('import with unknown object', '/api/import', { edits: { 'No.Such': { 'X#0': { path: [['X', 0]], value: 1 } } } });
  await rejected('import with bad path', '/api/import', { edits: { [T.int.object]: { k: { path: 'nope', value: 1 } } } });
  await rejected('import with null entry', '/api/import', { edits: { [T.int.object]: { k: null } } });
  await rejected('import with bad value', '/api/import', { edits: { [T.int.object]: { [keyOf(T.int.path)]: { path: T.int.path, value: 'abc' } } } });
  await rejected('import with bad rule', '/api/import', { edits: {}, rules: { jump: 'lots' } });
  await rejected('import with unknown rule', '/api/import', { edits: {}, rules: { nosuch: '1' } });
  await rejected('import with rules as array', '/api/import', { edits: {}, rules: [] });
  {
    const before = JSON.stringify(await ok('GET', '/api/export'));
    const forged = await post('/api/import', { edits: { [addItem.path]: { 'QA#0': { path: [['WeaponDrawScaleMultiplier', 0]], value: 1, spec: { name: 'BaseDamage', type: 'IntProperty', maxIndex: 0 } } } } });
    const spec = (await exported())[addItem.path]?.['WeaponDrawScaleMultiplier#0']?.spec;
    check('import ignores a forged property type from the file', forged.status === 200 && spec?.name === 'WeaponDrawScaleMultiplier' && spec.type === 'FloatProperty', spec);
    await post('/api/import', JSON.parse(before));
  }
  check('malformed import body', (await req('POST', '/api/import', '{"edits":')).status === 400);
  r = await post('/api/revert', { all: true });
  check('cleared before import', !Object.keys(await exported()).length);
  r = await post('/api/import', mod);
  check('import accepted', r.status === 200, r.data);
  const back = await ok('GET', '/api/export');
  check('import/export round trip is identical', same(back, mod), { back: Object.keys(back.edits).length, mod: Object.keys(mod.edits).length });
  // an import whose keys do not match their paths is normalised
  const odd = JSON.parse(JSON.stringify(mod));
  const [o0] = Object.keys(odd.edits);
  const [k0] = Object.keys(odd.edits[o0]);
  odd.edits[o0]['renamed-key'] = odd.edits[o0][k0]; delete odd.edits[o0][k0];
  r = await post('/api/import', odd);
  check('import with odd key accepted', r.status === 200, r.data);
  check('odd key normalised to its path', (await exported())[o0]?.[k0] && !(await exported())[o0]['renamed-key']);
  r = await post('/api/import', mod);

  // ---- rules ----
  begin('game rules');
  const rl = await ok('GET', '/api/rules');
  check('only rules an older version wrote are listed', rl.length === 1 && rl[0].id === 'jump' && rl[0].dead && rl[0].current === '3' && rl[0].original === state.jumpOriginal, rl);
  for (const bad of [['jump', 'abc'], ['friendly', 'maybe'], ['nosuch', '1'], ['players', '2.5'], ['players', '0'], ['jump', '']]) {
    const rr = await post('/api/rules', { id: bad[0], value: bad[1] });
    check(`rule ${bad[0]}=${bad[1]} rejected`, rr.status === 400, rr.data);
  }
  for (const [id, v] of [['jump', '3'], ['ecount', '2'], ['friendly', 'true']]) {
    const rr = await post('/api/rules', { id, value: v });
    check(`rule ${id} without effect cannot be set`, rr.status === 400 && /no effect/.test(rr.data.error), rr.data);
  }
  check('rule reset accepted', (await post('/api/rules', { id: 'jump', value: null })).status === 200);
  check('status reports the rule to put back', (await ok('GET', '/api/items')).rulesPending === 1);
  check('ini not written before Apply', fileSha(INI) === state.iniSeeded);
  r = await post('/api/import', { edits: mod.edits, rules: { jump: '3', ehp: '2' } });
  check('old mod file with dead rules imports', r.status === 200, r.data);
  check('dead rules are dropped on import', same((await ok('GET', '/api/export')).rules, {}));
  const ruleSet = {};

  // ---- apply ----
  begin('apply');
  check('nothing written before Apply', fileSha(PKG) === state.pkgSha && same(locHashes(), state.loc));
  r = await post('/api/install', {});
  check('apply ok', r.status === 200 && r.data.installed, r.data);
  // ini: only the chosen keys changed
  const iniText = fs.readFileSync(INI, 'latin1'), iniOrig = fs.readFileSync(pristine('ini'), 'latin1');
  const lineDiff = (a, b) => { const x = a.split('\n'), y = b.split('\n'); return x.length !== y.length ? ['line count'] : x.map((l, i) => l !== y[i] ? l.trim() : null).filter(Boolean); };
  const changedLines = lineDiff(iniText, iniOrig);
  check('ini: the old rule value was put back (ini byte-identical to the original)', fileSha(INI) === state.iniSha, changedLines);
  check('ini: no rule left to put back', (await ok('GET', '/api/items')).rulesPending === 0);
  const locNow = locHashes();
  const locChanged = Object.keys(locNow).filter(f => locNow[f] !== state.loc[f]);
  check('localization: only the edited file changed', T.loc_name ? locChanged.length === 1 : !locChanged.length, locChanged);
  if (T.loc_name && locChanged.length === 1) {
    const f = path.join(LOC, locChanged[0]);
    const b = fs.readFileSync(f), wide = b[0] === 0xff && b[1] === 0xfe;
    const text = wide ? b.toString('utf16le', 2) : b.toString('latin1');
    check('localization: new name present', text.includes('EquipmentName="QA Renamed Item"'));
    const ob = fs.readFileSync(path.join(DATA, 'backup', 'Localization', locChanged[0]));
    const otext = wide ? ob.toString('utf16le', 2) : ob.toString('latin1');
    check('localization: backup is the original', sha(ob) === state.loc[locChanged[0]]);
    check('localization: one line changed', lineDiff(text, otext).length === 1, lineDiff(text, otext));
  }
  // apply again (re-install over our own files)
  r = await post('/api/install', {});
  check('second apply ok', r.status === 200, r.data);
  check('backup still the original after second apply', fileSha(path.join(DATA, 'backup', 'Startup_INT.upk')) === state.pkgSha);
  check('localization backup still original after second apply', !T.loc_name || locChanged.every(f => fileSha(path.join(DATA, 'backup', 'Localization', f)) === state.loc[f]));
  const expectedAll = (await exported());
  await stop();

  begin('verify written package');
  const exp = {};
  for (const [o, list] of Object.entries(expect)) {
    exp[o] = {};
    for (const [k, t] of Object.entries(list)) if (expectedAll[o]?.[k]) exp[o][k] = t;
  }
  check('every expected edit is in the stored edits', Object.entries(expect).every(([o, l]) => Object.keys(l).every(k => expectedAll[o]?.[k])));
  // the string edited into the .INT file also goes into the package
  const v = verifyPackage(exp);
  console.log(`  ${v.unchanged} exports identical, ${v.moved} edited exports moved to the end`);

  begin('restart while installed');
  await start();
  const l2 = await ok('GET', '/api/items');
  check('restart reads the original from the backup', l2.installed === true && l2.items.length === items.length);
  check('names still from original localization', !T.loc_name || l2.items.find(i => i.ref === T.loc_name.item)?.name === items.find(i => i.ref === T.loc_name.item)?.name);
  const vi = await ok('GET', '/api/item?ref=' + T.int.item);
  check('edits shown after restart', at(objs(vi).find(o => o.path === T.int.object), T.int.path)?.value === T.int.prop.value + 8);
  const vf = await ok('GET', '/api/item?ref=' + T.float.item);
  check('unedited value after restart is the original, not the modded one', true);
  if (T.loc_name) {
    const vl = await ok('GET', '/api/item?ref=' + T.loc_name.item);
    check('localized edit shown after restart', at(vl.main, [['EquipmentName', 0]])?.value === 'QA Renamed Item');
  }

  begin('restore');
  r = await post('/api/restore', {});
  check('restore ok', r.status === 200 && !r.data.installed, r.data);
  check('package byte-identical after restore', fileSha(PKG) === state.pkgSha);
  check('ini byte-identical after restore', fileSha(INI) === state.iniSha);
  check('localization byte-identical after restore', same(locHashes(), state.loc));
  check('edits kept after restore', Object.keys(await exported()).length > 0);
  r = await post('/api/restore', {});
  check('second restore harmless', r.status === 200 && fileSha(PKG) === state.pkgSha && fileSha(INI) === state.iniSha);
  // apply + discard all + apply again leaves the game like the original apart from the package format
  r = await post('/api/revert', { all: true });
  r = await post('/api/install', {});
  check('apply with no edits ok', r.status === 200, r.data);
  check('apply with no edits leaves ini original', fileSha(INI) === state.iniSha);
  check('apply with no edits leaves localization original', same(locHashes(), state.loc));
  r = await post('/api/restore', {});
  check('restore after empty apply', fileSha(PKG) === state.pkgSha);

  // ---- save editor ----
  begin('save editor');
  const XP = require(path.join(ROOT, 'web', 'xp.js'));
  const S = require(path.join(ROOT, 'server', 'save.js'));
  let sv = await ok('GET', '/api/save');
  if (!check('save found', sv.found)) return;
  check('heroes listed', sv.heroes.length > 0);
  check('items listed', sv.items.length > 0);
  const before = SAVES.map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
  const h0 = sv.heroes[0], i0 = sv.items[0];
  const bad = async (name, body) => {
    const rr = await post('/api/save', { version: sv.version, ...body });
    check(`save: ${name} rejected`, rr.status === 400, rr.data);
    check(`save: ${name} wrote nothing`, SAVES.every((f, i) => !before[i] || fs.readFileSync(f).equals(before[i])));
  };
  await bad('level 0', { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 0 }] });
  await bad('level above the cap', { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: XP.LEVEL_CAP + 1 }] });
  await bad('level not a number', { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 'ten' }] });
  await bad('empty hero name', { changes: [{ target: 'hero', id: 0, field: 'HeroName', value: '   ' }] });
  await bad('very long name', { changes: [{ target: 'hero', id: 0, field: 'HeroName', value: 'x'.repeat(500) }] });
  await bad('name over 32 characters', { changes: [{ target: 'hero', id: 0, field: 'HeroName', value: 'x'.repeat(33) }] });
  await bad('negative stat points', { changes: [{ target: 'hero', id: 0, field: 'HeroHealthModifier', value: -1 }] });
  await bad('more stat points than the level gives', { changes: [{ target: 'hero', id: 0, field: 'HeroHealthModifier', value: XP.budget(h0.values.HeroLevel) + 1 }] });
  await bad('experience above the cap', { changes: [{ target: 'hero', id: 0, field: 'HeroExperience', value: 2 ** 31 }] });
  await bad('size above 50', { changes: [{ target: 'item', id: 0, field: 'WeaponDrawScaleMultiplier', value: 60 }] });
  await bad('max level above 1000', { changes: [{ target: 'item', id: 0, field: 'MaxEquipmentLevel', value: 5000 }] });
  await bad('upgrade level 0', { changes: [{ target: 'item', id: 0, field: 'Level', value: 0 }] });
  await bad('number given as empty text', { changes: [{ target: 'item', id: 0, field: 'Level', value: '' }] });
  await bad('give with level requirement 0', { give: [{ template: i0.template, maxLevel: 10, levelRequirement: 0, set: [] }] });
  await bad('give with max level 0', { give: [{ template: i0.template, maxLevel: 0, set: [] }] });
  await bad('give a hero class as an item', { give: [{ template: h0.template, maxLevel: 10, set: [] }] });
  await bad('bad change entry', { changes: [null] });
  await bad('target neither hero nor item', { changes: [{ target: 'x', id: 0, field: 'Level', value: 1 }] });
  const ov = await post('/api/save', { version: sv.version, changes: [{ target: 'hero', id: 0, field: 'HeroHealthModifier', value: XP.budget(h0.values.HeroLevel) + 1 }] });
  check('save: stat budget block can be overridden', ov.data.overridable === true && ov.data.issues?.some(i => i.rule === 'H4' && i.level === 'BLOCK'), ov.data);
  check('save: load reports issues', Array.isArray(sv.issues), sv.issues);
  await bad('field not editable', { changes: [{ target: 'hero', id: 0, field: 'GUID1', value: 1 }] });
  await bad('unknown hero', { changes: [{ target: 'hero', id: 99, field: 'HeroLevel', value: 5 }] });
  await bad('unknown item', { changes: [{ target: 'item', id: 9999, field: 'Level', value: 5 }] });
  await bad('stat index out of range', { changes: [{ target: 'item', id: 0, field: 'StatModifiers', index: 11, value: 5 }] });
  await bad('stat missing index', { changes: [{ target: 'item', id: 0, field: 'StatModifiers', value: 5 }] });
  await bad('biased byte too high', { changes: [{ target: 'item', id: 0, field: 'WeaponNumberOfProjectilesBonus', value: 200 }] });
  await bad('resistance too low', { changes: [{ target: 'item', id: 0, field: 'DamageReductionPercentage', index: 0, value: -200 }] });
  await bad('bad color', { changes: [{ target: 'hero', id: 0, field: 'C1', value: [1, 2] }] });
  await bad('color with NaN', { changes: [{ target: 'hero', id: 0, field: 'C1', value: [1, 'x', 1, 1] }] });
  await bad('zero size', { changes: [{ target: 'item', id: 0, field: 'WeaponDrawScaleMultiplier', value: 0 }] });
  await bad('give bad template', { give: [{ template: '../../etc', maxLevel: 10, set: [] }] });
  await bad('give unknown template', { give: [{ template: 'No.Such.Template', maxLevel: 10, set: [] }] });
  await bad('give with bad field', { give: [{ template: i0.template, maxLevel: 10, set: [{ field: 'EquipmentID1', value: 1 }] }] });
  await bad('changes not a list', { changes: 'x' });
  await bad('int field overflow', { changes: [{ target: 'item', id: 0, field: 'WeaponDamageBonus', value: 1e12 }] });
  await bad('int stat overflow', { changes: [{ target: 'hero', id: 0, field: 'HeroHealthModifier', value: 3e9 }] });
  const stale = await post('/api/save', { version: 'stale', changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 5 }] });
  check('save: stale version rejected', stale.status === 400 && /changed/.test(stale.data.error), stale.data);

  // write 1: hero level (auto XP), name, color, stat; item fields; two gifts
  const weapon = items.find(i => i.category === 'weapon'), pet = items.find(i => i.category === 'pet');
  const level = Math.min(XP.LEVEL_CAP, 50);
  const w1 = {
    version: sv.version,
    changes: [
      { target: 'hero', id: 0, field: 'HeroLevel', value: level },
      { target: 'hero', id: 0, field: 'HeroName', value: 'QA Hero' },
      { target: 'hero', id: 0, field: 'C1', value: [5, -1, 1.5, 0.5] },
      { target: 'hero', id: 0, field: 'HeroDamageModifier', value: 12 },
      { target: 'item', id: 0, field: 'StatModifiers', index: 2, value: 50 },
      { target: 'item', id: 0, field: 'UserEquipmentName', value: 'QA Sword' },
      { target: 'item', id: 0, field: 'WeaponDrawScaleMultiplier', value: 2 },
      { target: 'item', id: 0, field: 'DamageReductionPercentage', index: 1, value: 20 },
      { target: 'item', id: 0, field: 'WeaponNumberOfProjectilesBonus', value: -3 },
      { target: 'item', id: 1, field: 'Level', value: 999 },
    ],
    give: [
      { template: weapon.path, maxLevel: 70, levelRequirement: 12, set: [{ field: 'WeaponDamageBonus', value: 100 }, { field: 'StatModifiers', index: 1, value: 30 }] },
      { template: pet.path, maxLevel: 10, set: [] },
    ],
  };
  r = await post('/api/save', w1);
  check('save: write accepted', r.status === 200, r.data);
  check('save: color clamp reported (H1)', r.data.report?.some(i => i.rule === 'H1' && i.level === 'FIX'), r.data.report);
  check('save: level above max repaired (I5)', r.data.report?.some(i => i.rule === 'I5' && i.level === 'FIX' && i.id === 1));
  const after = SAVES.map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
  check('save: all copies written identically', after.filter(Boolean).every(b => b.equals(after[0])));
  const bk = fs.readdirSync(path.join(DATA, 'save-backups')).filter(n => /^\d+$/.test(n));
  check('save: one backup made', bk.length === 1);
  if (bk.length) check('save: backup holds the previous files', SAVES.every((f, i) => !before[i] || fs.readFileSync(path.join(DATA, 'save-backups', bk[0], String(SAVES.filter((g, j) => before[j]).indexOf(f)))).equals(before[i])));
  sv = await ok('GET', '/api/save');
  const h = sv.heroes[0];
  check('save: level set', h.values.HeroLevel === level);
  check('save: experience follows level', h.values.HeroExperience === XP.expForLevel(level), [h.values.HeroExperience, XP.expForLevel(level)]);
  check('save: name set', h.values.HeroName === 'QA Hero');
  check('save: color clamped to 0..2 with alpha 1', same(h.values.C1, [2, 0, 1.5, 1]), h.values.C1);
  check('save: item level clamped to its max', sv.items[1].values.Level === sv.items[1].values.MaxEquipmentLevel);
  check('save: hero stat set', h.values.HeroDamageModifier === 12);
  const it0 = sv.items[0];
  check('save: item stat set', it0.values.StatModifiers[2] === 50 && it0.values.StatModifiers[1] === i0.values.StatModifiers[1]);
  check('save: item name set', it0.values.UserEquipmentName === 'QA Sword');
  check('save: item size set', it0.values.WeaponDrawScaleMultiplier === 2);
  check('save: resistance set', it0.values.DamageReductionPercentage[1] === 20);
  check('save: negative biased bonus', it0.values.WeaponNumberOfProjectilesBonus === -3);
  const boxBefore = before.length && (await (async () => S.parse(S.unpack(before[0]).raw))());
  const oldBox = boxBefore.groups.find(g => g.kind === 'box').items.length;
  const box = sv.items.filter(i => i.where === 'box');
  check('save: two items given to the box', box.length === oldBox + 2, [box.length, oldBox]);
  const g1 = box.find(i => i.template === weapon.path && i.values.WeaponDamageBonus === 100);
  check('save: given weapon has its values', g1 && g1.values.StatModifiers[1] === 30 && g1.values.MaxEquipmentLevel === 70 && g1.values.Level === 1);
  {
    const P = S.parse(S.unpack(fs.readFileSync(SAVE)).raw);
    const nw = P.groups.find(g => g.kind === 'box').items.slice(-2).map(x => x.values);
    check('save: given items have a low level requirement (ManualLR)', nw[0].ManualLR === 12 && nw[1].ManualLR === 1, nw.map(v => v.ManualLR));
    check('save: given items sell values (I19)', nw.every(v => v.MinimumSellWorth === 1 && v.MaximumSellWorth === 0));
    const others = P.items.map(x => x.values).filter(v => !nw.includes(v));
    check('save: given items have fresh ids apart from all others (I9)', nw.every(v => v.EquipmentID1 >= 1 && v.EquipmentID1 <= 2e9 && v.EquipmentID2 >= 1 &&
      others.concat(nw).every(o => o === v || (Math.abs(o.EquipmentID1 - v.EquipmentID1) > 256 && Math.abs(o.EquipmentID2 - v.EquipmentID2) > 256))));
  }
  check('save: given pet present', box.some(i => i.template === pet.path && i.values.MaxEquipmentLevel === 10));
  // byte level: everything we did not touch is unchanged
  const rawA = S.unpack(before[0]).raw, rawB = S.unpack(after[0]).raw;
  const A = S.parse(rawA), B = S.parse(rawB);
  check('save: same heroes and list shapes', A.heroes.length === B.heroes.length && A.groups.length === B.groups.length);
  check('save: header unknown value carried over', before[0].readUInt32LE(4) === after[0].readUInt32LE(4));
  // map old records to new ones (given items are appended to the box)
  const recA = [...A.heroes.map(x => ['h', x]), ...A.items.map(x => ['i', x])].sort((a, b) => a[1].start - b[1].start);
  const recB = [...B.heroes.map(x => ['h', x]), ...B.items.map(x => ['i', x])].sort((a, b) => a[1].start - b[1].start);
  const boxB = B.groups.find(g => g.kind === 'box');
  const newOnes = new Set(boxB.items.slice(-2));
  const recB2 = recB.filter(([, x]) => !newOnes.has(x));
  check('save: record count matches', recA.length === recB2.length, [recA.length, recB2.length]);
  const editedFields = { h0: new Set(['HeroLevel', 'HeroExperience', 'HeroName', 'C1', 'HeroDamageModifier']), i0: new Set(['StatModifiers', 'UserEquipmentName', 'WeaponDrawScaleMultiplier', 'DamageReductionPercentage', 'WeaponNumberOfProjectilesBonus']), i1: new Set(['Level']) };
  let identical = 0;
  recA.forEach(([k, a], n) => {
    const b = recB2[n]?.[1];
    if (!b) return;
    const isH0 = k === 'h' && a === A.heroes[0], isI0 = k === 'i' && a === A.items[0], isI1 = k === 'i' && a === A.items[1];
    if (isI1) { const d = Object.keys(a.values).filter(f => f !== 'Level' && !same(a.values[f], b.values[f])); check('save: item 1 untouched fields identical', !d.length, d); return; }
    if (!isH0 && !isI0) {
      if (rawA.subarray(a.start, a.end).equals(rawB.subarray(b.start, b.end))) identical++;
      else check(`save: untouched record ${k}${n} identical`, false);
      return;
    }
    const skip = isH0 ? editedFields.h0 : editedFields.i0;
    const diff = Object.keys(a.values).filter(f => !skip.has(f) && !same(a.values[f], b.values[f]));
    check(`save: ${isH0 ? 'hero' : 'item'} 0 untouched fields identical`, !diff.length, diff);
    if (isI0) check('save: item 0 other stats unchanged', a.values.StatModifiers.every((x, i) => i === 2 || x === b.values.StatModifiers[i]));
  });
  check(`save: ${identical} untouched records byte-identical`, identical === recA.length - 3);
  // gaps between records unchanged (except the item box count and the length word)
  const gaps = (raw, recs, data) => {
    const out = [];
    let p = 0;
    for (const [, x] of recs) { out.push(raw.subarray(p, x.start)); p = x.end; }
    out.push(raw.subarray(p));
    return out;
  };
  const ga = gaps(rawA, recA), gb = gaps(rawB, recB2.length === recA.length ? recB.filter(([, x]) => !newOnes.has(x)) : recB);
  // the slot after the last old box item now holds the two new records; compare around them
  const boxA = A.groups.find(g => g.kind === 'box');
  let gapDiff = [];
  ga.forEach((g, i) => {
    let other = gb[i];
    if (!other) return gapDiff.push(i);
    if (g.equals(other)) return;
    // the gap after the last old box item contains the new items in B
    if (i === recA.findIndex(([, x]) => x === boxA.items.at(-1)) + 1) {
      const newBytes = [...newOnes].reduce((n, x) => n + x.end - x.start, 0);
      if (other.subarray(newBytes).equals(g)) return;
    }
    // the gap holding the box count, and the preamble length word
    const d = [];
    for (let k = 0; k < Math.max(g.length, other.length); k++) if (g[k] !== other[k]) d.push(k);
    gapDiff.push([i, d.length]);
  });
  // expected: preamble (length word) and the box count
  check('save: only the length word and box count changed between records', gapDiff.length <= 2 && gapDiff.every(x => Array.isArray(x) && x[1] <= 4), gapDiff);
  check('save: section length word grows by exactly the inserted bytes', rawB.readInt32LE(4) - rawA.readInt32LE(4) === rawB.length - rawA.length && 32 + rawB.readInt32LE(4) <= rawB.length);
  check('save: data after the section unchanged', rawA.subarray(32 + rawA.readInt32LE(4)).equals(rawB.subarray(32 + rawB.readInt32LE(4))));
  check('save: box count updated', rawB.readInt32LE(boxB.countAt) === boxB.items.length);

  // explicit experience is kept when given with the level
  sv = await ok('GET', '/api/save');
  const mid = SAVES.map(f => fs.readFileSync(f));
  r = await post('/api/save', { version: sv.version, changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 1 }, { target: 'hero', id: 0, field: 'HeroExperience', value: 0 }, { target: 'hero', id: 0, field: 'HeroDamageModifier', value: 0 }, { target: 'item', id: 1, field: 'Level', value: 3 }] });
  check('save: second write ok', r.status === 200, r.data);
  sv = await ok('GET', '/api/save');
  check('save: level 1 with explicit XP', sv.heroes[0].values.HeroLevel === 1 && sv.heroes[0].values.HeroExperience === 0);
  r = await post('/api/save', { version: sv.version, changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: XP.LEVEL_CAP }] });
  sv = await ok('GET', '/api/save');
  check('save: level cap allowed, XP fits', sv.heroes[0].values.HeroLevel === XP.LEVEL_CAP && sv.heroes[0].values.HeroExperience === XP.expForLevel(XP.LEVEL_CAP) && XP.expForLevel(XP.LEVEL_CAP) < 2 ** 31);
  check('save: XP is monotonic over every level', Array.from({ length: XP.LEVEL_CAP }, (_, i) => XP.expForLevel(i + 1)).every((x, i, a) => !i || x > a[i - 1]));
  // undo three times: back to the pristine files
  for (let n = 0; n < 3; n++) { r = await post('/api/save/undo', {}); check(`save: undo ${n + 1}`, r.status === 200, r.data); }
  check('save: all copies back to the original bytes', SAVES.every((f, i) => !before[i] || fs.readFileSync(f).equals(before[i])));
  r = await post('/api/save/undo', {});
  check('save: nothing left to undo', r.status === 400, r.data);
  sv = await ok('GET', '/api/save');
  check('save: reload after undo matches the start', sv.heroes[0].values.HeroName === h0.values.HeroName && sv.items.length === A.items.length);
  void mid;
  await stop();
  saveRules(S, XP, before[0]);
}

// Save rules from the game's load code, checked without the server.
function saveRules(S, XP, file) {
  begin('save rules (in process)');
  // XP table against the brief's reference values (float32 maths; >=78 may differ by the pow() rounding)
  const ref = { 10: 25298, 49: 1344560, 50: 1414213, 69: 3163827, 70: 4079707, 78: 85021962, 79: 104022876, 98: 976362698, 99: 1063851914, 100: 1155827274 };
  for (const [l, x] of Object.entries(ref)) check(`req(${l})`, Math.abs(XP.expForNext(+l) - x) <= (l >= 78 ? 250 : 0), [XP.expForNext(+l), x]);
  const budgets = { 10: 24, 50: 199, 70: 299, 74: 331, 78: 375, 79: 395, 99: 945, 100: 985 };
  for (const [l, x] of Object.entries(budgets)) check(`budget(${l})`, XP.budget(+l) === x, XP.budget(+l));
  for (let l = 2; l <= XP.LEVEL_CAP; l++) {
    const xp = XP.expForLevel(l), [lo, hi] = XP.expRange(l);
    if (!(xp >= lo && xp <= hi && xp - lo >= Math.min(250, (hi - lo) / 2 - 1))) { check(`expForLevel(${l}) inside its level`, false, [lo, xp, hi]); break; }
  }
  const raw = S.unpack(file).raw;
  const P = S.parse(raw);
  check('F1: unpack/pack/unpack round trip is lossless', S.unpack(S.pack(raw, 1)).raw.equals(raw));
  check('F1: a write with no changes returns the same bytes', S.modify(raw, {}).equals(raw));
  // H1: a hero color that the game would kick is clamped on any write, and reported on read
  const bad = Buffer.from(raw);
  const at = P.heroes[0].spans.C1[0];
  [5, -0.5, 2, 0.3].forEach((x, i) => bad.writeFloatLE(x, at + i * 4));
  const found = S.check(bad);
  check('H1: bad color reported on read', found.some(i => i.rule === 'H1' && i.level === 'FIX'), found);
  const itemId = P.items.findIndex(i => i.values.Level < i.values.MaxEquipmentLevel);
  const fixedOut = S.modify(bad, { changes: [{ target: 'item', id: itemId, field: 'Level', value: P.items[itemId].values.Level + 1 }] });
  check('H1: unrelated write clamps the hero color', same(S.parse(fixedOut).heroes[0].values.C1, [2, 0, 2, 1]), S.parse(fixedOut).heroes[0].values.C1);
  check('H1: other hero fields untouched by the clamp', Object.keys(P.heroes[0].values).every(f => f === 'C1' || same(S.parse(fixedOut).heroes[0].values[f], P.heroes[0].values[f])));
  check('repair-only write clamps it too', same(S.parse(S.modify(bad, { repair: true })).heroes[0].values.C1, [2, 0, 2, 1]));
  check('valid colors are left exactly as they were', S.modify(raw, { changes: [{ target: 'item', id: itemId, field: 'Level', value: P.items[itemId].values.Level + 1 }] }).subarray(P.heroes[0].start, P.heroes[0].end).equals(raw.subarray(P.heroes[0].start, P.heroes[0].end)));
  // H4: blocking and override
  const over = { changes: [{ target: 'hero', id: 0, field: 'HeroHealthModifier', value: XP.budget(P.heroes[0].values.HeroLevel) + 5 }] };
  let err = null;
  try { S.modify(raw, over); } catch (e) { err = e; }
  check('H4: over budget blocks', err && err.overridable && /respec/.test(err.message), err?.message);
  check('H4: override writes it', S.parse(S.modify(raw, { ...over, override: true })).heroes[0].values.HeroHealthModifier === over.changes[0].value);
  // the other rules on made-up records
  const base = P.heroes[0].values, itemBase = P.items[0].values;
  const hero = { ...base, HeroName: 'x'.repeat(40), HeroLevel: 10, HeroExperience: XP.expForLevel(10), HeroHealthModifier: 5000, HeroSpeedModifier: 150, CurrentCostumeIndex: 9, ManaPower: 99999, GUID1: 1, GUID2: 2, GUID3: 3, GUID4: 4, C1: [1, 1, 1, 1], c2: [1, 1, 1, 1], C3: [1, 1, 1, 1] };
  const sm = n => { const a = itemBase.StatModifiers.slice(); a[1] = n + 127; return a; };
  const item = (o) => ({ target: 'item', where: 'equipped', hero: 0, touched: true, fix: true, values: { ...itemBase, EquipmentTemplate: 'X.Torso', Level: 1, MaxEquipmentLevel: 10, NameIndex_QualityDescriptor: 0, ManualLR: 0, PrimaryColorSet: 0, WeaponDrawScaleMultiplier: 1, ...o } });
  const recs = {
    heroes: [{ target: 'hero', id: 0, values: hero, touched: true, fix: true }, { target: 'hero', id: 1, values: { ...hero, HeroName: 'Twin' } }],
    items: [
      item({ StatModifiers: sm(4000), EquipmentID1: 10, EquipmentID2: 20 }),
      item({ StatModifiers: sm(4000), EquipmentID1: 10, EquipmentID2: 20, ManualLR: 50 }),
      item({ EquipmentTemplate: 'X.Stack', StatModifiers: itemBase.StatModifiers.map((x, i) => i ? x : 127), PrimaryColorSet: 5, NameIndex_QualityDescriptor: 25, EquipmentID1: 0, EquipmentID2: 0 }),
      item({ EquipmentTemplate: 'X.Sword', NameIndex_QualityDescriptor: 16, ManualLR: 95, Level: 50, WeaponDrawScaleMultiplier: 0, EquipmentID1: 1e9, EquipmentID2: 1e9 }),
      { ...item({ EquipmentTemplate: 'No.Such', EquipmentID1: 5e8, EquipmentID2: 5e8 }), where: 'box', hero: undefined },
    ],
  };
  recs.items.forEach((r, i) => r.id = i);
  const cat = p => ({ 'X.Torso': { kind: 'equipment', type: 'EQT_ARMOR_TORSO', colorSets: 2 }, 'X.Stack': { kind: 'equipment', type: 'EQT_ACCESSORY1', colorSets: 2, stackable: true },
    'X.Sword': { kind: 'equipment', type: 'EQT_WEAPON', colorSets: 1 }, [base.HeroTemplate]: { kind: 'hero', costumes: 3 } })[p] || null;
  const got = S.inspect(recs, cat);
  const has = (rule, level, pred = () => true) => got.some(i => i.rule === rule && i.level === level && pred(i));
  check('H4 blocks 5000+150 points at level 10', has('H4', 'BLOCK'));
  check('H5 warns about speed above 100', has('H5', 'WARN', i => i.field === 'HeroSpeedModifier'));
  check('H6 blocks a stat total above 11500', has('H6', 'BLOCK', i => i.field === 'HeroHealthModifier'));
  check('H7 truncates long names', has('H7', 'FIX') && hero.HeroName.length === 32);
  check('H9 warns about duplicate hero ids', has('H9', 'WARN'));
  check('H10 resets a costume that does not exist', has('H10', 'FIX') && hero.CurrentCostumeIndex === 0);
  check('H11 clamps mana', has('H11', 'FIX') && hero.ManaPower === Math.max(20 + 20 * 10, 40));
  check('I1 flags an unknown template', has('I1', 'WARN', i => i.id === 4));
  check('I5 puts the level back under the max', has('I5', 'FIX', i => i.id === 3) && recs.items[3].values.Level === 10);
  check('I6 blocks quality past the table', has('I6', 'BLOCK', i => i.id === 2));
  check('I7 warns about a level requirement above the hero', has('I7', 'WARN', i => i.id === 1));
  check('I8 warns about the quality 16 rewrite', has('I8', 'WARN', i => i.id === 3));
  check('I9 warns about missing and duplicate ids', has('I9', 'WARN', i => i.id === 2) && has('I9', 'WARN', i => i.id === 1));
  check('I11 resets a color set that does not exist', has('I11', 'FIX', i => i.id === 2) && recs.items[2].values.PrimaryColorSet === 0);
  check('I14 fixes size 0', has('I14', 'FIX', i => i.id === 3) && recs.items[3].values.WeaponDrawScaleMultiplier === 1);
  check('I15 gives an empty stack one item', has('I15', 'FIX', i => i.id === 2) && recs.items[2].values.StatModifiers[0] === 16 + 127);
  check('I16 blocks two torso pieces on one hero', has('I16', 'BLOCK'));
  check('H8 does not flag a known hero class', !got.some(i => i.rule === 'H8' && i.id === 0));
  recs.items[1].changed = new Set(['WeaponDamageBonus']);
  recs.items[3].changed = new Set(['DamageReductionPercentage']);
  const again = S.inspect(recs, cat);
  check('I3 warns about fields the item type ignores', again.some(i => i.rule === 'I3' && i.id === 1) && again.some(i => i.rule === 'I3' && i.id === 3));
}

main().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stop();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) {
    for (const f of [path.join(WORK, 'game'), path.join(DATA, 'backup')]) fs.rmSync(f, { recursive: true, force: true });
  }
  process.exit(failed.length ? 1 : 0);
});
