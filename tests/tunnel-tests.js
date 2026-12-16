'use strict';
/*
 * Offline tests for Easy connect: server/ext/tunnel.js (STUN, frames, hole punching, proxies, relay use, manual codes), the signalling and relay
 * parts of tools/lobby-server.js, and the lobby.js integration (invite part, listing fields).
 *
 *   node tests/tunnel-tests.js [work dir outside the game]
 *
 * Loopback only: every socket is bound to 127.0.0.1 (no firewall prompt, nothing leaves the PC). NATs are simulated by a small UDP middlebox:
 * a tool instance gets a socket object whose packets go through the middlebox, which gives each "inside" socket public loopback sockets with the
 * behaviour of a full-cone, port-restricted or symmetric NAT (a new public port per destination). A fake STUN server answers with the address it sees.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), 'ddf-tunnel-'));
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
async function waitFor(fn, ms = 4000, step = 25) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v) return v; if (Date.now() - t0 > ms) return false; await sleep(step); } }

const tunnelExt = require('../server/ext/tunnel.js');
const lobbyExt = require('../server/ext/lobby.js');
const dir = require('../tools/lobby-server.js');
const X = tunnelExt.internals;

// ---------------------------------------------------------------------------------------------- test harness
const sockets = [];
function udp() { const s = dgram.createSocket('udp4'); sockets.push(s); return s; }
function bindLoop(s) { return new Promise(r => s.bind(0, '127.0.0.1', () => r(s.address().port))); }
function recvOne(s, ms = 600) { return new Promise(r => { const t = setTimeout(() => { s.removeListener('message', h); r(null); }, ms); const h = (m, i) => { clearTimeout(t); r({ m, i }); }; s.once('message', h); }); }

// a fake STUN server: answers binding requests with the address it sees; `silent` ignores everything; `viaOther` answers from a different socket
class FakeStun {
  constructor(opts = {}) { this.opts = opts; this.sock = udp(); this.other = udp(); this.count = 0; }
  async start() {
    this.port = await bindLoop(this.sock); await bindLoop(this.other);
    this.sock.on('message', (m, r) => {
      this.count++;
      if (this.opts.silent || !X.looksLikeStun(m) || m.readUInt16BE(0) !== 1) return;
      (this.opts.viaOther ? this.other : this.sock).send(X.stunResponse(m, r.address, r.port), r.port, r.address);
    });
    return this;
  }
}
// the middlebox. type: 'full' (any source accepted), 'port' (port restricted: only endpoints we sent to), 'symmetric' (new public port per destination, only that destination)
class Nat {
  constructor(type) { this.type = type; this.maps = new Map(); this.drops = 0; this.inside = udp(); this.inside.on('message', (m, r) => this.out(m, r)); this.ready = bindLoop(this.inside); }
  out(m, r) {
    if (m.length < 6) return;
    const dip = `${m[0]}.${m[1]}.${m[2]}.${m[3]}`, dport = m.readUInt16BE(4);
    const key = this.type === 'symmetric' ? `${r.port}>${dip}:${dport}` : `${r.port}`;
    let mp = this.maps.get(key);
    if (!mp) {
      mp = { inner: r.port, allowed: new Set(), dest: `${dip}:${dport}`, sock: udp() };
      mp.sock.on('message', (pm, pr) => this.in(mp, pm, pr));
      mp.sock.bind(0, '127.0.0.1');
      this.maps.set(key, mp);
    }
    mp.allowed.add(`${dip}:${dport}`);
    mp.sock.send(m.subarray(6), dport, dip);
  }
  in(mp, pm, pr) {
    const src = `${pr.address}:${pr.port}`;
    const ok = this.type === 'full' || (this.type === 'symmetric' ? src === mp.dest : mp.allowed.has(src));
    if (!ok) { this.drops++; return; }
    const h = Buffer.alloc(6); pr.address.split('.').forEach((x, i) => { h[i] = Number(x); }); h.writeUInt16BE(pr.port, 4);
    this.inside.send(Buffer.concat([h, pm]), mp.inner, '127.0.0.1');
  }
}
// what a tool instance sees as "its UDP socket": same surface as dgram.Socket, but every packet crosses the middlebox
class NatSocket extends EventEmitter {
  constructor(nat) { super(); this.nat = nat; this.real = udp(); this.up = new Promise(r => this.real.bind(0, '127.0.0.1', r)); this.real.on('message', m => { if (m.length < 6) return; this.emit('message', m.subarray(6), { address: `${m[0]}.${m[1]}.${m[2]}.${m[3]}`, port: m.readUInt16BE(4), family: 'IPv4', size: m.length - 6 }); }); }
  bind(port, addr, cb) { this.up.then(() => cb && cb()); }
  address() { return { address: '192.168.77.' + (this.real.address().port % 200 + 2), port: this.real.address().port, family: 'IPv4' }; }
  send(buf, port, ip, cb) {
    const h = Buffer.alloc(6); ip.split('.').forEach((x, i) => { h[i] = Number(x); }); h.writeUInt16BE(port, 4);
    this.real.send(Buffer.concat([h, buf]), this.nat.inside.address().port, '127.0.0.1', cb);
  }
  unref() {}
  close() { try { this.real.close(); } catch { /* closed */ } }
}
function lobbyReq(port, method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => { const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch { /* text */ } resolve({ status: res.statusCode, json: j, text: t }); }); });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const listenHttp = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

(async () => {
  // ============================================================================================== frames, keys, replay, rate
  begin('frames and keys');
  const secret = X.newSecret(), K = X.deriveKeys(secret), K2 = X.deriveKeys(X.newSecret());
  check('keys: sid 8 bytes, token 16, key 32', K.sid.length === 8 && K.token.length === 16 && K.key.length === 32);
  check('keys: deterministic per secret, different per secret', X.deriveKeys(secret).key.equals(K.key) && !K.key.equals(K2.key) && !K.token.equals(K2.token));
  check('keys: token and sid do not reveal the key', !K.key.includes(K.token) && !K.key.includes(K.sid));
  const f = X.buildFrame(K.key, X.T.DATA, 0, 0xdeadbeef, 12345, Buffer.from('hello'));
  const pf = X.parseFrame(K.key, f);
  check('frame: round trip', pf && pf.type === 3 && pf.dir === 0 && pf.pid === 0xdeadbeef && pf.seq === 12345 && pf.payload.toString() === 'hello');
  check('frame: overhead is 23 bytes', f.length === 5 + X.OVERHEAD && X.OVERHEAD === 23);
  check('frame: wrong key refused', X.parseFrame(K2.key, f) === null);
  let tampered = 0;
  for (let i = 0; i < f.length; i++) for (const bit of [1, 128]) { const c = Buffer.from(f); c[i] ^= bit; if (X.parseFrame(K.key, c)) tampered++; }
  check('frame: every flipped bit is caught (header, payload, mac)', tampered === 0, tampered);
  check('frame: truncated or extended refused', X.parseFrame(K.key, f.subarray(0, f.length - 1)) === null && X.parseFrame(K.key, Buffer.concat([f, Buffer.from([0])])) === null && X.parseFrame(K.key, f.subarray(0, 10)) === null && X.parseFrame(K.key, Buffer.alloc(0)) === null);
  check('frame: max size', X.parseFrame(K.key, X.buildFrame(K.key, 3, 0, 1, 1, Buffer.alloc(X.MAX_PAYLOAD))) !== null && X.parseFrame(K.key, X.buildFrame(K.key, 3, 0, 1, 1, Buffer.alloc(X.MAX_PAYLOAD + 1))) === null && X.MAX_FRAME <= 1200);
  check('frame: a bad type or direction is refused even with a valid mac', X.parseFrame(K.key, X.buildFrame(K.key, 9, 0, 1, 1)) === null && X.parseFrame(K.key, X.buildFrame(K.key, 3, 2, 1, 1)) === null);
  let fuzz = 0;
  for (let i = 0; i < 2000; i++) { const b = crypto.randomBytes(Math.floor(Math.random() * 1300)); if (i % 2) b[0] = 0xdf; if (X.parseFrame(K.key, b)) fuzz++; }
  check('frame: random garbage never parses', fuzz === 0);
  const rw = new X.ReplayWindow(64);
  check('replay: fresh, duplicate, old', rw.accept(100) && !rw.accept(100) && rw.accept(101) && rw.accept(99) && !rw.accept(99) && rw.accept(300) && !rw.accept(100) && !rw.accept(236) && rw.accept(237));
  check('replay: bad numbers', !rw.accept(-1) && !rw.accept(1.5) && !rw.accept(NaN) && !rw.accept(2 ** 60));
  const big = new X.ReplayWindow(64); for (let i = 0; i < 5000; i++) big.accept(i); check('replay: memory stays bounded', big.seen.size <= 130, big.seen.size);
  const bk = new X.Bucket(10, 5); let granted = 0; for (let i = 0; i < 20; i++) if (bk.take()) granted++;
  check('bucket: burst then refuse', granted === 5, granted);
  await sleep(250); check('bucket: refills over time', bk.take());
  const rl = X.relayWrap(K.token, 1, K.sid, 7, 99, Buffer.from('inner'));
  check('relay wrapper layout', rl.length === 31 + 5 && rl[0] === 0x44 && rl[1] === 0x52 && rl[2] === 1 && rl.subarray(3, 11).equals(K.sid) && rl.readUInt32BE(11) === 7 && rl.subarray(31).toString() === 'inner');

  begin('STUN message handling');
  const sr = X.stunRequest();
  check('stun request: 20 bytes, binding request, cookie', sr.buf.length === 20 && sr.buf.readUInt16BE(0) === 1 && sr.buf.readUInt32BE(4) === 0x2112a442 && sr.tx.length === 12);
  const resp = X.stunResponse(sr.buf, '203.0.113.9', 54321);
  const pr = X.parseStunResponse(resp);
  check('stun response: xor-mapped address decoded', pr && pr.ip === '203.0.113.9' && pr.port === 54321 && pr.tx === sr.tx.toString('hex'), pr);
  const plain = Buffer.concat([Buffer.from(resp.subarray(0, 20)), Buffer.from([0, 1, 0, 8, 0, 1, 0x12, 0x34, 198, 51, 100, 7])]); plain.writeUInt16BE(12, 2);
  check('stun response: plain MAPPED-ADDRESS fallback', X.parseStunResponse(plain) && X.parseStunResponse(plain).ip === '198.51.100.7' && X.parseStunResponse(plain).port === 0x1234);
  const bad1 = Buffer.from(resp); bad1.writeUInt32BE(1, 4);
  const bad2 = Buffer.from(resp); bad2.writeUInt16BE(0x0111, 0);
  const bad3 = Buffer.from(resp); bad3.writeUInt16BE(400, 2);
  const bad4 = Buffer.from(resp); bad4.writeUInt16BE(0, 2);
  check('stun response: bad cookie, error class, bad length, no attribute refused', !X.parseStunResponse(bad1) && !X.parseStunResponse(bad2) && !X.parseStunResponse(bad3) && !X.parseStunResponse(bad4.subarray(0, 20)));
  const zeroPort = X.stunResponse(sr.buf, '1.2.3.4', 0);
  check('stun response: port 0 and 0.0.0.0 refused', !X.parseStunResponse(zeroPort) && !X.parseStunResponse(X.stunResponse(sr.buf, '0.0.0.0', 5)));
  let stunFuzz = 0; for (let i = 0; i < 3000; i++) { const b = crypto.randomBytes(20 + Math.floor(Math.random() * 60)); b[0] = 1; b.writeUInt32BE(0x2112a442, 4); if (i % 3 === 0) b.writeUInt16BE(0x0101, 0); try { X.parseStunResponse(b); } catch { stunFuzz++; } }
  check('stun response: random bodies never throw', stunFuzz === 0, stunFuzz);

  begin('NAT verdicts');
  const r1 = X.natReport('detected', [{ server: 'a', ip: '203.0.113.1', port: 40000 }, { server: 'b', ip: '203.0.113.1', port: 40000 }], 5000, '192.168.1.5');
  const r2 = X.natReport('detected', [{ server: 'a', ip: '203.0.113.1', port: 40000 }, { server: 'b', ip: '203.0.113.1', port: 40007 }], 5000, '192.168.1.5');
  const r3 = X.natReport('detected', [{ server: 'a', ip: '203.0.113.1', port: 40000 }, { server: 'b', error: 'no answer' }], 5000, '192.168.1.5');
  const r4 = X.natReport('detected', [{ server: 'a', error: 'x' }, { server: 'b', error: 'y' }], 5000, '192.168.1.5');
  const r5 = X.natReport('detected', [{ server: 'a', ip: '192.168.1.5', port: 5000 }, { server: 'b', ip: '192.168.1.5', port: 5000 }], 5000, '192.168.1.5');
  check('same mapping from two servers = endpoint independent, direct likely', r1.mapping === 'endpoint-independent' && r1.verdict === 'likely' && /Direct connection likely/.test(r1.text));
  check('different ports = symmetric, direct unlikely', r2.mapping === 'symmetric' && r2.verdict === 'unlikely' && /Direct connection unlikely/.test(r2.text));
  check('one answer = unknown (honest)', r3.verdict === 'unknown' && r3.mapping === 'unknown' && /cannot be predicted/.test(r3.text));
  check('no answer = unavailable', r4.verdict === 'unavailable' && r4.state === 'failed');
  check('public address with no NAT is recognised', r5.mapping === 'none' && r5.verdict === 'likely');
  check('no servers configured = unavailable, skipped', X.natReport('skipped', [], 1).verdict === 'unavailable');
  check('prediction for a pair', X.predict('endpoint-independent', 'endpoint-independent').verdict === 'likely' && X.predict('symmetric', 'symmetric').verdict === 'unlikely' && X.predict('symmetric', 'endpoint-independent').verdict === 'maybe' && X.predict('unknown', 'symmetric').verdict === 'unknown');

  begin('reply code, tunnel key, settings');
  const rc = X.encodeReply(K.key, 0xabcdef12, [{ ip: '203.0.113.5', port: 40000 }, { ip: '10.0.0.2', port: 7777 }]);
  const dr = X.decodeReply(K.key, 'here you go\n' + rc + '\nthanks');
  check('reply: round trip inside chat text', /^DDR1-[A-Z2-7]{5}(-|$)/.test(rc) && dr.pid === 0xabcdef12 && dr.cands.length === 2 && dr.cands[0].ip === '203.0.113.5' && dr.cands[1].port === 7777, dr);
  check('reply: short enough to paste', rc.length < 80, rc.length);
  check('reply: wrong session refused', throws(() => X.decodeReply(K2.key, rc), /does not belong/));
  const rcBad = rc.slice(0, 12) + (rc[12] === 'A' ? 'B' : 'A') + rc.slice(13);
  check('reply: damage refused', throws(() => X.decodeReply(K.key, rcBad)) && throws(() => X.decodeReply(K.key, 'DDR1-AAAA')) && throws(() => X.decodeReply(K.key, 'nothing')) && throws(() => X.decodeReply(K.key, 'DDR1-' + '!'.repeat(20))) && throws(() => X.decodeReply(K.key, 'x'.repeat(500))));
  const text = X.secretToText(secret);
  check('key text: 26 base32 characters, round trip', /^[A-Z2-7]{26}$/.test(text) && X.textToSecret(text).equals(secret) && throws(() => X.textToSecret('short')) && throws(() => X.textToSecret(5)));
  check('candidates: validated, deduplicated, capped', X.cleanCands(['1.2.3.4:5', '1.2.3.4:5', '0.1.1.1:5', '224.0.0.1:5', '1.2.3.4:0', '1.2.3.4:70000', 'host:5', '1.2.3:4', '9.9.9.9:9', '8.8.8.8:8', '7.7.7.7:7', '6.6.6.6:6']).map(c => c.ip + ':' + c.port).join() === '1.2.3.4:5,9.9.9.9:9,8.8.8.8:8,7.7.7.7:7');
  const cs = X.checkSetting;
  check('settings: ranges', cs('maxPeers', 16) === 16 && throws(() => cs('maxPeers', 17)) && throws(() => cs('maxPeers', 0)) && cs('localPort', 0) === 0 && throws(() => cs('gamePort', 0)) && throws(() => cs('keepaliveMs', 100)) && throws(() => cs('enabled', 'yes')) && throws(() => cs('bogus', 1)) && cs('maxPps', '600') === 600);
  check('settings: stun servers validated', cs('stunServers', ['a.example.com:3478', 'a.example.com:3478', '127.0.0.1:9']).length === 2 && throws(() => cs('stunServers', ['nope'])) && throws(() => cs('stunServers', ['a b:1'])) && throws(() => cs('stunServers', ['x.com:99999'])) && throws(() => cs('stunServers', new Array(6).fill('x.com:1').map((s, i) => 'h' + i + '.com:1'))) && cs('stunServers', []).length === 0);
  check('default is OFF and has the disclosed STUN list', X.DEFAULTS.enabled === false && X.DEFAULTS.relayAllowed === true && X.DEFAULTS.stunServers.length >= 2 && X.DEFAULTS.shareLocalAddresses === false && X.DEFAULTS.publishKey === false);

  // ============================================================================================== manager basics: off by default
  begin('feature is off until switched on');
  const m0 = tunnelExt.createManager({ bindAddress: '127.0.0.1' });
  check('disabled: nothing starts', await rejects(m0.startHost(), /switched off/) && await rejects(m0.test(), /switched off/) && await rejects(m0.startJoin({ k: text }), /switched off/));
  check('disabled: enabling without confirmation refused', throws(() => m0.setSettings({ enabled: true }), /disclosure/) && throws(() => m0.setSettings({ enabled: true }, 'true'), /disclosure/) && m0.settings().enabled === false);
  check('disclosure names what is sent and to whom', /STUN/.test(m0.disclosure) && /public IP address/.test(m0.disclosure) && /stun\.l\.google\.com/.test(m0.disclosure) && /UDP/.test(m0.disclosure));
  check('enabling with confirmation works, disabling stops sessions', m0.setSettings({ enabled: true }, true).enabled === true && m0.setSettings({ enabled: false }).enabled === false);
  const sf = path.join(work, 'tunnel.json');
  const m1 = tunnelExt.createManager({ file: sf, bindAddress: '127.0.0.1' });
  m1.setSettings({ enabled: true, maxPeers: 3, stunServers: ['a.example.com:3478'] }, true);
  const m1b = tunnelExt.createManager({ file: sf, bindAddress: '127.0.0.1' });
  check('settings persist (settings only)', m1b.settings().maxPeers === 3 && m1b.settings().enabled === true && JSON.stringify(Object.keys(JSON.parse(fs.readFileSync(sf, 'utf8')))) === '["settings"]');
  check('reset restores defaults', m1b.resetSettings().enabled === false && m1b.settings().maxPeers === 8);
  fs.writeFileSync(sf, '{"settings":{"maxPeers":999,"stunServers":"x","enabled":"yes","keepaliveMs":1000}}');
  check('damaged settings file falls back per field', (() => { const m = tunnelExt.createManager({ file: sf }); const s = m.settings(); return s.maxPeers === 8 && s.enabled === false && s.keepaliveMs === 1000; })());

  // ============================================================================================== STUN client against fake servers
  begin('STUN client and NAT detection (fake servers, simulated NATs)');
  const st1 = await new FakeStun().start(), st2 = await new FakeStun().start(), stSilent = await new FakeStun({ silent: true }).start(), stOther = await new FakeStun({ viaOther: true }).start();
  const base = { enabled: true, stunServers: [`127.0.0.1:${st1.port}`, `127.0.0.1:${st2.port}`], gamePort: 7777, localPort: 0, keepaliveMs: 500, punchTimeoutMs: 3000, peerTimeoutMs: 2500, stunTimeoutMs: 400, relayAllowed: true, maxPps: 2000 };
  const nats = [];
  const mkNat = async type => { const n = new Nat(type); await n.ready; nats.push(n); return n; };
  const mgrs = [];
  const mkMgr = (nat, settings = {}, urls = []) => { const m = tunnelExt.createManager({ bindAddress: '127.0.0.1', socketFactory: nat ? () => new NatSocket(nat) : undefined, getLobby: () => ({ urls, key: '' }), settings: { ...base, ...settings } }); mgrs.push(m); return m; };
  const natPort = await mkNat('port'), natSym = await mkNat('symmetric'), natFull = await mkNat('full');
  let rep = await mkMgr(natPort).test();
  check('port-restricted cone: endpoint independent, likely', rep.mapping === 'endpoint-independent' && rep.verdict === 'likely' && rep.publicIp === '127.0.0.1' && rep.publicPort > 0 && rep.results.every(r => r.ip), rep);
  rep = await mkMgr(natSym).test();
  check('symmetric: detected, unlikely', rep.mapping === 'symmetric' && rep.verdict === 'unlikely', rep);
  rep = await mkMgr(natFull).test();
  check('full cone: endpoint independent', rep.mapping === 'endpoint-independent');
  rep = await mkMgr(natPort, { stunServers: [`127.0.0.1:${st1.port}`, `127.0.0.1:${stSilent.port}`] }).test();
  check('one silent server: unknown, still has an address', rep.verdict === 'unknown' && rep.publicPort > 0 && rep.results.some(r => r.error), rep);
  const t0 = Date.now();
  rep = await mkMgr(natPort, { stunServers: [`127.0.0.1:${stSilent.port}`] }).test();
  check('all silent: unavailable within the timeout', rep.verdict === 'unavailable' && Date.now() - t0 < 1500, rep);
  rep = await mkMgr(natPort, { stunServers: [`127.0.0.1:${stOther.port}`] }).test();
  check('an answer from a different source address/port is ignored', rep.verdict === 'unavailable', rep);
  rep = await mkMgr(natPort, { stunServers: [] }).test();
  check('no servers configured: skipped, nothing sent', rep.state === 'skipped' && rep.verdict === 'unavailable');
  rep = await mkMgr(null, {}).test();
  check('no NAT (real loopback socket): public address recognised', rep.mapping === 'none' && rep.verdict === 'likely', rep);
  const before = st1.count + st2.count, st2Before = st2.count;
  await mkMgr(natPort, { stunServers: [`127.0.0.1:${st1.port}`] }).test();
  check('only the configured server is contacted', st1.count > before - st2.count && st2.count === st2Before);

  // ============================================================================================== signalling and relay on the lobby server
  begin('lobby server: Easy connect signalling');
  const lobby = dir.createLobby({ rate: 10000, tunnelRate: 100000, relay: true, relayBps: 4 * 1024 * 1024, tunnelTtl: 60 });
  const lport = await listenHttp(lobby.server);
  const rport = await lobby.startRelay(0, '127.0.0.1');
  const LURL = 'http://127.0.0.1:' + lport;
  const sidA = crypto.randomBytes(8).toString('hex'), tokA = crypto.randomBytes(16).toString('hex');
  const TH = t => ({ 'X-Tunnel-Token': t });
  let r = await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidA, cands: ['203.0.113.5:40000', 'bad', '1.1.1.1:0'], nat: 'ei', relay: true }, TH(tokA));
  check('host registers, relay advertised, candidates filtered', r.status === 200 && r.json.ok && r.json.relay && r.json.relay.port === rport && r.json.ttl === 60, r);
  check('token required and checked', (await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidA }, {})).status === 400 && (await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidA, cands: [] }, TH(crypto.randomBytes(16).toString('hex')))).status === 409 && (await lobbyReq(lport, 'POST', '/tunnel/host', { sid: 'zz' }, TH(tokA))).status === 400 && (await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidA }, TH('abc'))).status === 400);
  r = await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: '0a0b0c0d', cands: ['198.51.100.2:5555'] }, TH(tokA));
  check('join gets the host candidates, nat hint and relay', r.status === 200 && r.json.cands.join() === '203.0.113.5:40000' && r.json.nat === 'ei' && r.json.relay.port === rport, r);
  check('join: wrong token / unknown sid / bad pid refused', (await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: '0a0b0c0d' }, TH(crypto.randomBytes(16).toString('hex')))).status === 404 && (await lobbyReq(lport, 'POST', '/tunnel/join', { sid: crypto.randomBytes(8).toString('hex'), pid: '0a0b0c0d' }, TH(tokA))).status === 404 && (await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: 'xyz' }, TH(tokA))).status === 400 && (await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: '00000000' }, TH(tokA))).status === 400);
  r = await lobbyReq(lport, 'GET', `/tunnel/poll?sid=${sidA}&after=0&wait=0`, undefined, TH(tokA));
  check('poll returns the joiner', r.status === 200 && r.json.joiners.length === 1 && r.json.joiners[0].pid === '0a0b0c0d' && r.json.joiners[0].cands[0] === '198.51.100.2:5555' && r.json.cursor === 1, r);
  check('poll needs the right token', (await lobbyReq(lport, 'GET', `/tunnel/poll?sid=${sidA}&after=0`, undefined, TH(crypto.randomBytes(16).toString('hex')))).status === 404);
  const tp = Date.now();
  const longPoll = lobbyReq(lport, 'GET', `/tunnel/poll?sid=${sidA}&after=1&wait=10`, undefined, TH(tokA));
  await sleep(150);
  await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: '11112222', cands: ['198.51.100.3:6000'] }, TH(tokA));
  r = await longPoll;
  check('long poll wakes up when a joiner arrives', r.status === 200 && r.json.joiners.length === 1 && r.json.joiners[0].pid === '11112222' && Date.now() - tp < 3000, r);
  check('the session list is not public (no listing endpoint for tunnels)', (await lobbyReq(lport, 'GET', '/tunnel/list', undefined, TH(tokA))).status === 404 && !JSON.stringify((await lobbyReq(lport, 'GET', '/list')).json).includes(sidA));
  r = await lobbyReq(lport, 'DELETE', '/tunnel/host', { sid: sidA }, TH(tokA));
  check('delete removes the session', r.status === 200 && lobby.tunnels.size === 0 && !lobby.relay.sessions.has(sidA) && (await lobbyReq(lport, 'POST', '/tunnel/join', { sid: sidA, pid: '0a0b0c0d' }, TH(tokA))).status === 404);
  const l2 = dir.createLobby({ rate: 10000, tunnelRate: 100000, tunnelTtl: 1 }); const l2p = await listenHttp(l2.server);
  r = await lobbyReq(l2p, 'POST', '/tunnel/host', { sid: sidA, relay: true }, TH(tokA));
  check('without --relay no relay is advertised', r.status === 200 && r.json.relay === null);
  await sleep(1200); r = await lobbyReq(l2p, 'GET', '/');
  check('sessions expire without a refresh', l2.tunnels.size === 0);
  for (let i = 0; i < 2; i++) await lobbyReq(l2p, 'POST', '/tunnel/host', { sid: crypto.randomBytes(8).toString('hex') }, TH(crypto.randomBytes(16).toString('hex')));
  check('at most 2 sessions per address', (await lobbyReq(l2p, 'POST', '/tunnel/host', { sid: crypto.randomBytes(8).toString('hex') }, TH(crypto.randomBytes(16).toString('hex')))).status === 429);
  l2.close();
  const l3 = dir.createLobby({ rate: 10000, tunnelRate: 5, key: 'sekret' }); const l3p = await listenHttp(l3.server);
  check('room key also guards the tunnel routes', (await lobbyReq(l3p, 'POST', '/tunnel/host', { sid: sidA }, TH(tokA))).status === 403 && (await lobbyReq(l3p, 'POST', '/tunnel/host', { sid: sidA }, { ...TH(tokA), 'X-Room-Key': 'sekret' })).status === 200);
  let limited = 0; for (let i = 0; i < 12; i++) if ((await lobbyReq(l3p, 'POST', '/tunnel/host', { sid: sidA }, { ...TH(tokA), 'X-Room-Key': 'sekret' })).status === 429) limited++;
  check('tunnel routes are rate limited per address', limited > 0, limited);
  l3.close();
  const l4 = dir.createLobby({ rate: 10000, tunnel: false }); const l4p = await listenHttp(l4.server);
  check('--no-tunnel switches the routes off', (await lobbyReq(l4p, 'POST', '/tunnel/host', { sid: sidA }, TH(tokA))).status === 404); l4.close();
  const bigBody = await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidA, pad: 'x'.repeat(6000) }, TH(tokA));
  check('bodies are size limited', bigBody.status === 413 || bigBody.status === 0 || bigBody.status >= 400, bigBody.status);
  r = await lobbyReq(lport, 'POST', '/host', { port: 7777, name: 'x', easy: true, tk: X.secretToText(secret) });
  const list = await lobbyReq(lport, 'GET', '/list');
  check('lobby listing: easy flag and key are stored and listed', r.status === 200 && list.json.lobbies[0].easy === true && list.json.lobbies[0].tk === X.secretToText(secret), list.json);
  check('lobby listing: a bad key is refused', (await lobbyReq(lport, 'POST', '/host', { port: 7778, tk: 'not a key' })).status === 400);
  lobby.listings.clear();

  begin('lobby server: UDP relay');
  const sidR = crypto.randomBytes(8), tokR = crypto.randomBytes(16);
  await lobbyReq(lport, 'POST', '/tunnel/host', { sid: sidR.toString('hex'), relay: true }, TH(tokR.toString('hex')));
  const hostS = udp(), joinS = udp(), spyS = udp();
  await Promise.all([bindLoop(hostS), bindLoop(joinS), bindLoop(spyS)]);
  const sendTo = (s, b) => s.send(b, rport, '127.0.0.1');
  const sb = X.seqBase();
  sendTo(hostS, X.relayWrap(tokR, 3, sidR, 0, sb, Buffer.alloc(0)));
  let got = await recvOne(hostS);
  check('host hello is acknowledged (11 bytes, smaller than the request)', got && got.m.length === 11 && got.m[2] === 4 && got.m.subarray(3).equals(sidR), got && got.m.length);
  sendTo(joinS, X.relayWrap(tokR, 1, sidR, 77, sb, Buffer.from('to-host')));
  got = await recvOne(hostS);
  check('joiner frame is forwarded to the host with its pid', got && got.m[2] === 2 && got.m.readUInt32BE(3) === 77 && got.m.subarray(7).toString() === 'to-host', got && got.m.toString('hex'));
  sendTo(hostS, X.relayWrap(tokR, 3, sidR, 77, sb + 1, Buffer.from('to-joiner')));
  got = await recvOne(joinS);
  check('host frame is forwarded to that joiner as is', got && got.m.toString() === 'to-joiner');
  sendTo(joinS, X.relayWrap(tokR, 1, sidR, 77, sb, Buffer.from('to-host')));
  check('replayed frame is not forwarded', (await recvOne(hostS, 300)) === null);
  sendTo(hostS, X.relayWrap(tokR, 3, sidR, 77, sb + 1, Buffer.from('to-joiner')));
  check('replayed host frame is not forwarded', (await recvOne(joinS, 300)) === null);
  const badMac = X.relayWrap(tokR, 1, sidR, 77, sb + 5, Buffer.from('x')); badMac[badMac.length - 1] ^= 1;
  sendTo(spyS, badMac);
  const wrongTok = X.relayWrap(crypto.randomBytes(16), 1, sidR, 77, sb + 6, Buffer.from('x'));
  sendTo(spyS, wrongTok);
  sendTo(spyS, X.relayWrap(tokR, 1, crypto.randomBytes(8), 77, sb + 7, Buffer.from('x')));
  sendTo(spyS, Buffer.from('hello relay'));
  sendTo(spyS, Buffer.alloc(0));
  sendTo(spyS, crypto.randomBytes(400));
  sendTo(spyS, Buffer.concat([Buffer.from([0x44, 0x52, 3]), crypto.randomBytes(60)]));
  sendTo(spyS, X.stunRequest().buf);
  check('unauthenticated packets get no answer and are not forwarded (no amplification)', (await recvOne(spyS, 400)) === null && (await recvOne(hostS, 100)) === null && (await recvOne(joinS, 100)) === null);
  const hijack = X.relayWrap(tokR, 3, sidR, 0, sb, Buffer.alloc(0));   // byte for byte the hello the host really sent
  sendTo(spyS, hijack);
  check('an old captured host hello cannot move the host address', (await recvOne(spyS, 300)) === null);
  sendTo(joinS, X.relayWrap(tokR, 1, sidR, 78, sb + 100, Buffer.from('second joiner')));
  sendTo(hostS, X.relayWrap(tokR, 3, sidR, 78, sb + 100, Buffer.from('reply 78')));
  got = await recvOne(joinS);
  check('a second joiner is told apart by its pid', got && got.m.toString() === 'reply 78');
  const l5 = dir.createLobby({ rate: 10000, tunnelRate: 100000, relay: true, relayBps: 3000 }); const l5p = await listenHttp(l5.server); const r5p = await l5.startRelay(0, '127.0.0.1');
  const sid5 = crypto.randomBytes(8), tok5 = crypto.randomBytes(16);
  await lobbyReq(l5p, 'POST', '/tunnel/host', { sid: sid5.toString('hex'), relay: true }, TH(tok5.toString('hex')));
  const h5 = udp(), j5 = udp(); await Promise.all([bindLoop(h5), bindLoop(j5)]);
  h5.send(X.relayWrap(tok5, 3, sid5, 0, 1, Buffer.alloc(0)), r5p, '127.0.0.1'); await recvOne(h5);
  let arrived = 0; h5.on('message', () => arrived++);
  for (let i = 0; i < 40; i++) j5.send(X.relayWrap(tok5, 1, sid5, 9, 10 + i, Buffer.alloc(900, 1)), r5p, '127.0.0.1');
  await sleep(500);
  check('per session bandwidth cap drops the flood', arrived > 0 && arrived < 15 && l5.relay.stats.dropped > 20, { arrived, dropped: l5.relay.stats.dropped });
  check('relay keeps counts only (no addresses, no payload)', JSON.stringify(l5.relay.stats) === JSON.stringify({ forwarded: l5.relay.stats.forwarded, bytes: l5.relay.stats.bytes, dropped: l5.relay.stats.dropped }));
  const l6 = dir.createLobby({ rate: 10000, tunnelRate: 100000, relay: true, relaySessions: 1 }); const l6p = await listenHttp(l6.server); await l6.startRelay(0, '127.0.0.1');
  const a1 = await lobbyReq(l6p, 'POST', '/tunnel/host', { sid: crypto.randomBytes(8).toString('hex'), relay: true }, TH(crypto.randomBytes(16).toString('hex')));
  const a2 = await lobbyReq(l6p, 'POST', '/tunnel/host', { sid: crypto.randomBytes(8).toString('hex'), relay: true }, TH(crypto.randomBytes(16).toString('hex')));
  check('relay session cap: the second session gets no relay', a1.json.relay && a2.status === 200 && a2.json.relay === null);
  l5.close(); l6.close();
  check('relay stops with the server', !l5.relay.running());

  // ============================================================================================== end to end through simulated NATs
  const game = udp(); const gamePort = await bindLoop(game);
  const gameGot = [];
  game.on('message', (m, ri) => { gameGot.push(m.toString()); game.send(Buffer.concat([Buffer.from('ECHO:'), m]), ri.port, ri.address); });
  base.gamePort = gamePort;
  async function playClient(localPort, text, ms = 1500) { const c = udp(); await bindLoop(c); c.send(Buffer.from(text), localPort, '127.0.0.1'); const a = await recvOne(c, ms); return { c, answer: a && a.m.toString() }; }
  async function connect(hostNat, joinNat, { hostSet = {}, joinSet = {}, urls = [LURL], joinUrls = urls } = {}) {
    const H = mkMgr(hostNat, hostSet, urls), J = mkMgr(joinNat, joinSet, joinUrls);
    await H.startHost();
    const inv = H.hostInvite();
    await J.startJoin(inv);
    return { H, J, inv };
  }
  const connected = (J, ms = 6000) => waitFor(() => J.status().join.state === 'connected', ms);

  begin('direct connection: port restricted NAT on both sides, lobby signalling');
  {
    const nA = await mkNat('port'), nB = await mkNat('port');
    const { H, J, inv } = await connect(nA, nB);
    const hs = H.status().host;
    check('host ready with NAT verdict and a public candidate', hs.state === 'ready' && hs.nat.verdict === 'likely' && inv && /^[A-Z2-7]{26}$/.test(inv.k) && inv.e.length === 1 && inv.e[0].startsWith('127.0.0.1:'), { hs: hs.state, inv });
    check('host registered with the lobby; relay offered', (await waitFor(() => H.status().host.signal.ok)) && H.status().host.signal.relayAdvertised && inv.l === LURL && inv.r === true, H.status().host.signal);
    check('lobby holds the session but not the key', lobby.tunnels.has(H.status().host.sid) && !JSON.stringify([...lobby.tunnels.values()].map(t => ({ ...t, waiters: 0 }))).includes(inv.k));
    const ok = await connected(J);
    const js = J.status().join;
    check('joiner connects directly', ok && js.route === 'direct' && js.mode === 'lobby', js);
    check('joiner proxy is on 127.0.0.1 only', J._join.proxy.address().address === '127.0.0.1' && js.localPort === J._join.proxy.address().port);
    check('host peer sockets are on 127.0.0.1 only', [...H._host.peers.values()].every(p => p.loop.address().address === '127.0.0.1') && H._host.peers.size === 1);
    check('joiner knew the host NAT beforehand', js.prediction.verdict === 'likely' && js.hostNat === 'endpoint-independent', js.prediction);
    const q = await playClient(js.localPort, 'hello game');
    check('game datagram travels join proxy -> tunnel -> host proxy -> game and back', q.answer === 'ECHO:hello game' && gameGot.includes('hello game'), q.answer);
    for (let i = 0; i < 20; i++) q.c.send(Buffer.from('burst' + i), js.localPort, '127.0.0.1');
    check('many datagrams in a row all arrive', await waitFor(() => gameGot.filter(x => x.startsWith('burst')).length === 20, 2000), gameGot.length);
    await sleep(700);
    const hs2 = H.status().host, js2 = J.status().join;
    check('latency measured on both sides', js2.rttMs !== null && js2.rttMs >= 0 && js2.rttMs < 500 && hs2.peers[0].rttMs !== null, { j: js2.rttMs, h: hs2.peers[0] && hs2.peers[0].rttMs });
    check('byte counters count game payload', js2.bytesOut >= 10 + 20 * 6 && js2.bytesIn >= 15 && hs2.bytesIn >= 10 + 20 * 6 && hs2.peers[0].via === 'direct', { js2: js2.bytesOut, hs2: hs2.bytesIn });
    check('peer list does not expose addresses', !JSON.stringify(hs2.peers).includes('127.0.0.1'));
    // oversize datagram
    q.c.send(Buffer.alloc(1300, 7), js.localPort, '127.0.0.1'); await sleep(200);
    check('oversize datagram is dropped and counted, tunnel still works', J.status().join.dropped.oversize === 1 && (await playClient(js.localPort, 'after big')).answer === 'ECHO:after big');
    // keepalive keeps flowing over idle time (NAT mapping would expire in a real router)
    const pk = H.status().host.peers[0]; await sleep(1300);
    check('keepalives keep the peer alive while idle', H.status().host.peers.length === 1 && H.status().host.peers[0].idleMs < 1200 && pk);
    // a second joiner
    const nC = await mkNat('port'); const J2 = mkMgr(nC, {}, [LURL]);
    await J2.startJoin(H.hostInvite());
    check('a second friend can join the same host', await connected(J2) && H.status().host.peers.length === 2 && J2.status().join.localPort !== js.localPort);
    const q2 = await playClient(J2.status().join.localPort, 'from second');
    check('second friend gets its own game socket (separate answers)', q2.answer === 'ECHO:from second' && H._host.peers.size === 2);
    const ports = [...H._host.peers.values()].map(p => p.loop.address().port);
    check('per-peer host sockets differ', new Set(ports).size === 2);
    // stop joiner 1 and see the host forget the peer (BYE)
    J.stopJoin();
    check('a leaving friend is removed from the host', await waitFor(() => H.status().host.peers.length === 1, 2500), H.status().host.peers.length);
    J2.closeAll();
    // host stop
    const lsBefore = lobby.tunnels.size;
    H.stopHost();
    check('stopping the host closes its sockets and withdraws the session from the lobby', await waitFor(() => lobby.tunnels.size === lsBefore - 1, 2000) && H.status().host.active === false && H.status().host.state === 'stopped');
    check('no peer sockets left open', H._host.peers.size === 0);
    q.c.close(); q2.c.close();
  }

  begin('limits: maximum peers, rate limit');
  {
    const nA = await mkNat('full'), nB = await mkNat('full'), nC = await mkNat('full');
    const H = mkMgr(nA, { maxPeers: 1, maxPps: 50 }, [LURL]); await H.startHost();
    const J1 = mkMgr(nB, {}, [LURL]), J2 = mkMgr(nC, { punchTimeoutMs: 1500 }, [LURL]);
    await J1.startJoin(H.hostInvite()); await connected(J1);
    await J2.startJoin(H.hostInvite());
    await sleep(1800);
    check('a second friend is refused when maxPeers is 1', H.status().host.peers.length === 1 && H.status().host.dropped.full > 0 && J2.status().join.state === 'failed', { peers: H.status().host.peers.length, dropped: H.status().host.dropped, j2: J2.status().join.state });
    const js = J1.status().join;
    const flood = udp(); await bindLoop(flood);
    const g0 = gameGot.length;
    for (let i = 0; i < 400; i++) flood.send(Buffer.from('flood' + i), js.localPort, '127.0.0.1');
    await sleep(600);
    const delivered = gameGot.length - g0;
    check('per peer packet rate limit holds back a flood', delivered < 400 && delivered >= 20 && (J1.status().join.dropped.rate > 0 || H.status().host.dropped.rate > 0), { delivered, j: J1.status().join.dropped, h: H.status().host.dropped });
    flood.close(); H.closeAll(); J1.closeAll(); J2.closeAll();
  }

  begin('protocol attacks against a host (plain loopback socket, real key from the invite)');
  {
    const H = mkMgr(null, { maxPeers: 2 }, []); await H.startHost();
    const inv = H.hostInvite();
    const hostPort = H._host.sock.address().port;
    const key = X.deriveKeys(X.textToSecret(inv.k)).key;
    const atk = udp(); await bindLoop(atk);
    // everything but the (legitimate) keepalive pings the host sends to an authenticated peer
    const quiet = async (ms) => { const got = []; const h = m => { const p = X.parseFrame(key, m); if (!(p && p.type === X.T.PING)) got.push(m); }; atk.on('message', h); await sleep(ms); atk.removeListener('message', h); return got; };
    const sendF = b => atk.send(b, hostPort, '127.0.0.1');
    const seq0 = X.seqBase();
    sendF(X.buildFrame(key, X.T.PUNCH, 0, 4242, seq0, Buffer.alloc(0)));
    let a = await recvOne(atk);
    const af = a && X.parseFrame(key, a.m);
    check('authenticated punch is acknowledged with a small authenticated frame', af && af.type === X.T.ACK && af.dir === 1 && af.pid === 4242 && a.m.length === X.OVERHEAD, a && a.m.length);
    sendF(X.buildFrame(key, X.T.PUNCH, 0, 4242, seq0, Buffer.alloc(0)));
    check('an exact replay gets no answer', (await quiet(300)).length === 0 && H.status().host.dropped.replay >= 1);
    sendF(X.buildFrame(key, X.T.PUNCH, 1, 4242, seq0 + 1, Buffer.alloc(0)));
    check('a reflected frame (direction host->joiner) gets no answer', (await quiet(300)).length === 0 && H.status().host.dropped.wrongDir >= 1);
    const wk = X.deriveKeys(X.newSecret()).key;
    sendF(X.buildFrame(wk, X.T.PUNCH, 0, 4242, seq0 + 2, Buffer.alloc(0)));
    sendF(Buffer.from('GET / HTTP/1.1\r\n\r\n')); sendF(crypto.randomBytes(100)); sendF(Buffer.from([0xdf])); sendF(Buffer.alloc(0)); sendF(Buffer.concat([Buffer.from([0xdf]), crypto.randomBytes(30)]));
    sendF(Buffer.concat([Buffer.from([0x44, 0x52, 2, 0, 0, 0, 1]), crypto.randomBytes(40)])); sendF(X.stunRequest().buf);
    sendF(X.stunResponse(X.stunRequest().buf, '1.2.3.4', 99));
    check('wrong key, garbage, fake relay frames, STUN lookalikes: silence', (await quiet(500)).length === 0 && H.status().host.state === 'ready');
    sendF(X.buildFrame(key, X.T.DATA, 0, 9999, seq0 + 3, Buffer.from('no such peer')));
    check('data from an unknown peer creates nothing', (await quiet(300)).length === 0 && H.status().host.peers.length === 1 && !gameGot.includes('no such peer'));
    sendF(X.buildFrame(key, X.T.DATA, 0, 4242, seq0 + 4, Buffer.from('direct data')));
    check('authenticated data reaches the game', await waitFor(() => gameGot.includes('direct data'), 1000));
    const peer = [...H._host.peers.values()][0], pp = peer.loop.address().port;
    const rogue = udp(); await bindLoop(rogue);
    const g1 = Date.now();
    rogue.send(Buffer.from('spoof from non-game'), pp, '127.0.0.1');
    check('only the game port may answer through a peer socket', (await quiet(400)).length === 0);
    sendF(X.buildFrame(key, X.T.DATA, 0, 4242, seq0 + 5, Buffer.alloc(X.MAX_PAYLOAD, 1)));
    check('a full size payload is accepted', await waitFor(() => gameGot.some(x => x.length === X.MAX_PAYLOAD), 1000));
    sendF(X.buildFrame(key, X.T.PUNCH, 0, 1, X.seqBase(), Buffer.alloc(0))); sendF(X.buildFrame(key, X.T.PUNCH, 0, 2, X.seqBase(), Buffer.alloc(0))); sendF(X.buildFrame(key, X.T.PUNCH, 0, 3, X.seqBase(), Buffer.alloc(0)));
    await sleep(300);
    check('peer limit counts authenticated peers only', H.status().host.peers.length === 2 && H.status().host.dropped.full >= 1, H.status().host);
    check('hostile packets cost no storage (bounded structures)', H._host.pending.size === 0 && H._host.stunWait.size === 0);
    sendF(X.buildFrame(key, X.T.BYE, 0, 4242, seq0 + 6, Buffer.alloc(0)));
    check('a bye removes the peer', await waitFor(() => !H._host.peers.has(4242), 1000));
    sendF(X.buildFrame(key, X.T.PUNCH, 0, 4242, seq0, Buffer.alloc(0))); sendF(X.buildFrame(key, X.T.PING, 0, 4242, seq0 + 4, Buffer.alloc(8)));
    { const q = await quiet(400); check("captured old packets cannot bring a dropped peer back (no peer, no answer)", q.length === 0 && !H._host.peers.has(4242), { n: q.length, has: H._host.peers.has(4242), t: q.map(m => X.parseFrame(key, m) && X.parseFrame(key, m).type) }); }
    sendF(X.buildFrame(key, X.T.PUNCH, 0, 4242, seq0 + 100, Buffer.alloc(0)));
    check('the same friend can come back with a fresh sequence number', await waitFor(() => H._host.peers.has(4242), 1000));
    check('replay floor: window refuses everything at or below it', (() => { const w = new X.ReplayWindow(256, 50); return !w.accept(50) && !w.accept(3) && w.accept(51) && !w.accept(51); })());
    atk.close(); rogue.close(); H.closeAll();
    void g1;
  }

  begin('symmetric NATs and the relay');
  {
    const nA = await mkNat('symmetric'), nB = await mkNat('symmetric');
    const { H, J } = await connect(nA, nB, { joinSet: { punchTimeoutMs: 6000 } });
    check('both symmetric: prediction says unlikely', (await waitFor(() => J.status().join.prediction && J.status().join.prediction.verdict === 'unlikely', 2000)), J.status().join.prediction);
    const ok = await connected(J, 9000);
    const js = J.status().join;
    check('falls back to the lobby relay', ok && js.route === 'relay', js);
    check('host sees the peer as relayed', H.status().host.peers.length === 1 && H.status().host.peers[0].via === 'relay' && H.status().host.signal.relayReady === true, H.status().host);
    const q = await playClient(js.localPort, 'through relay');
    check('game datagram round trip through the relay', q.answer === 'ECHO:through relay', q.answer);
    await sleep(600);
    check('relayed latency is measured', J.status().join.rttMs !== null && lobby.relay.stats.forwarded > 0);
    q.c.close(); H.closeAll(); J.closeAll();
  }
  {
    const nA = await mkNat('symmetric'), nB = await mkNat('symmetric');
    const { H, J } = await connect(nA, nB, { joinSet: { relayAllowed: false, punchTimeoutMs: 1500 } });
    await sleep(1900);
    const js = J.status().join;
    check('relay not allowed: honest failure message, no relay used', js.state === 'failed' && /No direct connection could be made/.test(js.error) && /symmetric/.test(js.error) && js.relayAvailable === false, js);
    H.closeAll(); J.closeAll();
  }
  {
    const nA = await mkNat('symmetric'), nB = await mkNat('full');
    const { H, J } = await connect(nA, nB, { joinSet: { relayAllowed: false } });
    const ok = await connected(J, 5000);
    check('symmetric host + full cone joiner connects directly (host punches toward the joiner)', ok && J.status().join.route === 'direct', J.status().join);
    check('prediction for that pair is "maybe"', J.status().join.prediction.verdict === 'maybe', J.status().join.prediction);
    H.closeAll(); J.closeAll();
  }
  {
    const nA = await mkNat('symmetric'), nB = await mkNat('port');
    const { H, J } = await connect(nA, nB, { joinSet: { relayAllowed: false, punchTimeoutMs: 1500 } });
    await sleep(1900);
    check('symmetric host + port restricted joiner without relay: fails honestly', J.status().join.state === 'failed', J.status().join);
    H.closeAll(); J.closeAll();
  }
  {
    const nA = await mkNat('symmetric'), nB = await mkNat('port');
    const { H, J } = await connect(nA, nB, { joinSet: { punchTimeoutMs: 6000 } });
    check('same pair with the relay allowed ends up connected', await connected(J, 9000) && J.status().join.route === 'relay');
    H.closeAll(); J.closeAll();
  }

  begin('relay upgrade to direct and reconnect');
  {
    // the joiner starts relayed (its NAT blocks the first probes), then the direct path opens: port restricted host that never sends first
    const nA = await mkNat('port'), nB = await mkNat('port');
    const { H, J } = await connect(nA, nB, { joinSet: { punchTimeoutMs: 3000 } });
    check('connects', await connected(J, 6000));
    const route0 = J.status().join.route;
    // silence the direct path by closing the NAT mapping for 1.2 s (simulated outage), traffic must survive through relay or recover
    const peerBefore = H.status().host.peers.length;
    check('peer is registered', peerBefore === 1 && ['direct', 'relay'].includes(route0));
    const blocked = new Set();
    for (const mp of nA.maps.values()) { const orig = mp.allowed; mp.allowed = new Set(); blocked.add([mp, orig]); }
    await sleep(2800);
    for (const [mp, orig] of blocked) mp.allowed = orig;
    const back = await waitFor(async () => { const q = await playClient(J.status().join.localPort, 'after outage', 600); q.c.close(); return q.answer === 'ECHO:after outage'; }, 8000, 300);
    check('after a short outage of the direct path the tunnel keeps working (relay or reconnect)', back, J.status().join);
    H.closeAll(); J.closeAll();
  }

  begin('manual mode (no lobby): invite candidates plus reply code');
  {
    const nA = await mkNat('port'), nB = await mkNat('port');
    const H = mkMgr(nA, {}, []); await H.startHost();
    const inv = H.hostInvite();
    check('manual invite: candidates, no lobby, no relay', inv.e.length === 1 && inv.l === '' && inv.r === false, inv);
    const J = mkMgr(nB, { punchTimeoutMs: 3000 }, []);
    await J.startJoin(inv);
    const gotReply = await waitFor(() => J.status().join.reply, 3000);
    const js = J.status().join;
    check('joiner shows a reply code and waits (manual mode)', gotReply && js.mode === 'manual' && /^DDR1-/.test(js.reply) && js.state === 'punching', js);
    await sleep(1200);
    check('without the reply the host NAT blocks the joiner (as a real restricted NAT would)', J.status().join.state === 'punching' && nA.drops > 0);
    check('a reply code of another session is refused', throws(() => H.hostReply(X.encodeReply(K.key, 5, [{ ip: '127.0.0.1', port: 9 }])), /does not belong/));
    const done = H.hostReply(js.reply);
    check('host accepts the reply', /^[0-9a-f]{8}$/.test(done.pid));
    check('then they connect directly', await connected(J, 5000) && J.status().join.route === 'direct', J.status().join);
    const q = await playClient(J.status().join.localPort, 'manual hello');
    check('manual connection carries game data', q.answer === 'ECHO:manual hello');
    q.c.close(); H.closeAll(); J.closeAll();
  }
  {
    const nA = await mkNat('port'), nB = await mkNat('port');
    const H = mkMgr(nA, {}, []); await H.startHost();
    const J = mkMgr(nB, { punchTimeoutMs: 1000 }, []);
    await J.startJoin(H.hostInvite());
    check('manual mode waits longer than the lobby timeout', (await waitFor(() => J.status().join.reply, 2000)) && (await sleep(1500), J.status().join.state === 'punching') && J.status().join.secondsLeft > 100);
    H.closeAll(); J.closeAll();
  }

  begin('invite consent: lobby named in an invite is used only if allowed');
  {
    const nA = await mkNat('port'), nB = await mkNat('port');
    const H = mkMgr(nA, {}, [LURL]); await H.startHost();
    const inv = H.hostInvite();
    const J = mkMgr(nB, { punchTimeoutMs: 1500 }, []);
    await J.startJoin(inv);
    await waitFor(() => J.status().join.reply, 2500);
    check('not allowed: the joiner does not contact the invite\'s lobby (manual mode)', J.status().join.mode === 'manual' && J.status().join.signal.ok === false);
    const J2 = mkMgr(nB, {}, []);
    await J2.startJoin(inv, { allowInviteLobby: true });
    check('allowed: it uses the lobby and connects', await connected(J2, 6000) && J2.status().join.mode === 'lobby');
    H.closeAll(); J.closeAll(); J2.closeAll();
  }

  begin('lifecycle');
  {
    const n = await mkNat('port');
    const m = mkMgr(n, {}, [LURL]);
    await m.startHost();
    const s1 = m.status().host;
    check('start twice returns the same session', (await m.startHost()).sid === s1.sid);
    const sock = m._host.sock;
    m.closeAll();
    await sleep(100);
    check('closeAll stops everything', m.status().host.active === false && m._host.closed && m.hostInvite() === null && m.hostActive() === false);
    const rb = mkMgr(n, { localPort: 0 }, []);
    await rb.startHost();
    const busy = udp(); const bp = await bindLoop(busy);
    const inv = rb.hostInvite();
    const j = mkMgr(n, { localPort: bp }, []);
    await j.startJoin(inv);
    check('busy local proxy port: a free one is used and the user is told', j.status().join.localPort !== bp && /was busy/.test(j.status().join.portNote), j.status().join);
    j.closeAll(); rb.closeAll(); busy.close();
    check('invalid invite key is refused', await rejects(mkMgr(n).startJoin({ k: 'nope' }), /not valid/));
    void sock;
  }

  // ============================================================================================== integration with lobby.js and the extension routes
  begin('lobby.js integration: invite part, listing fields, ext routes');
  {
    const GAME = path.join(work, 'game');
    const FORGE = path.join(GAME, 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods');
    fs.mkdirSync(MODS, { recursive: true });
    fs.writeFileSync(path.join(GAME, 'Binaries', 'Win32', 'DunDefGame.exe'), 'fake exe');
    fs.writeFileSync(path.join(MODS, 'alpha.lua'), 'print(1)\n');
    const INI = path.join(FORGE, 'forge.ini'); fs.writeFileSync(INI, '[Forge]\r\nBridge=1\r\n');
    const data = path.join(work, 'data'); fs.mkdirSync(data, { recursive: true });
    const ctx = { game: GAME, data, builds: { normBuild: b => (String(b) === '64' ? '64' : '32'), modsFor: () => ({ paths: { FORGE, MODS, INI, LOADER: path.join(FORGE, 'x.dll') } }) }, gameRunning: () => false, tunnelOptions: { bindAddress: '127.0.0.1' } };
    const lobbyApi = lobbyExt(ctx), tunApi = tunnelExt(ctx);
    const mgr = tunnelExt.shared(ctx);
    const get = (p, q = '') => tunApi.get(p, new URLSearchParams(q));
    let v = await get('/api/play/tunnel');
    check('route: disabled by default, disclosure and defaults present', v.settings.enabled === false && v.defaults.enabled === false && /STUN/.test(v.disclosure) && v.status.host === null);
    check('route: start refused while off', await rejects(tunApi.post('/api/play/tunnel/host', { action: 'start' }), /switched off/));
    check('route: switching on needs the confirmation', await rejects(tunApi.post('/api/play/tunnel/settings', { changes: { enabled: true } }), /disclosure/));
    v = await tunApi.post('/api/play/tunnel/settings', { changes: { enabled: true, stunServers: [`127.0.0.1:${st1.port}`, `127.0.0.1:${st2.port}`], gamePort, localPort: 0, punchTimeoutMs: 3000, keepaliveMs: 500 }, ack: true });
    check('route: settings saved', v.settings.enabled && v.settings.stunServers.length === 2 && JSON.parse(fs.readFileSync(path.join(data, 'tunnel.json'), 'utf8')).settings.gamePort === gamePort);
    check('route: unknown or bad settings refused', await rejects(tunApi.post('/api/play/tunnel/settings', { changes: { nope: 1 } }), /Unknown/) && await rejects(tunApi.post('/api/play/tunnel/settings', { changes: { maxPeers: 99 } }), /maxPeers/) && await rejects(tunApi.post('/api/play/tunnel/settings', {}), /Nothing/));
    const t = await tunApi.post('/api/play/tunnel/test', {});
    check('route: NAT test', t.nat.mapping === 'none' && t.nat.verdict === 'likely');
    // before hosting: invite has no tunnel part
    await lobbyApi.post('/api/play/settings', { changes: { lobbyUrls: [LURL], publishKey: undefined } }).catch(() => {});
    await lobbyApi.post('/api/play/settings', { changes: { lobbyUrls: [LURL] } });
    let inv = await lobbyApi.post('/api/play/invite', { host: '203.0.113.5', port: 7777, build: '32' });
    check('invite without a running tunnel has no Easy connect part', inv.tunnel === false && !/Easy connect/.test(inv.text));
    let dec = await lobbyApi.post('/api/play/decode', { code: inv.code, build: '32' });
    check('decode: no tunnel', dec.invite.tunnel === null);
    v = await tunApi.post('/api/play/tunnel/host', { action: 'start' });
    check('route: host session running', v.status.host.state === 'ready' && v.status.host.nat.verdict === 'likely');
    check('invite without an address works when the tunnel is up (address taken from the tunnel)', (await lobbyApi.post('/api/play/invite', { build: '32' })).tunnel === true);
    inv = await lobbyApi.post('/api/play/invite', { host: '203.0.113.5', port: 7777, build: '32' });
    check('invite with the tunnel running carries the Easy connect part and says so in the text', inv.tunnel === true && /Easy connect/.test(inv.text) && inv.code.length < 400, inv.length);
    dec = await lobbyApi.post('/api/play/decode', { code: inv.code, build: '32' });
    check('decode returns key, candidates, lobby and relay flag', dec.invite.tunnel && /^[A-Z2-7]{26}$/.test(dec.invite.tunnel.k) && dec.invite.tunnel.e.length === 1 && dec.invite.tunnel.l === LURL && dec.invite.tunnel.r === true, dec.invite.tunnel);
    const noTun = await lobbyApi.post('/api/play/invite', { host: '203.0.113.5', port: 7777, build: '32', tunnel: false });
    check('the host can leave the tunnel out of an invite', noTun.tunnel === false && (await lobbyApi.post('/api/play/decode', { code: noTun.code, build: '32' })).invite.tunnel === null);
    check('old invites (no tunnel part) still decode', lobbyExt.internals.decodeInvite(lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 7777 })).tunnel === null);
    check('encode refuses a bad tunnel part', throws(() => lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 1, tunnel: { k: 'bad' } }), /key/) && throws(() => lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 1, tunnel: { k: X.secretToText(secret), l: 'javascript:alert(1)' } }), /lobby/) && throws(() => lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 1, tunnel: 'x' })));
    check('encode: bad candidates are dropped, a lobby URL with a password is refused', lobbyExt.internals.decodeInvite(lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 1, tunnel: { k: X.secretToText(secret), e: ['1.2.3.4:5', 'evil', '0.0.0.1:1'], r: true } })).tunnel.e.join() === '1.2.3.4:5' && throws(() => lobbyExt.internals.encodeInvite({ host: '1.2.3.4', port: 1, tunnel: { k: X.secretToText(secret), l: 'http://user:pw@x.com' } }), /lobby/));
    // joining by code
    await lobbyApi.post('/api/play/publish', { action: 'once', build: '32' });
    const lst = await lobbyReq(lport, 'GET', '/list');
    const mine = lst.json.lobbies.find(l => l.easy);
    check('lobby listing carries easy: true, but not the key unless the user chose to publish it', mine && mine.easy === true && mine.tk === '', mine);
    await tunApi.post('/api/play/tunnel/settings', { changes: { publishKey: true } });
    await lobbyApi.post('/api/play/publish', { action: 'once', build: '32' });
    const lst2 = await lobbyReq(lport, 'GET', '/list');
    check('with publishKey the key is listed', lst2.json.lobbies.find(l => l.easy).tk === dec.invite.tunnel.k);
    const rows = await lobbyApi.get('/api/play/lobbies', new URLSearchParams('build=32'));
    check('lobby rows expose easy and tunnelKey', rows.lobbies.some(l => l.easy && l.tunnelKey === dec.invite.tunnel.k));
    await lobbyApi.post('/api/play/publish', { action: 'stop', build: '32' });
    // join through the extension routes (host and joiner share this process, no NAT)
    v = await tunApi.post('/api/play/tunnel/join', { action: 'start', code: inv.code });
    const jl = v.status.join.localPort;
    check('route: join started, proxy on loopback', v.status.join.active && jl > 0);
    check('route: connects', await waitFor(async () => (await get('/api/play/tunnel')).status.join.state === 'connected', 6000));
    const q = await playClient(jl, 'via route');
    check('route: game data flows through the module pair', q.answer === 'ECHO:via route', (() => { const j = mgr.status().join, h = mgr.status().host; return { a: q.answer, jd: j.dropped, jOut: j.pktsOut, jIn: j.pktsIn, hd: h.dropped, hIn: h.pktsIn, hOut: h.pktsOut, peers: h.peers.length, jl, jlNow: j.localPort }; })());
    const jr = await lobbyApi.post('/api/play/join', { host: '127.0.0.1', port: jl, build: '32', noHistory: true });
    check('Join helper accepts the local proxy address and keeps it out of the history', jr.command === 'forgejoin 127.0.0.1:' + jl && (await lobbyApi.get('/api/play', new URLSearchParams('build=32'))).history.every(h => h.port !== jl));
    check('state reports the tunnel', (await lobbyApi.get('/api/play', new URLSearchParams('build=32'))).tunnel.hostActive === true);
    check('route: join without a tunnel code is refused', await rejects(tunApi.post('/api/play/tunnel/join', { action: 'start', code: noTun.code }), /no Easy connect/) && await rejects(tunApi.post('/api/play/tunnel/join', { action: 'start', key: 'bad' }), /not valid/) && await rejects(tunApi.post('/api/play/tunnel/join', { action: 'nope' }), /Unknown/));
    v = await tunApi.post('/api/play/tunnel/join', { action: 'start', key: dec.invite.tunnel.k });
    check('route: join by a published tunnel key (no invite)', await waitFor(async () => (await get('/api/play/tunnel')).status.join.state === 'connected', 6000));
    v = await tunApi.post('/api/play/tunnel/join', { action: 'stop' });
    check('route: stop join', v.status.join.state === 'stopped');
    const rr = await tunApi.post('/api/play/tunnel/reply', { code: 'junk' }).catch(e => e);
    check('route: reply with junk refused', rr instanceof Error);
    v = await tunApi.post('/api/play/tunnel/host', { action: 'stop' });
    check('route: stop host', v.status.host.state === 'stopped' && mgr.hostInvite() === null);
    v = await tunApi.post('/api/play/tunnel/settings', { changes: { enabled: false } });
    check('route: switching off keeps everything stopped', v.settings.enabled === false && (await rejects(tunApi.post('/api/play/tunnel/host', { action: 'start' }), /switched off/)));
    v = await tunApi.post('/api/play/tunnel/settings', { reset: true });
    check('route: reset', v.settings.enabled === false && v.settings.maxPeers === 8 && v.settings.gamePort === 7777);
    q.c.close(); tunApi.close(); lobbyApi.close();
  }

  begin('no logging, no disk writes of addresses');
  {
    const files = [];
    (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } })(work);
    const leaked = files.filter(f => /\.json$|\.log$|\.txt$/.test(f)).filter(f => /\b127\.0\.0\.1:\d{4,5}\b/.test(fs.readFileSync(f, 'utf8').replace(/http:\/\/127\.0\.0\.1:\d+/g, '')));
    check('no candidate or peer address is written anywhere under the work dir', leaked.length === 0, leaked);
    const src = fs.readFileSync(path.join(ROOT, 'server', 'ext', 'tunnel.js'), 'utf8');
    check('tunnel.js never logs', !/console\.(log|error|warn|info)/.test(src) && !/appendFile|createWriteStream/.test(src));
    const relaySrc = fs.readFileSync(path.join(ROOT, 'tools', 'lobby-server.js'), 'utf8').split('createLobby(opts)')[0];
    check('relay never logs', !/console\.(log|error|warn|info)/.test(relaySrc.split('function createRelay')[1] || ''));
  }

  // ---------------------------------------------------------------------------------------------- done
  for (const m of mgrs) m.closeAll();
  lobby.close();
  await sleep(200);
  for (const s of sockets) { try { s.close(); } catch { /* closed */ } }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
