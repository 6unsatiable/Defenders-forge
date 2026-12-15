'use strict';
/*
 * Tests the load order of the hero save used by server/savesync.js on a FAKE game tree.
 * Measured on the real 64-bit game (see MODDING.md): the game loads the first readable of
 *   DunDefHeroes.dun, DunDefHeroes.dun.bak, SteamData/DunDefHeroes.dun
 * and then rewrites all three. savesync must read in the same order and write all three.
 *   node tests/saveload-tests.js <work dir outside the game>
 * The real saves are only read (as fixtures).
 */
const fs = require('fs'), path = require('path');
const WORK = path.resolve(process.argv[2] || '');
const REAL = path.resolve(__dirname, '..', '..');
if (!process.argv[2] || WORK.toLowerCase().startsWith(REAL.toLowerCase())) { console.error('usage: node tests/saveload-tests.js <work dir outside the game>'); process.exit(2); }
const S = require('../server/save'), createSync = require('../server/savesync');
const rd = f => fs.readFileSync(path.join(REAL, 'Binaries', f));
const BASE = rd('Win32/DunDefHeroes.dun');
const lvl = (buf, n) => { const p = S.unpack(buf); return S.pack(S.modify(p.raw, { changes: [{ target: 'hero', id: 0, field: 'HeroExperience', value: n }] }, { random: () => 1 }), p.unknown); };
const xpOf = buf => S.parse(S.unpack(buf).raw).heroes[0].values.HeroExperience;
let ok = 0, bad = 0;
const check = (n, c, d) => { if (c) ok++; else { bad++; console.log('  FAIL ' + n + (d ? ': ' + d : '')); } };

const GAME = path.join(WORK, 'game'), BACKUPS = path.join(WORK, 'bk');
const dir = b => path.join(GAME, 'Binaries', b === '32' ? 'Win32' : 'Win64');
const files = b => ({ main: path.join(dir(b), 'DunDefHeroes.dun'), bak: path.join(dir(b), 'DunDefHeroes.dun.bak'), steam: path.join(dir(b), 'SteamData', 'DunDefHeroes.dun') });
const mk = () => createSync({ game: GAME, backups: BACKUPS, flag: path.join(WORK, 'flag'), gameRunning: () => false });
function tree(spec32, spec64) {
  fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(BACKUPS, { recursive: true });
  for (const [b, spec] of [['32', spec32], ['64', spec64]]) {
    fs.mkdirSync(path.join(dir(b), 'SteamData'), { recursive: true });
    for (const [k, v] of Object.entries(spec)) if (v) fs.writeFileSync(files(b)[k], v);
  }
}
const A = lvl(BASE, 1111), B = lvl(BASE, 2222), C = lvl(BASE, 3333), junk = Buffer.from('this is not a save'.repeat(40));
const xp64 = () => mk().status().sides['64'];

tree({ main: A, bak: A, steam: A }, { main: B, bak: C, steam: A });
let s = xp64(); check('main file wins over .bak and SteamData', s.present && s.heroes[0].xp === 2222 && s.file.endsWith('Win64/DunDefHeroes.dun'), JSON.stringify(s.heroes));
tree({ main: A, bak: A, steam: A }, { main: junk, bak: C, steam: A });
s = xp64(); check('unreadable main: .bak is used (as the real game does)', s.present && s.heroes[0].xp === 3333 && /\.bak$/.test(s.file), s.file + JSON.stringify(s.heroes));
tree({ main: A, bak: A, steam: A }, { main: null, bak: null, steam: C });
s = xp64(); check('main and .bak missing: SteamData copy is used', s.present && s.heroes[0].xp === 3333 && /SteamData/.test(s.file), s.file);
tree({ main: A, bak: A, steam: A }, { main: junk, bak: junk, steam: junk });
s = xp64(); check('nothing readable: reported as not present and broken', !s.present && s.broken === true, JSON.stringify(s));
tree({ main: A, bak: A, steam: A }, {});
s = xp64(); check('empty build: not present, not broken', !s.present && !s.broken);

// a sync from a SteamData-only 64-bit save: 64 is the only readable source of xp 3333, newer than 32 -> copied to 32 (all three files)
tree({ main: A, bak: A, steam: A }, { main: null, bak: null, steam: C });
const t = Date.now(); fs.utimesSync(files('32').main, new Date(t - 600e3), new Date(t - 600e3)); fs.utimesSync(files('64').steam, new Date(t - 1e3), new Date(t - 1e3));
const r = mk().run({ direction: '64to32', acceptLoss: true, mode: 'newest' });
check('sync from a SteamData-only save works', r && r.ok, JSON.stringify(r).slice(0, 200));
for (const k of ['main', 'bak', 'steam']) check('32-bit ' + k + ' now holds the 64-bit save', fs.existsSync(files('32')[k]) && xpOf(fs.readFileSync(files('32')[k])) === 3333);
check('the source build is left alone (still only the SteamData copy)', !fs.existsSync(files('64').main) && !fs.existsSync(files('64').bak) && fs.existsSync(files('64').steam));
fs.rmSync(WORK, { recursive: true, force: true });
console.log(`saveload tests: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
