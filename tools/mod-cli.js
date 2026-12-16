#!/usr/bin/env node
'use strict';
// One-command packager and tester for Defender's Forge mods. No dependencies, no network, never touches the real game folder.
//   node tools/mod-cli.js new  <id> [--dir <parent>] [--author <name>] [--description <text>]   create a mod project
//   node tools/mod-cli.js lint <project|file.lua> [--strict] [--json]                             check the Lua and the manifest
//   node tools/mod-cli.js pack <project|file.lua> [--out <dir>] [--force]                         lint, then build <id>-<version>.forgemod
//   node tools/mod-cli.js test <project|file.lua|file.forgemod>                                  pack, then test-install into temporary 32 and 64-bit trees
// A project is a folder with mod.json and mods/<name>.lua (what `new` creates). A lone .lua file is wrapped in a package named after it.
// Lint uses the workshop compatibility checker (server/ext/workshop.js) and, if a Lua 5.4 interpreter is found, a real syntax check.
// Lua lookup: LUA_EXE, loader/build/test/lua.exe, lua5.4 / lua on PATH. Exit code: 0 ok, 1 problems found, 2 bad usage.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const modpack = require('../server/modpack');
const workshop = require('../server/ext/workshop');
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/, NAME_RE = /^[A-Za-z0-9_-]{1,100}$/, VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const fail = (m, code = 1) => Object.assign(new Error(m), { code });
const SEV = { error: 0, warning: 1, info: 2 };

// ---------------------------------------------------------------- finding Lua
function findLua() {
  const cands = [process.env.LUA_EXE, path.join(ROOT, 'loader', 'build', 'test', 'lua.exe'), 'lua5.4', 'lua54', 'lua'].filter(Boolean);
  for (const c of cands) {
    const r = spawnSync(c, ['-v'], { encoding: 'utf8', timeout: 5000 });
    if (!r.error && r.status === 0 && /Lua 5\.[34]/.test((r.stdout || '') + (r.stderr || ''))) return c;
  }
  return null;
}
// returns [] when fine, else [{line, message}]
function luaSyntax(lua, source, label, tmpDir) {
  const file = path.join(tmpDir, 'check-' + sha256(Buffer.from(label)).slice(0, 10) + '.lua'), runner = path.join(tmpDir, 'runner.lua');
  fs.writeFileSync(file, source);
  fs.writeFileSync(runner, 'local f, e = loadfile(arg[1])\nif not f then io.stderr:write(e, "\\n") os.exit(1) end\n');
  const r = spawnSync(lua, [runner, file], { encoding: 'utf8', timeout: 10000 });
  if (r.error) return [{ line: 0, message: 'could not run Lua: ' + r.error.message }];
  if (r.status === 0) return [];
  return (r.stderr || '').split(/\r?\n/).filter(Boolean).map(l => { const m = /:(\d+):\s*(.*)$/.exec(l); return { line: m ? +m[1] : 0, message: m ? m[2] : l }; });
}

// ---------------------------------------------------------------- reading a project
// -> { dir, manifest, mods:[{name, file, source}], wrapped:boolean }
function readProject(target) {
  if (!target) throw fail('Give a project folder or a .lua file.', 2);
  const p = path.resolve(target);
  if (!fs.existsSync(p)) throw fail('Not found: ' + target, 2);
  if (fs.statSync(p).isFile()) {
    if (/\.forgemod$/i.test(p)) throw fail('That is already a package; use "test" on it, or point lint/pack at its project folder.', 2);
    if (!/\.lua$/i.test(p)) throw fail('Expected a .lua file or a project folder.', 2);
    const name = path.basename(p, '.lua');
    if (!NAME_RE.test(name)) throw fail('The file name must use only letters, digits, - and _ : ' + name, 2);
    const id = name.toLowerCase().replace(/_/g, '-');
    return { dir: path.dirname(p), wrapped: true, manifest: defaultManifest(id, { mods: [name] }), mods: [{ name, file: p, source: fs.readFileSync(p, 'utf8') }] };
  }
  const mj = path.join(p, 'mod.json');
  if (!fs.existsSync(mj)) throw fail(`No mod.json in ${p}. Create a project with: node tools/mod-cli.js new <id>`, 2);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(mj, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw fail('mod.json is not valid JSON: ' + e.message, 1); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw fail('mod.json must contain a JSON object.');
  const mods = [];
  for (const name of Array.isArray(manifest.mods) ? manifest.mods : []) {
    if (!NAME_RE.test(String(name))) throw fail('mod.json lists an unsafe mod name: ' + String(name).slice(0, 60));
    if (mods.some(x => x.name.toLowerCase() === String(name).toLowerCase())) throw fail('mod.json lists "' + name + '" twice.');
    const f = path.join(p, 'mods', name + '.lua');
    if (!fs.existsSync(f)) throw fail(`mod.json lists "${name}" but mods/${name}.lua does not exist.`);
    mods.push({ name, file: f, source: fs.readFileSync(f, 'utf8') });
  }
  return { dir: p, wrapped: false, manifest, mods };
}
const defaultManifest = (id, extra = {}) => ({ format: 1, id, name: id, version: '0.1', author: '', description: '', loader: 1, mods: [id], depends: [], conflicts: [], ...extra });

function checkManifest(m) {
  const problems = [];
  if (m.format !== 1) problems.push('format must be 1');
  if (!ID_RE.test(m.id || '')) problems.push('id must be lowercase letters, digits, - and _ (up to 60)');
  if (!VER_RE.test(m.version || '')) problems.push('version must look like 1.0 or 1.2.3');
  if (typeof m.name !== 'string' || !m.name || m.name.length > 80) problems.push('name is required (up to 80 characters)');
  if (!Array.isArray(m.mods) || !m.mods.length || m.mods.length > 200) problems.push('mods must list 1 to 200 mod names');
  if (typeof m.description === 'string' && m.description.length > 300) problems.push('description is longer than 300 characters');
  for (const k of ['depends', 'conflicts']) if (m[k] != null && (!Array.isArray(m[k]) || !m[k].every(x => ID_RE.test(x)))) problems.push(k + ' must be a list of package ids');
  return problems;
}

// ---------------------------------------------------------------- lint
// -> { findings:[{severity, where, line, message, fix}], errors, warnings, lua: path|null }
function lint(proj, opts = {}) {
  const findings = [];
  const add = (severity, where, line, message, fix) => findings.push({ severity, where, line: line || 0, message, fix: fix || '' });
  if (!proj.wrapped) for (const p of checkManifest(proj.manifest)) add('error', 'mod.json', 0, p);
  else add('info', 'mod.json', 0, 'A lone .lua file is wrapped in a package named "' + proj.manifest.id + '".');
  const lua = opts.lua === undefined ? findLua() : opts.lua;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-lint-'));
  try {
    for (const m of proj.mods) {
      if (Buffer.byteLength(m.source) > 200 * 1024) add('error', m.name + '.lua', 0, 'Larger than the 200 KB limit of a package.');
      if (m.source.includes('\0')) add('error', m.name + '.lua', 0, 'Not a text file (contains a zero byte).');
      if (lua) for (const e of luaSyntax(lua, m.source, m.name, tmp)) add('error', m.name + '.lua', e.line, 'Syntax: ' + e.message, 'Fix the line named here; the game would refuse to load this mod.');
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  if (!lua) add('info', '', 0, 'No Lua 5.4 interpreter found, so only the static checker ran. Set LUA_EXE or build loader/build/test/lua.exe for a real syntax check.');
  const a = workshop.internals.analyze(proj.mods.map(m => ({ name: m.name, source: m.source, enabled: true })), { build: '32', structsOn: true });
  for (const f of a.findings) {
    if (f.code === 'dep-missing' && /forgemenu|forgenet/i.test(f.title)) { /* still report */ }
    add(f.severity, (f.mods[0] || '') + '.lua', 0, f.title + (f.detail ? ': ' + f.detail.replace(/\s+/g, ' ').slice(0, 220) : ''), f.fix);
  }
  // problems only the packager notices
  if (!proj.wrapped) {
    const listed = new Set(proj.manifest.mods || []);
    try { for (const n of fs.readdirSync(path.join(proj.dir, 'mods'))) if (/\.lua$/i.test(n) && !listed.has(n.replace(/\.lua$/i, ''))) add('warning', 'mods/' + n, 0, 'Not listed in mod.json, so it will not be packaged.', 'Add its name to "mods" in mod.json.'); } catch { /* no mods folder: reported above */ }
    if (!proj.manifest.description) add('info', 'mod.json', 0, 'No description. A short one makes the package easier to find in the Workshop.');
    if (!proj.manifest.author) add('info', 'mod.json', 0, 'No author name.');
  }
  findings.sort((x, y) => SEV[x.severity] - SEV[y.severity]);
  const errors = findings.filter(f => f.severity === 'error').length, warnings = findings.filter(f => f.severity === 'warning').length;
  return { findings, errors, warnings, lua: lua || null, ok: !errors && !(opts.strict && warnings) };
}

// ---------------------------------------------------------------- pack
function pack(proj, outDir) {
  const m = { ...proj.manifest, loader: proj.manifest.loader || 1 };
  const problems = checkManifest(m);
  if (problems.length) throw fail('mod.json: ' + problems.join('; '));
  const files = [{ name: 'mod.json', data: Buffer.from(JSON.stringify(m, null, 1), 'utf8') }, ...proj.mods.map(x => ({ name: 'mods/' + x.name + '.lua', data: Buffer.from(x.source, 'utf8') }))];
  const zip = modpack.internals.zipWrite(files);
  // read it back with the same checks the Workshop and Mods page use
  const fakeMods = { paths: { FORGE: path.join(os.tmpdir(), 'forge-cli-unused') }, list: () => ({ mods: [] }), source: () => { throw new Error('none'); } };
  modpack(fakeMods)._open({ data: zip.toString('base64') });
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${m.id}-${m.version}.forgemod`);
  fs.writeFileSync(out, zip);
  return { file: out, size: zip.length, sha256: sha256(zip), buffer: zip, manifest: m };
}

// ---------------------------------------------------------------- test install
function makeTree(root) {
  for (const b of ['32', '64']) {
    const dir = path.join(root, 'Binaries', 'Win' + b, 'ForgeMods');
    fs.mkdirSync(path.join(dir, 'mods'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'forge.ini'), '; Forge settings\r\n[Forge]\r\nSkipLauncher=1\r\nBridge=0\r\nStructs=1\r\n');
  }
  fs.writeFileSync(path.join(root, 'Binaries', 'Win32', 'dinput8.dll'), Buffer.from('MZ fake loader'));
  fs.writeFileSync(path.join(root, 'Binaries', 'Win64', 'dinput8.dll'), Buffer.from('MZ fake loader'));
}
// -> { steps:[{ok, text}], ok }
function testInstall(zip) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-cli-'));
  const steps = [];
  const step = (ok, text) => steps.push({ ok, text });
  try {
    const game = path.join(tmp, 'game'); makeTree(game);
    const builds = require('../server/builds')(game, () => false);
    for (const b of ['32', '64']) {
      const packs = builds.packsFor(b), mods = builds.modsFor(b), data = zip.toString('base64');
      try {
        const rep = packs.inspect({ data });
        step(true, `${b}-bit: package "${rep.manifest.name}" ${rep.manifest.version} opens (${rep.mods.length} mod${rep.mods.length === 1 ? '' : 's'})`);
        if (rep.risky.length) step(true, `${b}-bit: uses risky features (${rep.risky.join('; ')}); the Workshop will ask before installing`);
        if (rep.missingDepends.length) step(true, `${b}-bit: needs packages that are not installed in this empty tree: ${rep.missingDepends.join(', ')} (expected for a mod that depends on another package)`);
        const dependsOk = !rep.missingDepends.length;
        if (!dependsOk) continue;
        const r = packs.install({ data, acceptRisk: true });
        step(true, `${b}-bit: installed ${r.installed.join(', ')}`);
        const have = mods.list().mods.map(x => x.name);
        const missing = r.installed.filter(n => !have.includes(n));
        step(!missing.length, missing.length ? `${b}-bit: installed mods not listed by the Mods page: ${missing.join(', ')}` : `${b}-bit: the Mods page lists every installed mod`);
        for (const n of r.installed) { const src = mods.source(n).source; step(src.length > 0, `${b}-bit: ${n}.lua readable (${src.length} bytes)`); }
        const again = packs.install({ data, acceptRisk: true });
        step(again.relation === 'same', `${b}-bit: installing the same package again is recognised as "${again.relation}"`);
        const u = packs.uninstall({ id: rep.manifest.id });
        const left = mods.list().mods.filter(x => r.installed.includes(x.name));
        step(!left.length, left.length ? `${b}-bit: uninstall left ${left.map(x => x.name).join(', ')} behind` : `${b}-bit: uninstalled cleanly (${u.removed.length} removed)`);
      } catch (e) { step(false, `${b}-bit: ${e.message}`); }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return { steps, ok: steps.every(s => s.ok) };
}

// ---------------------------------------------------------------- new
const TEMPLATE = id => `-- ${id}: describe what this mod does in one line here (it is shown in the Workshop).
-- Type "${id}" in the in-game console (F1) to try it.

forge.command("${id}", function(args)
  forge.log("${id} says hello")
  return "${id} is working"
end)

forge.log("${id} loaded")
`;
function scaffold(id, opts = {}) {
  if (!ID_RE.test(id || '')) throw fail('The id must be lowercase letters, digits, - and _ , starting with a letter or digit (up to 60): ' + id, 2);
  const mod = id.replace(/-/g, '_');
  const dir = path.resolve(opts.dir || process.cwd(), id);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw fail('That folder already exists and is not empty: ' + dir, 2);
  fs.mkdirSync(path.join(dir, 'mods'), { recursive: true });
  const manifest = defaultManifest(id, { name: opts.name || id, author: String(opts.author || '').slice(0, 80), description: String(opts.description || '').slice(0, 300), mods: [mod] });
  fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify(manifest, null, 1) + '\n');
  fs.writeFileSync(path.join(dir, 'mods', mod + '.lua'), TEMPLATE(mod));
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${manifest.name}\n\nA Defender's Forge mod.\n\n    node tools/mod-cli.js lint ${id}\n    node tools/mod-cli.js test ${id}\n    node tools/mod-cli.js pack ${id}\n`);
  return { dir, files: ['mod.json', 'mods/' + mod + '.lua', 'README.md'] };
}

// ---------------------------------------------------------------- cli
function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith('--')) { const k = x.slice(2); if (['strict', 'json', 'force', 'help'].includes(k)) a[k] = true; else { if (i + 1 >= argv.length) throw fail('--' + k + ' needs a value.', 2); a[k] = argv[++i]; } }
    else a._.push(x);
  }
  return a;
}
const USAGE = `Defender's Forge mod tool
  new  <id> [--dir <parent>] [--author <name>] [--description <text>]   create a mod project
  lint <project|file.lua> [--strict] [--json]                          check the Lua and the manifest
  pack <project|file.lua> [--out <dir>] [--force]                      build <id>-<version>.forgemod
  test <project|file.lua|file.forgemod>                                pack and test-install into temporary 32 and 64-bit trees
Exit code 0 = ok, 1 = problems, 2 = bad usage. Never touches the real game folder; never uses the network.`;

function printLint(r, say) {
  for (const f of r.findings) say(`  ${f.severity.toUpperCase().padEnd(7)} ${f.where}${f.line ? ':' + f.line : ''}  ${f.message}${f.fix ? '\n          fix: ' + f.fix : ''}`);
  say(`${r.errors} error(s), ${r.warnings} warning(s). Lua syntax check: ${r.lua ? 'yes (' + path.basename(r.lua) + ')' : 'no interpreter found'}.`);
}

function main(argv, io = { out: console.log, err: console.error }) {
  const say = io.out;
  try {
    const a = parseArgs(argv), cmd = a._[0];
    if (!cmd || a.help || cmd === 'help') { say(USAGE); return cmd || a.help ? 0 : 2; }
    if (cmd === 'new') {
      const r = scaffold(a._[1], { dir: a.dir, author: a.author, description: a.description });
      say(`Created ${r.dir}\n  ${r.files.join('\n  ')}\nNext: node tools/mod-cli.js test ${a._[1]}`);
      return 0;
    }
    if (cmd === 'lint') {
      const proj = readProject(a._[1]), r = lint(proj, { strict: a.strict });
      if (a.json) say(JSON.stringify(r, null, 1)); else printLint(r, say);
      return r.ok ? 0 : 1;
    }
    if (cmd === 'pack') {
      const proj = readProject(a._[1]), r = lint(proj, {});
      printLint(r, say);
      if (r.errors && !a.force) { io.err('Not packed: fix the errors above (or use --force).'); return 1; }
      const out = pack(proj, path.resolve(a.out || process.cwd()));
      say(`Packed ${out.file}\n  ${out.size} bytes, sha256 ${out.sha256}`);
      return 0;
    }
    if (cmd === 'test') {
      const target = a._[1];
      let zip, label;
      if (target && /\.forgemod$/i.test(target)) {
        if (!fs.existsSync(target)) throw fail('Not found: ' + target, 2);
        zip = fs.readFileSync(target); label = path.basename(target);
      } else {
        const proj = readProject(target), r = lint(proj, {});
        printLint(r, say);
        if (r.errors) { io.err('Not tested: fix the lint errors first.'); return 1; }
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-cli-pack-'));
        try { zip = pack(proj, tmp).buffer; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
        label = proj.manifest.id;
      }
      const t = testInstall(zip);
      say(`Test install of ${label}:`);
      for (const s of t.steps) say(`  ${s.ok ? 'ok  ' : 'FAIL'} ${s.text}`);
      say(t.ok ? 'All steps passed. (Lua was not run: loading inside the real game is still untested.)' : 'Some steps failed.');
      return t.ok ? 0 : 1;
    }
    io.err('Unknown command "' + cmd + '".\n' + USAGE); return 2;
  } catch (e) { io.err(e.message); return e.code === 2 ? 2 : 1; }
}

module.exports = { main, lint, pack, scaffold, readProject, testInstall, findLua, checkManifest, parseArgs };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
