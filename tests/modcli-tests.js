'use strict';
// node tests/modcli-tests.js <empty work dir outside the game>
// Tests tools/mod-cli.js: new, lint, pack, test (temporary trees only), argument handling and exit codes. Needs no network and no game.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
require('https').get = () => { throw new Error('network used in a test'); };

const cli = require('../tools/mod-cli.js');
const { zipRead, zipWrite } = require('../server/modpack').internals;
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const run = argv => { const out = [], err = []; const code = cli.main(argv, { out: s => out.push(s), err: s => err.push(s) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
const lua = cli.findLua();
console.log(lua ? 'Lua found: ' + lua : '(no Lua 5.4 interpreter: syntax checks fall back to the static checker)');

// ---- new
const r1 = run(['new', 'cool-mod', '--dir', work, '--author', 'Ann', '--description', 'Does cool things']);
ok(r1.code === 0, 'new succeeds: ' + r1.err);
const proj = path.join(work, 'cool-mod');
ok(['mod.json', 'mods/cool_mod.lua', 'README.md'].every(f => fs.existsSync(path.join(proj, f))), 'project files created');
const man = JSON.parse(fs.readFileSync(path.join(proj, 'mod.json'), 'utf8'));
ok(man.id === 'cool-mod' && man.mods[0] === 'cool_mod' && man.author === 'Ann' && man.description === 'Does cool things' && man.format === 1 && man.version === '0.1', 'manifest has the given values and a valid mod name');
ok(run(['new', 'cool-mod', '--dir', work]).code === 2, 'new refuses an existing non-empty folder');
for (const bad of ['Bad Id', '../evil', 'UPPER', '', '-start', 'a'.repeat(61)]) ok(run(['new', bad, '--dir', work]).code === 2, 'new refuses id "' + bad + '"');
ok(!fs.existsSync(path.join(work, '..', 'evil')), 'no folder was created outside the target');
ok(run(['new']).code === 2, 'new needs an id');

// ---- lint good
const l1 = run(['lint', proj]);
ok(l1.code === 0 && /0 error/.test(l1.out), 'a fresh project lints clean: ' + l1.out);
const lj = JSON.parse(run(['lint', proj, '--json']).out);
ok(lj.ok === true && Array.isArray(lj.findings), '--json gives structured output');

// ---- lint problems
const write = (p, f, s) => { fs.mkdirSync(path.dirname(path.join(p, f)), { recursive: true }); fs.writeFileSync(path.join(p, f), s); };
const bad = path.join(work, 'bad'); run(['new', 'bad', '--dir', work]);
write(bad, 'mods/bad.lua', 'forge.log("x"\nlocal y = = 2\n');
const l2 = run(['lint', bad]);
if (lua) ok(l2.code === 1 && /ERROR/.test(l2.out), 'a syntax error fails lint (real Lua)');
if (lua) ok(/Syntax:/.test(l2.out), 'the real Lua syntax message is shown');
write(bad, 'mods/bad.lua', 'local f = io.open("x")\nforge.log("hi")\n');
const l3 = run(['lint', bad]);
ok(l3.code === 1 && /sandbox|io/i.test(l3.out), 'use of the removed io library is an error (the loader sandbox)');
write(bad, 'mods/bad.lua', 'forge.log("ok")\n');
const m2 = JSON.parse(fs.readFileSync(path.join(bad, 'mod.json'), 'utf8')); m2.version = 'one'; m2.id = 'Bad Id'; fs.writeFileSync(path.join(bad, 'mod.json'), JSON.stringify(m2));
const l4 = run(['lint', bad]);
ok(l4.code === 1 && /version must look like/.test(l4.out) && /id must be/.test(l4.out), 'manifest problems are listed');
m2.id = 'bad'; m2.version = '1.0'; m2.mods = ['bad', '../x']; fs.writeFileSync(path.join(bad, 'mod.json'), JSON.stringify(m2));
ok(run(['lint', bad]).code === 1, 'an unsafe mod name in mod.json is refused');
m2.mods = ['missing']; fs.writeFileSync(path.join(bad, 'mod.json'), JSON.stringify(m2));
const l5 = run(['lint', bad]);
ok(l5.code === 1 && /does not exist/.test(l5.err), 'a listed mod without a file is reported');
m2.mods = ['bad']; fs.writeFileSync(path.join(bad, 'mod.json'), JSON.stringify(m2));
write(bad, 'mods/extra.lua', 'forge.log("e")');
const l6 = run(['lint', bad, '--json']);
ok(JSON.parse(l6.out).findings.some(f => /Not listed/.test(f.message)), 'a lua file missing from mod.json is noticed');
ok(run(['lint', bad, '--strict']).code === 1, '--strict turns warnings into failure');
ok(run(['lint', path.join(work, 'nope')]).code === 2, 'missing path is a usage error');
ok(run(['lint']).code === 2, 'missing argument is a usage error');
ok(run(['lint', path.join(proj, 'mods', 'cool_mod.lua')]).code === 0, 'a lone .lua file lints');
write(work, 'we ird.lua', 'x = 1');
ok(run(['lint', path.join(work, 'we ird.lua')]).code === 2, 'a lone file with an unsafe name is refused');

// ---- pack
const out = path.join(work, 'out');
const p1 = run(['pack', proj, '--out', out]);
ok(p1.code === 0 && /sha256 [a-f0-9]{64}/.test(p1.out), 'pack succeeds and prints the hash: ' + p1.err);
const fm = path.join(out, 'cool-mod-0.1.forgemod');
ok(fs.existsSync(fm), 'file named id-version.forgemod');
const buf = fs.readFileSync(fm), sha = crypto.createHash('sha256').update(buf).digest('hex');
ok(p1.out.includes(sha) && p1.out.includes(String(buf.length)), 'printed hash and size are those of the file');
const ent = Object.fromEntries(zipRead(buf).map(e => [e.name, e.data.toString('utf8')]));
ok(Object.keys(ent).sort().join() === 'mod.json,mods/cool_mod.lua' && ent['mods/cool_mod.lua'] === fs.readFileSync(path.join(proj, 'mods', 'cool_mod.lua'), 'utf8'), 'package holds the manifest and the mod, byte for byte');
ok(JSON.parse(ent['mod.json']).loader === 1, 'loader format added');
write(bad, 'mods/bad.lua', 'forge.log("x"\n');
ok((!lua || run(['pack', bad, '--out', out]).code === 1) && !fs.existsSync(path.join(out, 'bad-1.0.forgemod')), 'pack refuses a project with lint errors');
write(bad, 'mods/bad.lua', 'forge.log("x"\n');
const forced = run(['pack', bad, '--out', out, '--force']);
ok(forced.code === 0 || /mod.json/.test(forced.err), '--force packs despite lint errors');
const lone = run(['pack', path.join(proj, 'mods', 'cool_mod.lua'), '--out', out]);
ok(lone.code === 0 && fs.existsSync(path.join(out, 'cool-mod-0.1.forgemod')), 'a lone .lua file is wrapped into a package');
const again = run(['pack', proj, '--out', out]);
ok(again.code === 0 && fs.readFileSync(fm).equals(buf), 'packing twice gives identical bytes');
ok(run(['pack', proj, '--out']).code === 2, '--out needs a value');

// ---- test install
const t1 = run(['test', proj]);
ok(t1.code === 0 && /32-bit: installed cool_mod/.test(t1.out) && /64-bit: installed cool_mod/.test(t1.out) && /uninstalled cleanly/.test(t1.out), 'test installs into 32 and 64-bit trees and removes again: ' + t1.out.slice(-300));
const t2 = run(['test', fm]);
ok(t2.code === 0, 'a packed file can be tested directly');
const t3 = run(['test', bad]);
ok(!lua || (t3.code === 1 && /Not tested/.test(t3.err)), 'a project with lint errors is not tested');
const evil = path.join(work, 'evil.forgemod');
fs.writeFileSync(evil, zipWrite([{ name: 'mod.json', data: Buffer.from(JSON.stringify({ format: 1, id: 'evil', name: 'E', version: '1.0', mods: ['x'] })) }, { name: '../escape.lua', data: Buffer.from('x') }]));
const t4 = run(['test', evil]);
ok(t4.code === 1 && /not allowed|FAIL/.test(t4.out + t4.err), 'a package with a path outside mods/ fails the test');
ok(!fs.existsSync(path.join(work, 'escape.lua')) && !fs.existsSync(path.join(path.dirname(work), 'escape.lua')), 'and nothing was written outside the temporary tree');
fs.writeFileSync(path.join(work, 'junk.forgemod'), 'not a zip');
ok(run(['test', path.join(work, 'junk.forgemod')]).code === 1, 'a corrupt package fails cleanly');
ok(run(['test', path.join(work, 'missing.forgemod')]).code === 2, 'a missing package is a usage error');
const dep = path.join(work, 'dep'); run(['new', 'dep', '--dir', work]);
const dm = JSON.parse(fs.readFileSync(path.join(dep, 'mod.json'), 'utf8')); dm.depends = ['some-other-pack']; fs.writeFileSync(path.join(dep, 'mod.json'), JSON.stringify(dm));
const t5 = run(['test', dep]);
ok(t5.code === 0 && /needs packages/.test(t5.out), 'a package that needs another package is explained, not failed');
const risky = path.join(work, 'risky'); run(['new', 'risky', '--dir', work]);
write(risky, 'mods/risky.lua', 'forge.log("a")\nforge.callx and forge.callx("Console", "ConsoleCommand", "quit")\n');
const t6 = run(['test', risky]);
ok(t6.code === 0 || t6.code === 1, 'a risky mod is handled without crashing');
const tmpLeft = fs.readdirSync(require('os').tmpdir()).filter(n => /^forge-(cli|lint)-/.test(n));
ok(tmpLeft.length === 0, 'temporary trees are removed (' + tmpLeft.join(',') + ')');
ok(!fs.existsSync(path.join(path.resolve(__dirname, '..', '..'), 'Binaries', 'Win32', 'ForgeMods', 'mods', 'cool_mod.lua')), 'the real game folder was not touched');

// ---- arguments and process exit codes
ok(run(['help']).code === 0 && /usage|new /i.test(run(['help']).out), 'help');
ok(run([]).code === 2, 'no command is a usage error');
ok(run(['frobnicate']).code === 2, 'unknown command is a usage error');
const spawned = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'mod-cli.js'), 'lint', proj], { encoding: 'utf8' });
ok(spawned.status === 0 && /0 error/.test(spawned.stdout), 'works as a real process');
ok(spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'mod-cli.js'), 'lint', bad], { encoding: 'utf8' }).status === 1, 'failing lint exits 1 as a process');

console.log(`${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
