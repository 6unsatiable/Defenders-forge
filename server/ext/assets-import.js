'use strict';
/*
 * Assets page (extension module, page: web/assets.html, docs/custom-assets.md).
 *
 * Custom art for Dungeon Defenders: drop OBJ meshes and PNG textures into a project, choose options, preview them, and build an asset
 * package (.upk with StaticMesh + Texture2D + MaterialInstanceConstant objects, server/assetgen/pack.js). Levels made with the level editor
 * can place the meshes as props ("assets": ["MyProject"], mesh "FG_Assets_MyProject.Crate"; the project is embedded in the built map).
 *
 * Everything lives under the tool's data folder:  data/assets-projects/<name>/project.json + src/  (sources)
 *                                                  data/assets-out/FG_Assets_<name>.upk + .report.json  (builds)
 *                                                  data/assets-index.json                    (meshes the level editor offers as props)
 * Nothing is written into the game folder except by Install, which is OFF by default: a loose asset package that nothing imports has never
 * been loaded in the game (research/assets/04-ingame-test-plan.md, test A2). Turning it on is a deliberate setting; Install then
 * refuses while the game runs, never replaces a file it did not install, backs up what it replaces and records a manifest.
 *
 *   GET  /api/assets/state                      projects, builds, option lists, limits, install policy
 *   GET  /api/assets/project?name=              project JSON + source files
 *   GET  /api/assets/file?project=&file=        a source file (raw)         GET /api/assets/download?file=   a built package (raw)
 *   POST /api/assets/save      {name, project?, overwrite?}   create / replace the settings of a project (sources are kept)
 *   POST /api/assets/upload    {project, file, data(base64)}  add a .png / .obj (default texture + material, or mesh, entries are created)
 *   POST /api/assets/remove-file {project, file}              remove a source file that no entry uses
 *   POST /api/assets/delete    {name, confirm: name}          delete a project and its builds
 *   POST /api/assets/check     {name, project?}               validation with the real files, no writes
 *   POST /api/assets/preview/mesh    {name, file, mesh?}      triangles for the software preview
 *   POST /api/assets/preview/texture {name, file, texture?}   the encoded texture decoded again (what the game would show) + sizes
 *   POST /api/assets/build     {name, seed?}                  build the package (child process)     POST /api/assets/builds/delete {file}
 *   POST /api/assets/config    {experimentalInstall}          POST /api/assets/install {file}       POST /api/assets/uninstall {file}
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const safe = require('../safe');
const pack = require('../assetgen/pack');
const OBJ = require('../assetgen/obj');
const png = require('../assetgen/png');
const M = require('../assetgen/material');

const MAX_BODY_BYTES = 3 << 20;           // the server accepts 5 MB of JSON; base64 costs a third
const MAX_PROJECTS = 100, MAX_FILES = 200;
const KEEP_BACKUPS = 3;
const fail = (m, extra) => Object.assign(new Error(m), extra);
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

module.exports = function create(ctx) {
  const base = path.join(ctx.data, 'assets-projects'), outDir = path.join(ctx.data, 'assets-out');
  const cfgFile = path.join(ctx.data, 'assets-config.json'), indexFile = path.join(ctx.data, 'assets-index.json');
  const backDir = path.join(outDir, 'backups'), manifestFile = path.join(outDir, 'installed.json');
  const cooked = path.join(ctx.game, 'UDKGame', 'CookedPCConsole');
  const toolRoot = path.join(__dirname, '..', '..');
  let building = false;

  const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
  const config = () => Object.assign({ experimentalInstall: false }, readJson(cfgFile, {}));
  const proj = n => { if (!pack.safeProjectName(n)) throw fail('Bad project name (a letter first, then letters, digits or _; up to 32)'); return n; };
  const projDir = n => path.join(base, proj(n));
  const within = (dir, f) => { const r = path.resolve(f); if (!r.startsWith(path.resolve(dir) + path.sep)) throw fail('Bad path'); return r; };
  const loadOrFail = n => { const d = projDir(n); if (!fs.existsSync(path.join(d, 'project.json'))) throw fail(`No project named "${n}"`); return pack.loadProject(base, n); };
  const writeProject = (n, p) => { const d = projDir(n); fs.mkdirSync(path.join(d, 'src'), { recursive: true }); safe.write(path.join(d, 'project.json'), JSON.stringify(p, null, 1)); };
  const srcFiles = n => { const d = path.join(projDir(n), 'src'); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => pack.safeFile(f)).sort().map(f => ({ name: f, bytes: fs.statSync(path.join(d, f)).size })) : []; };
  const buildsOf = stem => {
    const upk = path.join(outDir, stem + '.upk'); if (!fs.existsSync(upk)) return null;
    const st = fs.statSync(upk), rep = readJson(path.join(outDir, stem + '.report.json'), null);
    return { file: stem + '.upk', bytes: st.size, mtime: st.mtimeMs, objects: rep ? rep.objects.map(o => ({ kind: o.kind, path: o.path })) : [], warnings: rep ? rep.warnings : [] };
  };
  const projectList = () => {
    if (!fs.existsSync(base)) return [];
    return fs.readdirSync(base).filter(n => pack.safeProjectName(n) && fs.existsSync(path.join(base, n, 'project.json'))).sort().map(n => {
      const raw = readJson(path.join(base, n, 'project.json'), null);
      if (!raw) return { name: n, damaged: true };
      const p = pack.normalizeProject(raw);
      return { name: n, textures: p.textures.length, materials: p.materials.length, meshes: p.meshes.length, stem: pack.stemOf(p), build: buildsOf(pack.stemOf(p)), mtime: fs.statSync(path.join(base, n, 'project.json')).mtimeMs };
    });
  };
  const outputs = () => {
    if (!fs.existsSync(outDir)) return [];
    return fs.readdirSync(outDir).filter(f => /^FG_[A-Za-z0-9_]+\.upk$/.test(f)).sort().map(f => buildsOf(f.slice(0, -4)));
  };

  // data/assets-index.json: the meshes the level editor offers as props (read there on every call)
  function writeIndex() {
    const meshes = [];
    for (const f of fs.existsSync(outDir) ? fs.readdirSync(outDir).filter(x => x.endsWith('.report.json')) : []) {
      const rep = readJson(path.join(outDir, f), null);
      if (!rep || !Array.isArray(rep.objects)) continue;
      for (const o of rep.objects) if (o.kind === 'StaticMesh') meshes.push({ path: o.path, label: `${o.path.split('.')[1]} (${rep.project})`, size: o.size || null });
      for (const o of rep.objects) if (o.kind === 'MaterialInstanceConstant') meshes.push({ path: o.path, label: `material ${o.path.split('.')[1]} (${rep.project})`, size: null, material: true });
    }
    safe.write(indexFile, JSON.stringify({ meshes: meshes.filter(m => !m.material), materials: meshes.filter(m => m.material).map(m => ({ path: m.path, label: m.label })) }, null, 1));
  }

  // ---------------------------------------------------------------- install policy
  const manifest = () => readJson(manifestFile, { files: {} });
  const installNotes = () => {
    const c = config();
    return {
      enabled: c.experimentalInstall,
      reason: c.experimentalInstall ? '' : 'Install is off. A loose asset package that nothing imports has never been loaded in the game (test A2 in research/assets/04-ingame-test-plan.md is still open). Assets already work embedded in a generated map: add the project to the level and build it with the level editor.',
      manual: [
        'Close Dungeon Defenders (a package is only found when it exists at game start).',
        'Copy the built .upk (button "Download", or data\\assets-out) into <game>\\UDKGame\\CookedPCConsole. Never replace a stock file; the FG_ prefix keeps names apart.',
        'Start the game. Objects of the package are reachable by their path, e.g. FG_Assets_MyProject.Crate (Lua: forge.find).',
        'To remove it, close the game and delete the file again.',
      ],
      target: cooked,
      installed: Object.entries(manifest().files).map(([file, v]) => ({ file, installedAt: v.installedAt, md5: v.md5, present: fs.existsSync(path.join(cooked, file)) })),
    };
  };
  const refuseIfRunning = what => { if (ctx.gameRunning()) throw fail(`Close Dungeon Defenders first (${what} must happen while the game is not running; a package is only found when it exists at game start).`); };
  const outFile = f => { if (typeof f !== 'string' || !/^FG_[A-Za-z0-9_]{1,60}\.upk$/.test(f)) throw fail('Bad package file name'); const p = within(outDir, path.join(outDir, f)); if (!fs.existsSync(p)) throw fail('No such build: ' + f); return p; };
  function install(f) {
    if (!config().experimentalInstall) throw fail('Install is off (see "Install" in the Assets page): enable the experimental install setting first, or copy the file by hand.');
    refuseIfRunning('Install');
    const src = outFile(f), dst = path.join(cooked, f);
    if (!fs.existsSync(cooked)) throw fail('The game folder UDKGame\\CookedPCConsole was not found.');
    const m = manifest();
    const check = pack.verifyPackage(fs.readFileSync(src), []);
    if (check.length) throw fail('The package failed its checks and was not installed: ' + check[0]);
    let backup = null;
    if (fs.existsSync(dst)) {
      if (!m.files[f]) throw fail(`${f} already exists in the game folder and was not installed by this tool; it is never replaced.`);
      fs.mkdirSync(backDir, { recursive: true });
      backup = `${f}.${Date.now()}.bak`; fs.copyFileSync(dst, path.join(backDir, backup));
      const old = fs.readdirSync(backDir).filter(x => x.startsWith(f + '.')).sort();
      for (const x of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(backDir, x));
    }
    fs.copyFileSync(src, dst);
    m.files[f] = { installedAt: new Date().toISOString(), md5: md5(dst) };
    safe.write(manifestFile, JSON.stringify(m, null, 1));
    return { installed: f, to: dst, backup };
  }
  function uninstall(f) {
    refuseIfRunning('Remove');
    const m = manifest();
    if (!m.files[f]) throw fail(`${f} was not installed by this tool; it is not touched.`);
    const dst = path.join(cooked, f);
    if (fs.existsSync(dst)) {
      if (md5(dst) !== m.files[f].md5) throw fail(`${f} in the game folder was changed after it was installed; delete it by hand if you are sure.`);
      fs.unlinkSync(dst);
    }
    delete m.files[f]; safe.write(manifestFile, JSON.stringify(m, null, 1));
    return { removed: f };
  }

  // ---------------------------------------------------------------- build (child process: a large texture takes seconds)
  function runBuild(name, seed) {
    return new Promise((resolve, reject) => {
      if (building) return reject(fail('A build is already running.'));
      const chk = pack.checkProject(...(() => { const l = loadOrFail(name); return [l.project, l.readFile]; })());
      if (chk.errors.length) return reject(fail('Fix these first:\n' + chk.errors.slice(0, 8).join('\n'), { errors: chk.errors, warnings: chk.warnings }));
      fs.mkdirSync(outDir, { recursive: true });
      building = true;
      const args = [path.join(toolRoot, 'tools', 'asset-cli.js'), 'pack', 'build', name, '--assets-dir', base, '--out', outDir];
      if (seed) args.push('--seed', String(seed));
      const child = spawn(process.execPath, args, { env: { ...process.env, DD_GAME_DIR: ctx.game }, windowsHide: true });
      let out = '', err = '', timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, 240000);
      child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
      child.on('error', e => { clearTimeout(timer); building = false; reject(fail('Could not start the builder: ' + e.message)); });
      child.on('close', code => {
        clearTimeout(timer); building = false;
        if (timedOut) return reject(fail('The build took longer than 4 minutes and was stopped (use smaller textures).'));
        const lines = (out + err).split(/\r?\n/).filter(Boolean);
        if (code !== 0) return reject(fail(lines.filter(l => /error/i.test(l)).slice(0, 6).join('\n') || lines.slice(-6).join('\n') || `The builder failed (exit ${code})`, { log: lines }));
        try { writeIndex(); } catch { /* the index only feeds the level editor */ }
        const p = pack.normalizeProject(readJson(path.join(projDir(name), 'project.json'), {}));
        resolve({ build: buildsOf(pack.stemOf(p)), log: lines, warnings: chk.warnings });
      });
    });
  }

  // ---------------------------------------------------------------- uploads
  function upload(b) {
    const name = proj(b.project);
    const l = loadOrFail(name);
    if (typeof b.file !== 'string' || !pack.safeFile(b.file)) throw fail('File names may use letters, digits, _ . - and space, and must end in .png or .obj.');
    if (typeof b.data !== 'string') throw fail('No file data.');
    const bytes = Buffer.from(b.data, 'base64');
    if (!bytes.length) throw fail('The file is empty.');
    if (bytes.length > MAX_BODY_BYTES) throw fail(`The file is ${(bytes.length / 1048576).toFixed(1)} MB; the upload limit is ${MAX_BODY_BYTES >> 20} MB (shrink the PNG, or use the command line: tools/asset-cli.js pack init).`);
    if (srcFiles(name).length >= MAX_FILES && !fs.existsSync(path.join(projDir(name), 'src', b.file))) throw fail(`A project holds at most ${MAX_FILES} files.`);
    let info;
    if (/\.png$/i.test(b.file)) {
      if (!bytes.subarray(0, 8).equals(PNG_SIG)) throw fail(`"${b.file}" is not a PNG file (other image types: convert to PNG first).`);
      try { const img = png.decode(bytes); info = { type: 'png', width: img.width, height: img.height }; } catch (e) { throw fail(`"${b.file}" is a PNG this tool cannot read: ${e.message}`); }
    } else {
      if (bytes.includes(0)) throw fail(`"${b.file}" is not a text OBJ file (binary formats such as FBX or GLB: export as Wavefront OBJ first).`);
      let obj; try { obj = OBJ.parseObj(bytes.toString('utf8')); } catch (e) { throw fail(`"${b.file}" is not a valid OBJ: ${e.message}`); }
      if (!obj.faces.length) throw fail(`"${b.file}" has no faces (no f lines): there is nothing to import.`);
      info = { type: 'obj', vertices: obj.v.length, faces: obj.faces.length, materials: obj.materials, hasUV: obj.vt.length > 0 };
    }
    const dir = path.join(projDir(name), 'src'); fs.mkdirSync(dir, { recursive: true });
    const dst = within(dir, path.join(dir, b.file));
    const replaced = fs.existsSync(dst);
    safe.write(dst, bytes);
    const p = pack.normalizeProject(l.project);
    const { added } = pack.addSourceFile(p, b.file, { kind: b.kind, material: b.material });
    writeProject(name, p);
    return { file: b.file, info, replaced, added, project: p, files: srcFiles(name) };
  }

  const toBool = (v, d) => v === undefined ? d : !!v;
  const cleanProject = (name, input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('The project must be a JSON object.');
    const p = pack.normalizeProject({ ...input, name });
    return p;
  };

  // ---------------------------------------------------------------- handlers
  return {
    async get(p, q) {
      if (!p.startsWith('/api/assets/')) return undefined;
      if (p === '/api/assets/state') {
        const projects = projectList();
        return {
          projects, outputs: outputs(), gameRunning: !!ctx.gameRunning(), building,
          limits: { ...pack.LIMITS, uploadBytes: MAX_BODY_BYTES, projects: MAX_PROJECTS, files: MAX_FILES },
          options: { axes: Object.keys(OBJ.PRESETS), formats: pack.FORMATS, kinds: pack.KINDS, parents: Object.fromEntries(Object.entries(M.PARENTS).map(([k, v]) => [k, { path: v.path, status: v.status, lit: !!v.lit }])), mipFilters: ['box', 'triangle', 'lanczos'], npot: ['stretch', 'down', 'up'], collision: ['none', 'box', 'hull'], by: ['material', 'group', 'single'], uv: ['auto', 'half', 'full'] },
          install: installNotes(), prefix: pack.PREFIX, hypotheses: pack.hypotheses,
        };
      }
      if (p === '/api/assets/project') {
        const n = q.get('name'), l = loadOrFail(n);
        return { name: n, project: pack.normalizeProject(l.project), files: srcFiles(n), stem: pack.stemOf(l.project), build: buildsOf(pack.stemOf(l.project)) };
      }
      if (p === '/api/assets/file') {
        const n = proj(q.get('project')), f = q.get('file');
        if (!pack.safeFile(f)) throw fail('Bad file name');
        const full = within(path.join(projDir(n), 'src'), path.join(projDir(n), 'src', f));
        if (!fs.existsSync(full)) throw fail('No such file');
        return { __raw: true, body: fs.readFileSync(full), type: /\.png$/i.test(f) ? 'image/png' : 'text/plain; charset=utf-8' };
      }
      if (p === '/api/assets/download') return { __raw: true, body: fs.readFileSync(outFile(q.get('file'))), type: 'application/octet-stream' };
      return undefined;
    },
    async post(p, b) {
      if (!p.startsWith('/api/assets/')) return undefined;
      b = b || {};
      if (p === '/api/assets/save') {
        const name = proj(b.name), dir = projDir(name), file = path.join(dir, 'project.json'), exists = fs.existsSync(file);
        if (!exists && projectList().length >= MAX_PROJECTS) throw fail(`At most ${MAX_PROJECTS} projects.`);
        if (exists && b.project && b.overwrite === false) throw fail(`A project named "${name}" already exists.`);
        if (exists && !b.project) return { saved: name, project: pack.normalizeProject(readJson(file, {})), files: srcFiles(name) };
        const next = b.project ? cleanProject(name, b.project) : pack.emptyProject(name);
        writeProject(name, next);
        const shape = pack.checkShape(next);
        return { saved: name, project: next, errors: shape.errors, warnings: shape.warnings, files: srcFiles(name) };
      }
      if (p === '/api/assets/upload') return upload(b);
      if (p === '/api/assets/remove-file') {
        const n = proj(b.project), l = loadOrFail(n);
        if (!pack.safeFile(b.file)) throw fail('Bad file name');
        const used = [...(l.project.textures || []), ...(l.project.meshes || [])].find(o => o && o.file === b.file);
        if (used) throw fail(`"${b.file}" is used by "${used.name}"; remove that entry first.`);
        const full = within(path.join(projDir(n), 'src'), path.join(projDir(n), 'src', b.file));
        if (fs.existsSync(full)) fs.unlinkSync(full);
        return { removed: b.file, files: srcFiles(n) };
      }
      if (p === '/api/assets/delete') {
        const n = proj(b.name);
        if (b.confirm !== n) throw fail('Deleting a project cannot be undone: send confirm with the project name.');
        const dir = projDir(n);
        if (!fs.existsSync(dir)) throw fail('No such project');
        const prev = readJson(path.join(dir, 'project.json'), null);
        const stem = pack.stemOf(Object.assign({ name: n }, prev || {}));
        fs.rmSync(dir, { recursive: true, force: true });
        let removedBuild = false;
        for (const x of ['.upk', '.report.json']) { const f = path.join(outDir, stem + x); if (fs.existsSync(f)) { fs.unlinkSync(f); removedBuild = true; } }
        try { writeIndex(); } catch { /* ignore */ }
        return { deleted: n, removedBuild, projects: projectList() };
      }
      if (p === '/api/assets/check') {
        const n = proj(b.name), l = loadOrFail(n);
        const project = b.project ? cleanProject(n, b.project) : l.project;
        return pack.checkProject(project, l.readFile);
      }
      if (p === '/api/assets/preview/mesh') {
        const n = proj(b.name), l = loadOrFail(n);
        const entry = (b.mesh && typeof b.mesh === 'object') ? b.mesh : (pack.normalizeProject(l.project).meshes.find(m => m.name === b.mesh) || { file: b.file });
        const file = b.file || entry.file;
        try { return pack.previewMesh(l.readFile(file).toString('utf8'), entry); } catch (e) { throw fail(`Cannot preview "${file}": ${e.message}`); }
      }
      if (p === '/api/assets/preview/texture') {
        const n = proj(b.name), l = loadOrFail(n);
        const entry = (b.texture && typeof b.texture === 'object') ? b.texture : (pack.normalizeProject(l.project).textures.find(t => t.name === b.texture) || { file: b.file });
        const file = b.file || entry.file;
        const sh = pack.checkShape(pack.normalizeProject({ name: n, textures: [{ ...entry, name: entry.name || 'Preview' }] }));
        if (sh.errors.length) throw fail(sh.errors[0]);
        try { return pack.previewTexture(l.readFile(file), entry); } catch (e) { throw fail(`Cannot preview "${file}": ${e.message}`); }
      }
      if (p === '/api/assets/build') {
        const n = proj(b.name);
        const r = await runBuild(n, b.seed);
        return r;
      }
      if (p === '/api/assets/builds/delete') {
        const f = outFile(b.file);
        if (manifest().files[path.basename(f)]) throw fail('That package is installed in the game folder: remove it there first (Uninstall).');
        fs.unlinkSync(f); const rj = f.replace(/\.upk$/, '.report.json'); if (fs.existsSync(rj)) fs.unlinkSync(rj);
        try { writeIndex(); } catch { /* ignore */ }
        return { deleted: path.basename(f), outputs: outputs() };
      }
      if (p === '/api/assets/config') {
        const c = config(); c.experimentalInstall = toBool(b.experimentalInstall, c.experimentalInstall);
        safe.write(cfgFile, JSON.stringify(c, null, 1));
        return { config: c, install: installNotes() };
      }
      if (p === '/api/assets/install') return { ...install(b.file), install: installNotes() };
      if (p === '/api/assets/uninstall') return { ...uninstall(b.file), install: installNotes() };
      return undefined;
    },
  };
};
