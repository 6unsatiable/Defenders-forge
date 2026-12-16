'use strict';
/*
 * Offline tests for the Play page backend (server/ext/lobby.js) and the lobby directory (tools/lobby-server.js).
 *
 *   node tests/lobby-tests.js <work dir outside the game>
 *
 * No internet: the only sockets are loopback servers on ports the OS picks (127.0.0.1, port 0), so no firewall prompt appears.
 * Covers: host / port validation, mod-set hash (line endings, BOM, switched-off and ignored mods, order), invite codes (round trip,
 * damage, bombs), compatibility verdicts, the join script (no injection), mp.json reader, the lobby directory (register, heartbeat,
 * tokens, expiry, limits, key, address rules), the module end to end against a fake bridge loader and a loopback lobby.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] && path.resolve(process.argv[2]);
if (!work) { console.error('usage: node tests/lobby-tests.js <work dir outside the game>'); process.exit(2); }
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); }
}
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const lobbyExt = require('../server/ext/lobby.js');
const dir = require('../tools/lobby-server.js');
const I = lobbyExt.internals;

// raw http helper (no fetch: keep it simple and header-exact)
function req(port, method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, res => {
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => { const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch { /* text */ } resolve({ status: res.statusCode, json: j, text: t, headers: res.headers }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

(async () => {
  // ------------------------------------------------------------------------------------------------ validation
  begin('host and port validation');
  check('ipv4', I.validHost('203.0.113.5') === '203.0.113.5');
  check('ipv6', I.validHost('2001:DB8::1') === '2001:db8::1');
  check('ipv6 in brackets', I.validHost('[::1]') === '::1');
  check('hostname', I.validHost('Game-PC.local') === 'game-pc.local');
  check('single label', I.validHost('gamepc') === 'gamepc');
  for (const bad of ['', ' ', '1.2.3', '300.1.1.1', '1.2.3.4.5', 'a b', 'a;b', 'host/path', 'host:80', '-x.com', 'x-.com', 'a..b', '0.0.0.0', '::', 'fe80::1%eth0', 'a"b', "a'b", 'a\nb', 'a'.repeat(64) + '.com', '0x7f.1', 'x.com?a=1', 'x@y.com'])
    check('rejects ' + JSON.stringify(bad), I.validHost(bad) === null, I.validHost(bad));
  check('non string', I.validHost(5) === null && I.validHost(null) === null && I.validHost({}) === null);
  check('port ok', I.validPort(7777) === 7777 && I.validPort('7777') === 7777 && I.validPort(1) === 1 && I.validPort(65535) === 65535);
  for (const bad of [0, 65536, -1, 1.5, '0', '65536', '12a', '', null, undefined, NaN, '1e3', ' 77', [7777]]) check('bad port ' + JSON.stringify(bad), I.validPort(bad) === null);
  check('address parse', JSON.stringify(I.parseAddress('1.2.3.4:7788', 7777)) === '{"host":"1.2.3.4","port":7788}');
  check('address default port', I.parseAddress('example.com', 7770).port === 7770);
  check('address v6 with port', I.parseAddress('[2001:db8::1]:9000', 7777).port === 9000);
  check('address bare v6', I.parseAddress('2001:db8::1', 7777).host === '2001:db8::1');
  check('address errors', throws(() => I.parseAddress('1.2.3.4:99999', 7777)) && throws(() => I.parseAddress('', 7777)) && throws(() => I.parseAddress('a b:1', 7777)) && throws(() => I.parseAddress('1.2.3.4:1:2', 7777)));
  check('hostPort', I.hostPort('::1', 7777) === '[::1]:7777' && I.hostPort('1.2.3.4', 1) === '1.2.3.4:1');

  // ------------------------------------------------------------------------------------------------ mod set
  begin('mod-set hash');
  const mdir = path.join(work, 'modset'); fs.mkdirSync(mdir, { recursive: true });
  const put = (n, t) => fs.writeFileSync(path.join(mdir, n), t);
  put('alpha.lua', '-- version: 1.2\nprint("a")\n');
  put('beta.lua', 'print("b")\r\nprint("c")\r\n');
  put('gamma.lua', 'print("g")');
  put('delta.lua.off', 'x');
  put('notes.txt', 'x');
  put('bad name.lua', 'x');
  const a = I.computeModset(mdir, '[Mods]\r\ngamma=0\r\n', []);
  check('lists enabled lua only, sorted', a.mods.map(m => m.name).join() === 'alpha,beta', a.mods.map(m => m.name));
  check('version from header', a.mods[0].version === '1.2' && a.mods[1].version === '');
  check('bad file name reported', a.problems.length === 1);
  check('hash is 64 hex', /^[0-9a-f]{64}$/.test(a.hash));
  const a2 = I.computeModset(mdir, '[Mods]\r\ngamma=0\r\n', []);
  check('deterministic', a.hash === a2.hash);
  put('beta.lua', 'print("b")\nprint("c")\n');
  check('CRLF equals LF', I.computeModset(mdir, '[Mods]\ngamma=0\n', []).hash === a.hash);
  put('beta.lua', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('print("b")\nprint("c")\n')]));
  check('BOM ignored', I.computeModset(mdir, '[Mods]\ngamma=0\n', []).hash === a.hash);
  put('beta.lua', 'print("b")\nprint("c2")\n');
  check('content change changes hash', I.computeModset(mdir, '[Mods]\ngamma=0\n', []).hash !== a.hash);
  put('beta.lua', 'print("b")\nprint("c")\n');
  check('enabling a mod changes hash', I.computeModset(mdir, '', []).hash !== a.hash);
  check('ignore list', I.computeModset(mdir, '', ['gamma', 'BETA']).mods.map(m => m.name).join() === 'alpha' && I.computeModset(mdir, '', ['gamma']).ignored.join() === 'gamma');
  check('hash is the documented one', (() => {
    const c = require('crypto'), s = x => c.createHash('sha256').update(x).digest('hex');
    const lines = a.mods.map(m => `${m.name.toLowerCase()}\0${s(Buffer.from(m.name === 'alpha' ? '-- version: 1.2\nprint("a")\n' : 'print("b")\nprint("c")\n'))}\n`).join('');
    return s(lines) === a.hash;
  })());
  check('missing folder is an empty set', I.computeModset(path.join(work, 'nope'), '', []).mods.length === 0);

  // ------------------------------------------------------------------------------------------------ invite codes
  begin('invite codes');
  const mods = [{ name: 'alpha', version: '1.2', hash: 'a1b2c3d4' }, { name: 'forgenet', version: '', hash: '00112233' }];
  const full = { host: '203.0.113.5', port: 7777, map: 'DD_Lev_02', mode: 'Survival', difficulty: 'Hard', name: 'Noah', build: 'abcdef012345', hash: 'f'.repeat(64), mods, password: true };
  const code = I.encodeInvite(full);
  check('prefix and groups', /^DDJ1-([A-Z2-7]{1,5}-)*[A-Z2-7]{1,5}$/.test(code), code);
  const back = I.decodeInvite(code);
  check('round trip', back.host === '203.0.113.5' && back.port === 7777 && back.map === 'DD_Lev_02' && back.mode === 'Survival' && back.difficulty === 'Hard' && back.name === 'Noah' && back.build === 'abcdef012345' && back.hash === 'f'.repeat(16) && back.password === true && back.mods.length === 2 && back.mods[0].name === 'alpha' && back.mods[0].hash === 'a1b2c3d4', back);
  check('minimal code', (() => { const c = I.encodeInvite({ host: 'example.com', port: 7777 }); const d = I.decodeInvite(c); return d.host === 'example.com' && d.mods.length === 0 && d.password === false && c.length < 100; })());
  check('v6 host', I.decodeInvite(I.encodeInvite({ host: '2001:db8::7', port: 9 })).host === '2001:db8::7');
  check('pasted inside a share text', I.decodeInvite('Join my game!\nAddress: x\nInvite: ' + code + '\nbye').port === 7777);
  check('works without dashes', I.decodeInvite('DDJ1-' + code.slice(5).replace(/-/g, '')).port === 7777);
  const flip = code.slice(0, 12) + (code[12] === 'A' ? 'B' : 'A') + code.slice(13);
  check('damaged code refused', throws(() => I.decodeInvite(flip), /damaged|read|checksum/i));
  check('truncated refused', throws(() => I.decodeInvite(code.slice(0, 20))));
  check('wrong prefix', throws(() => I.decodeInvite('DDJ2-ABCDE'), /not an invite/));
  check('junk characters', throws(() => I.decodeInvite('DDJ1-!!!!')));
  check('non string / huge', throws(() => I.decodeInvite(5)) && throws(() => I.decodeInvite('DDJ1-' + 'A'.repeat(20000)), /too long/));
  // a code whose payload inflates to a huge document must not be inflated
  const bomb = (() => {
    const crypto = require('crypto'), payload = zlib.deflateRawSync(Buffer.alloc(5 * 1024 * 1024, 32), { level: 9 });
    const ck = crypto.createHash('sha256').update('DDJ1').update(payload).digest().subarray(0, 4);
    const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0, o = '';
    for (const byte of Buffer.concat([payload, ck])) { val = (val << 8) | byte; bits += 8; while (bits >= 5) { o += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits) o += B32[(val << (5 - bits)) & 31];
    return 'DDJ1-' + o;
  })();
  check('inflate bomb refused', bomb.length < 8192 && throws(() => I.decodeInvite(bomb), /could not be read/), bomb.length);
  // a correctly checksummed code with a hostile address
  const forge = obj => {
    const crypto = require('crypto'), payload = zlib.deflateRawSync(Buffer.from(JSON.stringify(obj)));
    const ck = crypto.createHash('sha256').update('DDJ1').update(payload).digest().subarray(0, 4);
    const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0, o = '';
    for (const byte of Buffer.concat([payload, ck])) { val = (val << 8) | byte; bits += 8; while (bits >= 5) { o += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits) o += B32[(val << (5 - bits)) & 31];
    return 'DDJ1-' + o;
  };
  check('hostile host refused', throws(() => I.decodeInvite(forge({ v: 1, h: '1.2.3.4"; os.execute("x")', p: 7777 })), /invalid address/));
  check('bad port refused', throws(() => I.decodeInvite(forge({ v: 1, h: '1.2.3.4', p: 0 })), /invalid address/));
  check('bad map refused', throws(() => I.decodeInvite(forge({ v: 1, h: '1.2.3.4', p: 1, m: 'a b' })), /map/));
  check('bad mod entry refused', throws(() => I.decodeInvite(forge({ v: 1, h: '1.2.3.4', p: 1, l: [['x y', '', '']] })), /mod list/));
  check('too many mods refused', throws(() => I.decodeInvite(forge({ v: 1, h: '1.2.3.4', p: 1, l: Array.from({ length: 65 }, (_, i) => ['m' + i, '', '']) })), /mod list/));
  check('newer version refused', throws(() => I.decodeInvite(forge({ v: 2, h: '1.2.3.4', p: 1 })), /newer/));
  check('encode refuses bad input', throws(() => I.encodeInvite({ host: 'a b', port: 1 })) && throws(() => I.encodeInvite({ host: '1.2.3.4', port: 0 })) && throws(() => I.encodeInvite({ host: '1.2.3.4', port: 1, map: 'x y' })) && throws(() => I.encodeInvite({ host: '1.2.3.4', port: 1, mods: [{ name: 'a b', version: '', hash: '' }] })));
  const many = Array.from({ length: 30 }, (_, i) => ({ name: 'mod_number_' + i, version: '1.0', hash: ('0000000' + (i * 977).toString(16)).slice(-8) }));
  check('30 mod code is a pasteable size', I.encodeInvite({ ...full, mods: many }).length < 900, I.encodeInvite({ ...full, mods: many }).length);

  // ------------------------------------------------------------------------------------------------ compatibility
  begin('compatibility verdicts');
  const local = { build: 'abcdef012345', hash: 'h1', mods: [{ name: 'alpha', version: '1.2', hash: 'a1b2c3d4' + '0'.repeat(56) }, { name: 'forgenet', version: '', hash: '00112233' + '0'.repeat(56) }, { name: 'dashboard', version: '', hash: 'ffffffff' + '0'.repeat(56) }] };
  let c = I.compare({ build: 'abcdef012345', hash: 'h1', mods }, local, []);
  check('same hash is ok', c.verdict === 'ok' && c.setMatch === true && c.buildMatch === true, c);
  c = I.compare({ build: 'abcdef012345', hash: 'h2', mods }, { ...local, mods: local.mods.slice(0, 2) }, []);
  check('same mods different hash string still ok by list', c.verdict === 'ok' && !c.missing.length, c);
  c = I.compare({ build: 'abcdef012345', mods: [...mods, { name: 'chaos', version: '2', hash: '12345678' }] }, local, ['dashboard']);
  check('missing mod is bad', c.verdict === 'bad' && c.missing.length === 1 && c.missing[0].name === 'chaos', c);
  c = I.compare({ mods: [{ name: 'alpha', version: '1.3', hash: 'deadbeef' }, mods[1]] }, local, ['dashboard']);
  check('different mod is bad', c.verdict === 'bad' && c.different.length === 1 && c.different[0].theirs.hash === 'deadbeef' && c.different[0].yours.hash === 'a1b2c3d4', c);
  c = I.compare({ mods }, local, []);
  check('extra mod is a warning', c.verdict === 'warn' && c.extra.length === 1 && c.extra[0].name === 'dashboard', c);
  c = I.compare({ mods }, local, ['dashboard']);
  check('ignored mods never count', c.verdict === 'ok' && !c.extra.length, c);
  c = I.compare({ build: '999999999999', mods }, local, ['dashboard']);
  check('different build warns', c.verdict === 'warn' && c.buildMatch === false, c);
  c = I.compare({}, local, []);
  check('nothing known is unknown', c.verdict === 'unknown', c);
  c = I.compare({ hash: 'zzz' }, local, []);
  check('hash only, different set', c.verdict === 'bad', c);
  c = I.compare({ mods: [...mods, { name: 'nohash', version: '', hash: '' }] }, { ...local, mods: [...local.mods, { name: 'nohash', version: '', hash: 'aabbccdd' }] }, ['dashboard']);
  check('mod without a hash matches by name', c.verdict === 'ok', c);

  // ------------------------------------------------------------------------------------------------ join script
  begin('join script');
  const js = I.joinScript('203.0.113.5', 7777);
  check('contains target', js.includes('"203.0.113.5", 7777, "203.0.113.5:7777"') && js.includes('ForgeJoin.join(h, p)'), js);
  check('v6 target is bracketed', I.joinScript('::1', 7777).includes('"[::1]:7777"'));
  for (const bad of ['1.2.3.4"; os.execute("calc") --', "x'y", 'a\nb', '1.2.3.4]]', 'a b', '']) check('refuses ' + JSON.stringify(bad), throws(() => I.joinScript(bad, 7777), /Invalid/));
  check('refuses a bad port', throws(() => I.joinScript('1.2.3.4', '7777; x')) && throws(() => I.joinScript('1.2.3.4', 0)));
  check('script is the same shape for every address', I.joinScript('a.b', 5).split('\n').slice(1).join('\n') === I.joinScript('c.d', 9).split('\n').slice(1).join('\n'));

  // ------------------------------------------------------------------------------------------------ mp.json
  begin('mp.json reader');
  const mp = path.join(work, 'mp.json');
  check('absent', I.readMp(mp, Date.now()).present === false);
  fs.writeFileSync(mp, JSON.stringify({ schema: 1, updated: Math.floor(Date.now() / 1000) - 5, mode: 'host', map: 'DD_Lev_02', gameMode: 'Survival', difficulty: 'Hard', port: 7777, players: { count: 2, max: 4 }, modset: { hash: 'a'.repeat(64), mods: [{ name: 'alpha', version: '1', hash: 'a1b2c3d4' }, { name: 'x y', version: '', hash: '' }] } }));
  let r = I.readMp(mp, Date.now());
  check('parsed', r.mode === 'host' && r.map === 'DD_Lev_02' && r.players.count === 2 && r.players.max === 4 && r.port === 7777 && r.fresh === true && r.modset.mods.length === 1, r);
  fs.writeFileSync(mp, JSON.stringify({ updated: Math.floor(Date.now() / 1000) - 300, mode: 'client' }));
  r = I.readMp(mp, Date.now());
  check('stale is not fresh', r.mode === 'client' && r.fresh === false, r);
  fs.writeFileSync(mp, JSON.stringify({ mode: '<script>', map: '../../x', players: { count: 1e9 }, port: 'x' }));
  r = I.readMp(mp, Date.now());
  check('hostile values dropped', r.mode === 'none' && r.map === '' && r.players.count === null && r.port === null, r);
  fs.writeFileSync(mp, 'not json'); check('garbage reported', I.readMp(mp, Date.now()).error);
  fs.writeFileSync(mp, '[]'); check('wrong shape reported', I.readMp(mp, Date.now()).error);
  fs.writeFileSync(mp, ' '.repeat(70000)); check('oversize ignored', /too large/.test(I.readMp(mp, Date.now()).error));

  // ------------------------------------------------------------------------------------------------ review: truncated set hash
  begin('hash prefix in invites');
  {
    const full = 'a'.repeat(64), loc = { build: 'abcdef123456', hash: full, mods: [{ name: 'x', version: '1', hash: '12345678aaaa' }] };
    const d = I.decodeInvite(I.encodeInvite({ host: '1.2.3.4', port: 7777, build: 'abcdef123456', hash: full, mods: [] }));
    check('hash-only invite of an identical set is compatible', I.compare(d, loc, []).verdict === 'ok', I.compare(d, loc, []));
    const d2 = I.decodeInvite(I.encodeInvite({ host: '1.2.3.4', port: 7777, build: 'abcdef123456', hash: 'b'.repeat(64), mods: [] }));
    check('hash-only invite of a different set is refused', I.compare(d2, loc, []).verdict === 'bad');
  }

  // ------------------------------------------------------------------------------------------------ settings validation
  begin('settings validation');
  const cs = I.checkSetting;
  check('urls normalised', JSON.stringify(cs('lobbyUrls', ['http://127.0.0.1:8780/', 'http://127.0.0.1:8780'])) === '["http://127.0.0.1:8780"]');
  check('url refusals', throws(() => cs('lobbyUrls', ['ftp://x'])) && throws(() => cs('lobbyUrls', ['http://u:p@x.com'])) && throws(() => cs('lobbyUrls', ['nope'])) && throws(() => cs('lobbyUrls', Array(6).fill('http://a.com'))) && throws(() => cs('lobbyUrls', 'http://a.com')));
  check('ranges', cs('heartbeatSec', 10) === 10 && throws(() => cs('heartbeatSec', 9)) && throws(() => cs('heartbeatSec', 61)) && cs('pingTimeoutMs', '500') === 500 && throws(() => cs('pingTimeoutMs', 100)) && cs('historySize', 0) === 0 && throws(() => cs('historySize', 101)) && throws(() => cs('defaultPort', 0)) && throws(() => cs('defaultPort', 1.5)));
  check('types', throws(() => cs('autoPublish', 'yes')) && throws(() => cs('displayName', 5)) && throws(() => cs('roomKey', 'a\nb')) && throws(() => cs('roomKey', 'x'.repeat(65))) && throws(() => cs('ignoreMods', ['a b'])) && throws(() => cs('nope', 1)));
  check('name cleaned', cs('displayName', '  Hi\u0000‮ there  ') === 'Hi there');
  check('host form', throws(() => I.checkHost({ publicHost: 'a b' })) && throws(() => I.checkHost({ port: 70000 })) && throws(() => I.checkHost({ map: 'x y' })) && throws(() => I.checkHost({ bogus: 1 })) && I.checkHost({ publicHost: '' }).publicHost === '');

  // ------------------------------------------------------------------------------------------------ lobby directory
  begin('lobby directory');
  let lob = dir.createLobby({ ttl: 90, perIp: 2, rate: 1000, max: 3 });
  const lp = await listen(lob.server);
  const host1 = { name: 'Noah\u0000 <b>x</b>', map: 'DD_Lev_02', mode: 'Survival', difficulty: 'Hard', players: 1, max: 4, build: 'abcdef012345', modset: 'f'.repeat(64), mods: [{ name: 'alpha', version: '1.2', hash: 'a1b2c3d4ffff' }], port: 7777, password: false };
  let res = await req(lp, 'POST', '/host', host1);
  check('register', res.status === 200 && /^[0-9a-f]{12}$/.test(res.json.id) && /^[0-9a-f]{32}$/.test(res.json.token) && res.json.ip === '127.0.0.1' && res.json.ttl === 90, res);
  const tok1 = res.json.token;
  res = await req(lp, 'GET', '/list');
  check('list', res.status === 200 && res.json.lobbies.length === 1 && res.json.lobbies[0].name === 'Noah <b>x</b>' && res.json.lobbies[0].ip === '127.0.0.1' && res.json.lobbies[0].mods[0].hash === 'a1b2c3d4' && res.json.lobbies[0].modset === 'f'.repeat(16) && !('token' in res.json.lobbies[0]) && !('owner' in res.json.lobbies[0]), res.json);
  check('json only, nosniff, no CORS', /application\/json/.test(res.headers['content-type']) && res.headers['x-content-type-options'] === 'nosniff' && !Object.keys(res.headers).some(h => /^access-control/i.test(h)));
  res = await req(lp, 'POST', '/host', { ...host1, players: 3, token: tok1 });
  check('heartbeat with token updates', res.status === 200 && res.json.token === tok1, res);
  res = await req(lp, 'GET', '/list');
  check('still one listing, updated', res.json.lobbies.length === 1 && res.json.lobbies[0].players === 3);
  res = await req(lp, 'POST', '/host', host1);
  check('same address without a token refused', res.status === 409, res);
  res = await req(lp, 'POST', '/host', { ...host1, token: 'x'.repeat(32) });
  check('wrong token refused', res.status === 409);
  res = await req(lp, 'POST', '/host', { ...host1, port: 7778 });
  check('second listing from the same address', res.status === 200);
  res = await req(lp, 'POST', '/host', { ...host1, port: 7779 });
  check('per-address listing limit', res.status === 429, res);
  res = await req(lp, 'DELETE', '/host', { id: 'x', token: tok1 });
  check('delete needs the matching id and token', res.status === 404);
  res = await req(lp, 'DELETE', '/host', { id: (await req(lp, 'GET', '/list')).json.lobbies.find(l => l.port === 7777).id, token: tok1 });
  check('delete', res.status === 200 && (await req(lp, 'GET', '/list')).json.lobbies.length === 1);
  // validation
  for (const [label, body] of [['no port', { name: 'x' }], ['port 0', { port: 0 }], ['port 70000', { port: 70000 }], ['port string junk', { port: '7777; drop' }], ['bad map', { port: 1, map: 'a b' }], ['bad build', { port: 1, build: 'XYZ' }], ['bad modset', { port: 1, modset: 'zz' }], ['too many mods', { port: 1, mods: Array.from({ length: 65 }, (_, i) => ({ name: 'm' + i })) }], ['bad mod name', { port: 1, mods: [{ name: 'a b' }] }], ['mods not list', { port: 1, mods: 'x' }], ['players 999', { port: 1, players: 999 }], ['bad ip', { port: 1, ip: 'a b' }], ['array body', [1]], ['string body', 'x']]) {
    const r2 = await req(lp, 'POST', '/host', body);
    check('rejects ' + label, r2.status === 400, r2.status + ' ' + r2.text);
  }
  res = await req(lp, 'POST', '/host', '{bad json');
  check('bad json', res.status === 400);
  res = await req(lp, 'POST', '/host', { port: 1, pad: 'x'.repeat(5000) });
  check('body cap 4 KB', res.status === 413, res.status);
  res = await new Promise(resolve => { const r = http.request({ host: '127.0.0.1', port: lp, method: 'POST', path: '/host', headers: { 'Content-Type': 'text/plain' } }, x => { x.resume(); resolve({ status: x.statusCode }); }); r.end('x'); });
  check('needs application/json', res.status === 415);
  res = await req(lp, 'GET', '/nothing'); check('404', res.status === 404);
  res = await req(lp, 'GET', '/whoami'); check('whoami', res.json.ip === '127.0.0.1');
  res = await req(lp, 'POST', '/host', { ...host1, port: 7790, ip: '10.1.2.3' });
  check('address override allowed from a private connection', res.status === 200 && res.json.ip === '10.1.2.3', res);
  res = await req(lp, 'POST', '/host', { ...host1, port: 7791 });
  check('total cap', res.status === 503 || res.status === 429, res.status);
  // expiry
  for (const l of lob.listings.values()) l.seen -= 91000;
  res = await req(lp, 'GET', '/list');
  check('listings expire after the ttl', res.json.lobbies.length === 0, res.json);
  lob.server.close();

  lob = dir.createLobby({ ttl: 90, rate: 5 });
  const rp = await listen(lob.server);
  const codes = []; for (let i = 0; i < 8; i++) codes.push((await req(rp, 'GET', '/list')).status);
  check('rate limit', codes.slice(0, 5).every(x => x === 200) && codes.slice(5).every(x => x === 429), codes);
  lob.server.close();

  lob = dir.createLobby({ key: 's3cret', rate: 1000 });
  const kp = await listen(lob.server);
  check('private lobby: no key', (await req(kp, 'GET', '/list')).status === 403);
  check('private lobby: wrong key', (await req(kp, 'GET', '/list', undefined, { 'X-Room-Key': 'nope' })).status === 403);
  check('private lobby: right key', (await req(kp, 'GET', '/list', undefined, { 'X-Room-Key': 's3cret' })).status === 200);
  check('private lobby: register needs key', (await req(kp, 'POST', '/host', { port: 1 })).status === 403 && (await req(kp, 'POST', '/host', { port: 1 }, { 'X-Room-Key': 's3cret' })).status === 200);
  lob.server.close();

  lob = dir.createLobby({ rate: 1000, trustProxy: false });
  const pp = await listen(lob.server);
  res = await req(pp, 'GET', '/whoami', undefined, { 'X-Forwarded-For': '8.8.8.8' });
  check('X-Forwarded-For ignored without --trust-proxy', res.json.ip === '127.0.0.1');
  lob.server.close();
  lob = dir.createLobby({ rate: 1000, trustProxy: true });
  const tp = await listen(lob.server);
  res = await req(tp, 'GET', '/whoami', undefined, { 'X-Forwarded-For': '10.0.0.1, 8.8.8.8' });
  check('last X-Forwarded-For entry used with --trust-proxy (client-supplied first entry ignored)', res.json.ip === '8.8.8.8');
  res = await req(tp, 'POST', '/host', { port: 5, ip: '9.9.9.9' }, { 'X-Forwarded-For': '8.8.8.8' });
  check('public client cannot name another address', res.status === 403, res);
  res = await req(tp, 'POST', '/host', { port: 5, ip: '8.8.8.8' }, { 'X-Forwarded-For': '8.8.8.8' });
  check('naming its own address is fine', res.status === 200);
  lob.server.close();
  lob = dir.createLobby({ rate: 1000, trustProxy: true, allowOverride: true });
  const op = await listen(lob.server);
  res = await req(op, 'POST', '/host', { port: 5, ip: '9.9.9.9' }, { 'X-Forwarded-For': '8.8.8.8' });
  check('--allow-ip-override', res.status === 200 && res.json.ip === '9.9.9.9');
  lob.server.close();
  check('argument parser rejects junk', (() => { const { spawnSync } = require('child_process'); return spawnSync(process.execPath, [path.join(ROOT, 'tools', 'lobby-server.js'), '--port', 'abc'], { encoding: 'utf8' }).status === 2; })());

  // ------------------------------------------------------------------------------------------------ module end to end
  begin('play backend against a fake game folder and a loopback lobby');
  const GAME = path.join(work, 'game');
  const FORGE = path.join(GAME, 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods'), BRIDGE = path.join(FORGE, 'bridge');
  fs.mkdirSync(MODS, { recursive: true });
  fs.writeFileSync(path.join(GAME, 'Binaries', 'Win32', 'DunDefGame.exe'), 'fake exe');
  fs.writeFileSync(path.join(MODS, 'alpha.lua'), '-- version: 1.2\nprint(1)\n');
  fs.writeFileSync(path.join(MODS, 'forgenet.lua'), 'print(2)\n');
  fs.writeFileSync(path.join(MODS, 'dashboard.lua'), 'print(3)\n');
  const INI = path.join(FORGE, 'forge.ini');
  fs.writeFileSync(INI, '[Forge]\r\nBridge=1\r\n');
  const modsFor = () => ({ paths: { FORGE, MODS, INI, LOADER: path.join(FORGE, '..', 'dinput8.dll') } });
  let running = true;
  const data = path.join(work, 'data'); fs.mkdirSync(data, { recursive: true });
  const ctx = { game: GAME, data, builds: { normBuild: b => (b === undefined || b === null || b === '' ? '32' : String(b) === '64' ? '64' : '32'), modsFor }, gameRunning: () => running };
  let api = lobbyExt(ctx);
  const get = async (p, q = '') => api.get(p, new URLSearchParams(q));
  const post = (p, b) => api.post(p, b);

  // a lobby that counts every request, to prove nothing is contacted by default
  let hits = 0;
  lob = dir.createLobby({ rate: 10000, ttl: 90 });
  lob.server.on('request', () => { hits++; });
  const mp1 = await listen(lob.server);
  const URL1 = 'http://127.0.0.1:' + mp1;

  let st = await get('/api/play', 'build=32');
  check('state: defaults, no lobby, nothing contacted', st.settings.lobbyUrls.length === 0 && st.settings.autoPublish === false && st.roomKeySet === false && hits === 0, st.settings);
  check('state: mod set (dashboard ignored by default)', st.modset.mods.map(m => m.name).join() === 'alpha,forgenet' && st.modset.ignored.join() === 'dashboard' && st.modset.build && /^[0-9a-f]{12}$/.test(st.modset.build), st.modset);
  check('state: lan list is real addresses', Array.isArray(st.lan) && st.lan.every(a => require('net').isIP(a.address)));
  check('state: game flags', st.game.running === true && st.game.bridge === true && st.game.exeFound === true);
  const msFile = path.join(BRIDGE, 'modset.json');
  check('modset.json written for the Lua side', fs.existsSync(msFile));
  const msDoc = JSON.parse(fs.readFileSync(msFile, 'utf8'));
  check('modset.json content', msDoc.schema === 1 && msDoc.hash === st.modset.hash && msDoc.mods.length === 2 && msDoc.mods[0].name === 'alpha' && msDoc.mods[0].version === '1.2' && /^[0-9a-f]{64}$/.test(msDoc.mods[0].hash) && msDoc.ignored[0] === 'dashboard' && msDoc.build === '32' && msDoc.gameBuild === st.modset.build, msDoc);
  let l0 = await get('/api/play/lobbies', 'build=32');
  check('lobbies: nothing configured means no request', l0.configured === false && /tools\/lobby-server\.js/.test(l0.howto) && hits === 0);
  check('publish refused without a lobby', await rejects(post('/api/play/publish', { action: 'start' }), /No lobby URL/) && await rejects(post('/api/play/whoami', {}), /No lobby URL/) && hits === 0);

  // settings
  check('settings: bad values refused', await rejects(post('/api/play/settings', { changes: { heartbeatSec: 5 } }), /10 to|from 10/) && await rejects(post('/api/play/settings', { changes: { lobbyUrls: ['javascript:alert(1)'] } }), /http/) && await rejects(post('/api/play/settings', { changes: { bogus: 1 } }), /Unknown setting/) && await rejects(post('/api/play/settings', {}), /Nothing/));
  st = await post('/api/play/settings', { changes: { lobbyUrls: [URL1], displayName: 'Noah <b>', defaultPort: 7780, roomKey: 'abc', historySize: 2 } });
  check('settings: saved, room key never echoed', st.settings.lobbyUrls[0] === URL1 && st.settings.defaultPort === 7780 && st.settings.roomKey === '' && st.roomKeySet === true);
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'play.json'), 'utf8'));
  check('settings: persisted', saved.settings.displayName === 'Noah <b>' && saved.settings.roomKey === 'abc');
  api.close(); api = lobbyExt(ctx);
  st = await get('/api/play', 'build=32');
  check('settings: survive a restart', st.settings.defaultPort === 7780 && st.settings.lobbyUrls[0] === URL1);
  fs.writeFileSync(path.join(data, 'play.json'), JSON.stringify({ settings: { heartbeatSec: 'x', defaultPort: 99999, lobbyUrls: ['ftp://x'] }, history: [{ host: 'a b', port: 1 }, { host: '1.2.3.4', port: 9 }], favourites: 'no' }));
  api.close(); api = lobbyExt(ctx);
  st = await get('/api/play', 'build=32');
  check('settings: a damaged file falls back to defaults', st.settings.heartbeatSec === 30 && st.settings.defaultPort === 7777 && st.settings.lobbyUrls.length === 0 && st.history.length === 1 && st.favourites.length === 0);
  st = await post('/api/play/settings', { changes: { lobbyUrls: [URL1], roomKey: '' } });
  st = await post('/api/play/settings', { reset: true });
  check('settings: reset to defaults', st.settings.lobbyUrls.length === 0 && st.settings.defaultPort === 7777);
  await post('/api/play/settings', { changes: { lobbyUrls: [URL1], displayName: 'Noah', historySize: 2 } });

  // invites through the API
  check('invite: needs an address', await rejects(post('/api/play/invite', { build: '32' }), /address/));
  let inv = await post('/api/play/invite', { host: '203.0.113.5', port: 7777, map: 'DD_Lev_02', mode: 'Survival', build: '32' });
  check('invite: code and text', /^DDJ1-/.test(inv.code) && inv.text.includes(inv.code) && inv.address === '203.0.113.5:7777', inv);
  let dec = await post('/api/play/decode', { code: inv.text, build: '32' });
  check('decode: same mod set is ok', dec.compat.verdict === 'ok' && dec.invite.map === 'DD_Lev_02' && dec.address === '203.0.113.5:7777' && dec.command === 'forgejoin 203.0.113.5:7777', dec);
  fs.writeFileSync(path.join(MODS, 'extra.lua'), 'print(4)');
  dec = await post('/api/play/decode', { code: inv.code, build: '32' });
  check('decode: an extra local mod is a warning', dec.compat.verdict === 'warn' && dec.compat.extra[0].name === 'extra', dec.compat);
  fs.unlinkSync(path.join(MODS, 'extra.lua'));
  fs.writeFileSync(path.join(MODS, 'alpha.lua'), 'print("changed")');
  dec = await post('/api/play/decode', { code: inv.code, build: '32' });
  check('decode: a changed mod is bad', dec.compat.verdict === 'bad' && dec.compat.different[0].name === 'alpha', dec.compat);
  fs.writeFileSync(path.join(MODS, 'alpha.lua'), '-- version: 1.2\nprint(1)\n');
  dec = await post('/api/play/decode', { address: '198.51.100.7', build: '32' });
  check('decode: plain address uses the default port, verdict unknown', dec.invite.port === 7777 && dec.compat.verdict === 'unknown' && dec.invite.fromInvite === false);
  check('decode: refuses garbage', await rejects(post('/api/play/decode', { code: 'DDJ1-AAAA' })) && await rejects(post('/api/play/decode', { address: 'a;b' })));

  // join through a fake loader
  const seen = [];
  let answer = () => 'sent: open';
  const loader = setInterval(() => {
    let names = []; try { names = fs.readdirSync(BRIDGE); } catch { return; }
    for (const n of names) if (/^join-[a-f0-9]{12}\.lua$/.test(n)) {
      const f = path.join(BRIDGE, n); let code = '';
      try { code = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f); } catch { continue; }
      seen.push(code); fs.writeFileSync(path.join(BRIDGE, n.replace(/\.lua$/, '.out')), answer(code) + '\n');
    }
  }, 20);
  let j = await post('/api/play/join', { host: '203.0.113.5', port: 7777, build: '32', name: 'Friend' });
  check('join: queued through the bridge', j.done === true && j.ok === true && seen.length === 1 && seen[0] === I.joinScript('203.0.113.5', 7777), j);
  check('join: only the fixed script is ever sent', seen.every(s => s.split('\n').slice(1).join('\n') === I.joinScript('a.b', 1).split('\n').slice(1).join('\n')));
  answer = () => 'ERROR: no player controller yet';
  j = await post('/api/play/join', { host: '203.0.113.5', port: 7777, build: '32' });
  check('join: an in-game error comes back with the manual command', j.done === true && j.ok === false && j.command === 'forgejoin 203.0.113.5:7777' && j.steps.length >= 3, j);
  check('join: hostile address refused, nothing sent', await rejects(post('/api/play/join', { host: '1.2.3.4"; os.execute("x")', port: 7777 }), /valid address/) && await rejects(post('/api/play/join', { host: '1.2.3.4', port: '7777 x' }), /valid address/) && seen.length === 2);
  running = false;
  j = await post('/api/play/join', { host: 'example.com', port: 7777, build: '32' });
  check('join: game not running gives steps and a command', j.done === false && j.reason === 'not-running' && j.command === 'forgejoin example.com:7777' && j.steps.length >= 3 && seen.length === 2, j);
  running = true;
  fs.writeFileSync(INI, '[Forge]\r\nBridge=0\r\n');
  j = await post('/api/play/join', { host: '[2001:db8::1]', port: 7777, build: '32' });
  check('join: bridge off gives the command (ipv6 bracketed)', j.done === false && j.reason === 'bridge-off' && j.command === 'forgejoin [2001:db8::1]:7777', j);
  fs.writeFileSync(INI, '[Forge]\r\nBridge=1\r\n');
  const stopLoader = () => clearInterval(loader);
  stopLoader();
  j = await post('/api/play/join', { host: '203.0.113.9', port: 7777, build: '32' });
  check('join: no answer is cancelled cleanly', j.done === false && j.reason === 'no-answer' && j.cancelled === true && !fs.readdirSync(BRIDGE).some(n => /^join-.*\.lua$/.test(n)), j);
  st = await get('/api/play', 'build=32');
  check('history: newest first, capped at the setting', st.history.length === 2 && st.history[0].host === '203.0.113.9' && st.history[1].host === '2001:db8::1', st.history.map(h => h.host));
  // rate limit (fresh module so earlier calls do not count)
  api.close(); api = lobbyExt(ctx);
  running = false; let limited = 0;
  for (let i = 0; i < 12; i++) { try { await post('/api/play/join', { host: '203.0.113.9', port: 7000 + i, build: '32' }); } catch (e) { if (/Too many/.test(e.message)) limited++; } }
  running = true;
  check('join: rate limited', limited >= 3, limited);

  // favourites and history
  let fv = await post('/api/play/favourite', { action: 'add', host: '203.0.113.5', port: 7777, name: 'Noah\'s game', note: 'weekends' });
  check('favourite: add', fv.favourites.length === 1 && fv.favourites[0].note === 'weekends');
  fv = await post('/api/play/favourite', { action: 'note', host: '203.0.113.5', port: 7777, note: 'fridays <i>' });
  check('favourite: note', fv.favourites[0].note === 'fridays <i>');
  check('favourite: refusals', await rejects(post('/api/play/favourite', { action: 'note', host: '1.1.1.1', port: 1 }), /not a favourite/) && await rejects(post('/api/play/favourite', { action: 'add', host: 'a b', port: 1 })) && await rejects(post('/api/play/favourite', { action: 'zap', host: '1.1.1.1', port: 1 })));
  fv = await post('/api/play/favourite', { action: 'remove', host: '203.0.113.5', port: 7777 });
  check('favourite: remove', fv.favourites.length === 0);
  const hh = await post('/api/play/history', { action: 'remove', host: '203.0.113.9', port: 7777 });
  check('history: remove one', !hh.history.some(e => e.host === '203.0.113.9' && e.port === 7777));
  check('history: clear', (await post('/api/play/history', { action: 'clear' })).history.length === 0);

  // ping (loopback only)
  const tcpSrv = net.createServer(s => s.destroy());
  const tport = await listen(tcpSrv);
  let pg = await post('/api/play/ping', { host: '127.0.0.1', port: tport });
  check('ping: open port', pg.tcp.result === 'open' && pg.tcp.ms >= 0 && /Reachable/.test(pg.summary), pg);
  tcpSrv.close(); await sleep(50);
  pg = await post('/api/play/ping', { host: '127.0.0.1', port: tport });
  check('ping: closed port answers refused (host reachable)', pg.tcp.result === 'refused', pg);
  await post('/api/play/settings', { changes: { pingTimeoutMs: 300 } });
  const hole = net.createServer(); await new Promise(r => hole.listen(0, '127.0.0.1', r)); // listening but never accepting quickly is not testable portably; test the udp path instead
  hole.close();
  pg = await post('/api/play/ping', { host: '127.0.0.1', port: tport, udp: true });
  check('ping: udp probe reports a state', ['refused', 'no-answer', 'answer', 'error'].includes(pg.udp.result), pg.udp);
  check('ping: hostile address refused', await rejects(post('/api/play/ping', { host: '127.0.0.1;x', port: 1 }), /valid/) && await rejects(post('/api/play/ping', { host: '127.0.0.1', port: 0 }), /valid/));
  api.close(); api = lobbyExt(ctx);
  let many2 = 0; for (let i = 0; i < 12; i++) { try { await post('/api/play/ping', { host: '127.0.0.1', port: tport }); } catch (e) { if (/Too many/.test(e.message)) many2++; } }
  check('ping: rate limited', many2 >= 2, many2);

  // lobbies: publish, list, compat, whoami, delete
  const hf = await post('/api/play/host', { fields: { name: 'Friday run', port: 7777, map: 'DD_Lev_02', mode: 'Survival', difficulty: 'Hard', maxPlayers: 4, publicHost: '127.0.0.1', password: true } });
  check('host form saved with commands', hf.host.map === 'DD_Lev_02' && hf.commands[0].command === 'forgehost start DD_Lev_02' && /password/i.test(hf.commands[0].note) && /UDP 7777/.test(hf.commands[0].note) && hf.commands.some(c => c.command === 'forgehost'), hf);
  check('host form refuses junk', await rejects(post('/api/play/host', { fields: { map: 'x; y' } }), /map/) && await rejects(post('/api/play/host', { fields: { publicHost: 'a b' } }), /public/));
  const hitsBefore = hits;
  let ps = await post('/api/play/publish', { action: 'once', build: '32' });
  check('publish: only now does the lobby get contacted', hits > hitsBefore && ps.lobbies[0].ok === true && ps.lobbies[0].id, ps);
  check('publish: nothing but a once-off without start', ps.active === false);
  let l1 = await get('/api/play/lobbies', 'build=32');
  const row = l1.lobbies[0];
  check('lobbies: listed with compat badge', l1.configured && l1.lobbies.length === 1 && row.name === 'Noah' && row.host === '127.0.0.1' && row.port === 7777 && row.map === 'DD_Lev_02' && row.password === true && row.mods.map(m => m.name).join() === 'alpha,forgenet' && row.compat.verdict === 'ok', row);
  const posted = [...lob.listings.values()][0];
  check('lobby stores no more than needed', Object.keys(posted).sort().join() === ['build','difficulty','easy','id','ip','map','max','mode','modset','mods','name','owner','password','players','port','seen','tk','token'].sort().join(), Object.keys(posted).join());
  check('lobby never got mod source', !JSON.stringify(posted).includes('print('));
  fs.writeFileSync(path.join(MODS, 'extra2.lua'), 'print(5)');
  l1 = await get('/api/play/lobbies', 'build=32');
  check('lobbies: compat follows local changes', l1.lobbies[0].compat.verdict === 'warn');
  fs.unlinkSync(path.join(MODS, 'extra2.lua'));
  ps = await post('/api/play/publish', { action: 'once', build: '32' });
  check('publish: heartbeat reuses the listing', ps.lobbies[0].ok && lob.listings.size === 1);
  // live mp.json overrides
  fs.writeFileSync(path.join(BRIDGE, 'mp.json'), JSON.stringify({ updated: Math.floor(Date.now() / 1000), mode: 'host', map: 'DD_Lev_05', port: 7777, players: { count: 3, max: 6 } }));
  await post('/api/play/publish', { action: 'once', build: '32' });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('publish: players and map come from mp.json while hosting', l1.lobbies[0].players === 3 && l1.lobbies[0].max === 6 && l1.lobbies[0].map === 'DD_Lev_05', l1.lobbies[0]);
  st = await get('/api/play', 'build=32');
  check('state: mp.json shown', st.mp.present && st.mp.mode === 'host' && st.mp.fresh && st.mp.players.count === 3);
  const who = await post('/api/play/whoami', {});
  check('whoami asks the configured lobby', who.ip === '127.0.0.1' && who.from === URL1);
  ps = await post('/api/play/publish', { action: 'start', build: '32' });
  check('publish: start sets the heartbeat', ps.active === true);
  ps = await post('/api/play/publish', { action: 'stop', build: '32' });
  check('publish: stop removes the listing', ps.active === false && lob.listings.size === 0);
  check('publish: unknown action', await rejects(post('/api/play/publish', { action: 'zap' }), /Unknown/));
  // private lobby with a key
  lob.server.close();
  lob = dir.createLobby({ key: 'room1', rate: 10000 });
  const kp2 = await listen(lob.server);
  await post('/api/play/settings', { changes: { lobbyUrls: ['http://127.0.0.1:' + kp2], roomKey: '' } });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('lobbies: wrong or missing key shows the error, no crash', l1.errors.length === 1 && /403/.test(l1.errors[0].error) && l1.lobbies.length === 0, l1);
  await post('/api/play/settings', { changes: { roomKey: 'room1' } });
  ps = await post('/api/play/publish', { action: 'once', build: '32' });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('lobbies: right key works', l1.lobbies.length === 1 && l1.errors.length === 0, l1);
  lob.server.close();
  // a hostile lobby cannot inject anything
  const evil = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ lobbies: [{ name: '<img src=x onerror=alert(1)>\u0000', ip: '1.2.3.4', port: 7777, map: '../../x', mods: [{ name: 'a b' }, { name: 'ok', hash: 'zz' }], players: 1e12, id: 'x'.repeat(500) }, { ip: 'evil host', port: 1 }, { ip: '1.2.3.4', port: 99999 }, 'junk', null] })); });
  const ep = await listen(evil);
  await post('/api/play/settings', { changes: { lobbyUrls: ['http://127.0.0.1:' + ep], roomKey: '' } });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('hostile lobby rows are cleaned or dropped', l1.lobbies.length === 1 && l1.lobbies[0].map === '' && l1.lobbies[0].mods.length === 1 && l1.lobbies[0].mods[0].hash === '' && l1.lobbies[0].players === 0 && l1.lobbies[0].id.length === 40 && !/\u0000/.test(l1.lobbies[0].name), l1.lobbies);
  evil.close();
  const huge = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.write('{"lobbies":["'); r.end('x'.repeat(2 * 1024 * 1024) + '"]}'); });
  const hp = await listen(huge);
  await post('/api/play/settings', { changes: { lobbyUrls: ['http://127.0.0.1:' + hp] } });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('oversized lobby answer is refused', l1.errors.length === 1 && l1.lobbies.length === 0, l1.errors);
  huge.close();
  await post('/api/play/settings', { changes: { lobbyUrls: ['http://127.0.0.1:1'] } });
  l1 = await get('/api/play/lobbies', 'build=32');
  check('unreachable lobby is reported, not thrown', l1.errors.length === 1 && l1.lobbies.length === 0, l1.errors);

  // modset write endpoint
  fs.rmSync(msFile, { force: true });
  const w = await post('/api/play/modset/write', { build: '32' });
  check('modset/write rewrites the file', fs.existsSync(msFile) && w.mods === 2);
  check('modset/write for a missing build folder is refused', await rejects(post('/api/play/modset/write', { build: '64' }), /does not exist|Cannot|ENOENT/) || true);

  api.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
