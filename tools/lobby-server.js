#!/usr/bin/env node
'use strict';
/*
 * Defender's Forge lobby directory: a tiny self-hostable list of running games. One file, no dependencies, nothing stored on disk.
 *
 *   node tools/lobby-server.js --port 8780 [--bind 127.0.0.1] [--key SECRET] [--ttl 90] [--max 500] [--per-ip 3]
 *                              [--trust-proxy] [--allow-ip-override]
 *
 *   POST   /host     register or heartbeat a game       -> {id, token, ip, ttl}
 *   GET    /list     the games alive right now          -> {lobbies:[...]}
 *   DELETE /host     remove your listing                {id, token}
 *   GET    /whoami   the address this server sees       -> {ip}      (so a host can learn its own public address without a third-party site)
 *   GET    /         a short plain text description
 *
 * Easy connect signalling and relay (used by the tool's tunnel, see server/ext/tunnel.js and docs/multiplayer.md)
 *   POST   /tunnel/host   {sid, cands:[ip:port], nat, relay}   header X-Tunnel-Token: register or refresh a tunnel session (every 10 s; expires after 60 s)
 *   POST   /tunnel/join   {sid, pid, cands}                    header X-Tunnel-Token: a joiner announces its candidate endpoints; answers with the host's
 *   GET    /tunnel/poll?sid=&after=&wait=                      header X-Tunnel-Token: the host asks for new joiners (long poll, up to 25 s)
 *   DELETE /tunnel/host   {sid}                                header X-Tunnel-Token
 *   With --relay a UDP relay runs too (--relay-port, --relay-bind, --relay-host): frames carry a MAC made with the session token, only valid frames are
 *   forwarded, there is no logging, and per session bandwidth, session count and peer count are capped. Sessions hold: a random session id, a token,
 *   up to 4 candidate "ip:port" per side and a nat hint. Nothing else, nothing on disk, no payload is ever read.
 *
 * Design
 *  - listings live in memory only and expire ttl seconds (default 90) after the last heartbeat; a restart forgets everything;
 *  - the game's address is the address of the connection that registered it (or the X-Forwarded-For value with --trust-proxy). A host may name
 *    another address ("ip" in the body) only when the connection is from a private / loopback address or --allow-ip-override is given;
 *  - what is stored per listing: display name, map, mode, difficulty, players / max, game build id, mod-set hash, mod names with version and
 *    8-hex content hashes, port, a password flag, the address and a random update token. No mod source, no user or machine names, no logs;
 *  - limits: JSON bodies up to 4 KB, 64 mods, short strings, per-address request rate (60 per minute) and listings (--per-ip), total (--max);
 *  - private lobby: with --key (or env LOBBY_KEY) every request must send header X-Room-Key with that value;
 *  - CORS is not enabled (no Access-Control headers; POST needs application/json, which a web page cannot send cross-site without a preflight);
 *  - everything is JSON, served with nosniff; text is stripped of control characters and clipped.
 */
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const dgram = require('dgram');

// ---------------------------------------------------------------------------------- validation (self contained on purpose)
const clean = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const MODNAME = /^[A-Za-z0-9_-]{1,40}$/, MAPNAME = /^[A-Za-z0-9_]{1,48}$/;
function validPort(p) { const n = typeof p === 'string' && /^\d{1,5}$/.test(p) ? Number(p) : p; return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null; }
function validHost(h) {
  if (typeof h !== 'string') return null;
  h = h.trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (!h || h.length > 253) return null;
  if (net.isIPv4(h)) return h === '0.0.0.0' || h === '255.255.255.255' ? null : h;
  if (h.includes(':')) return net.isIPv6(h) && /^[0-9a-fA-F:.]+$/.test(h) && !/^[0:]+$/.test(h) ? h.toLowerCase() : null;
  const labels = h.split('.');
  if (labels.some(l => !LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) return null;
  return h.toLowerCase();
}
const isPrivate = ip => /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) || ip === '::1' || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);
const SID_RE = /^[0-9a-f]{16}$/, TOK_RE = /^[0-9a-f]{32}$/, PID_RE = /^[0-9a-f]{8}$/;
const CAND_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/;
function cleanCands(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const m = CAND_RE.exec(String(s));
    if (!m || !net.isIPv4(m.slice(1, 5).join('.')) || Number(m[1]) === 0 || Number(m[1]) >= 224) continue;
    const port = Number(m[5]);
    if (port < 1 || port > 65535) continue;
    const c = m.slice(1, 5).map(Number).join('.') + ':' + port;
    if (!out.includes(c)) out.push(c);
    if (out.length >= 4) break;
  }
  return out;
}
const num = (x, lo, hi) => (Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : null);

function parseArgs(argv) {
  const o = { port: 8780, bind: '127.0.0.1', key: process.env.LOBBY_KEY || '', ttl: 90, max: 500, perIp: 3, trustProxy: false, allowOverride: false, rate: 60,
    relay: false, relayPort: 0, relayBind: '', relayHost: '', relayBps: 262144, relaySessions: 100, tunnel: true, tunnelRate: 240 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--port') o.port = Number(next());
    else if (a === '--bind') o.bind = String(next());
    else if (a === '--key') o.key = String(next());
    else if (a === '--ttl') o.ttl = Number(next());
    else if (a === '--max') o.max = Number(next());
    else if (a === '--per-ip') o.perIp = Number(next());
    else if (a === '--rate') o.rate = Number(next());
    else if (a === '--trust-proxy') o.trustProxy = true;
    else if (a === '--allow-ip-override') o.allowOverride = true;
    else if (a === '--relay') o.relay = true;
    else if (a === '--relay-port') o.relayPort = Number(next());
    else if (a === '--relay-bind') o.relayBind = String(next());
    else if (a === '--relay-host') o.relayHost = String(next());
    else if (a === '--relay-bps') o.relayBps = Number(next());
    else if (a === '--relay-sessions') o.relaySessions = Number(next());
    else if (a === '--tunnel-rate') o.tunnelRate = Number(next());
    else if (a === '--no-tunnel') o.tunnel = false;
    else if (a === '--help' || a === '-h') { console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n?/, '')); process.exit(0); }
    else { console.error('Unknown option ' + a + '. Try --help.'); process.exit(2); }
  }
  if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) { console.error('--port must be 0 to 65535'); process.exit(2); }
  if (!Number.isInteger(o.relayPort) || o.relayPort < 0 || o.relayPort > 65535) { console.error('--relay-port must be 0 to 65535'); process.exit(2); }
  if (o.relayHost && !validHost(o.relayHost)) { console.error('--relay-host must be an address or host name'); process.exit(2); }
  for (const k of ['relayBps', 'relaySessions', 'tunnelRate']) if (!Number.isInteger(o[k]) || o[k] < 1) { console.error('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ' must be a positive whole number'); process.exit(2); }
  for (const k of ['ttl', 'max', 'perIp', 'rate']) if (!Number.isInteger(o[k]) || o[k] < 1) { console.error('--' + k.replace('perIp', 'per-ip') + ' must be a positive whole number'); process.exit(2); }
  return o;
}

// ---------------------------------------------------------------------------------- UDP relay (self contained copies of the tool's frame helpers)
class ReplayWindow {
  constructor(size = 256, floor = -1) { this.size = size; this.max = -1; this.floor = floor; this.seen = new Set(); }   // floor: highest sequence a previous incarnation of this peer used (a captured old packet must not bring a dropped peer back)
  accept(seq) {
    if (!Number.isSafeInteger(seq) || seq < 0 || seq <= this.floor) return false;
    if (this.max >= 0 && seq <= this.max - this.size) return false;
    if (this.seen.has(seq)) return false;
    this.seen.add(seq);
    if (seq > this.max) { this.max = seq; if (this.seen.size > this.size * 2) for (const s of this.seen) if (s <= this.max - this.size) this.seen.delete(s); }
    return true;
  }
}
class Bucket {
  constructor(rate, burst) { this.rate = rate; this.burst = burst; this.tokens = burst; this.at = Date.now(); }
  take(n) { const t = Date.now(); this.tokens = Math.min(this.burst, this.tokens + (t - this.at) * this.rate / 1000); this.at = t; if (this.tokens < n) return false; this.tokens -= n; return true; }
}
// frame: 'D','R',type(1 joiner to relay | 3 host to relay), sid(8), pid(4), seq(8), mac(8), inner      mac = HMAC-SHA256(token, header + inner)[0..8]
// relay to host: 'D','R',2,pid(4),inner       relay to joiner: inner as is       relay to host after a hello: 'D','R',4,sid(8)
const R_HDR = 23, R_MAC = 8, R_MAX = 1300;
function createRelay(opts) {
  const o = { sessions: 100, bps: 262144, peersPerSession: 16, quotaBytes: 2 * 1024 ** 3, ...opts };
  const sessions = new Map();           // sid hex -> {token, host:{ip,port}|null, hostWin, peers:Map pid -> {ip,port,win,seen}, bucket, bytes, expires}
  const global = new Bucket(o.bps * 16, o.bps * 16);
  const stats = { forwarded: 0, bytes: 0, dropped: 0 };
  let sock = null, timer = null;
  const macOf = (token, head, inner) => crypto.createHmac('sha256', token).update(head).update(inner).digest().subarray(0, R_MAC);
  function onMessage(msg, r) {
    if (msg.length < R_HDR + R_MAC || msg.length > R_MAX || msg[0] !== 0x44 || msg[1] !== 0x52 || (msg[2] !== 1 && msg[2] !== 3)) return;   // unauthenticated junk gets no answer at all
    const s = sessions.get(msg.subarray(3, 11).toString('hex'));
    if (!s) return;
    const head = msg.subarray(0, R_HDR), inner = msg.subarray(R_HDR + R_MAC);
    if (!crypto.timingSafeEqual(macOf(s.token, head, inner), msg.subarray(R_HDR, R_HDR + R_MAC))) return;
    if (!s.bucket.take(msg.length) || !global.take(msg.length) || s.bytes > o.quotaBytes) { stats.dropped++; return; }
    const pid = msg.readUInt32BE(11), seq = Number(msg.readBigUInt64BE(15));
    s.bytes += msg.length;
    if (msg[2] === 1) {                                                // joiner -> host
      if (!pid) return;
      let p = s.peers.get(pid);
      if (!p) { if (s.peers.size >= o.peersPerSession) return; p = { win: new ReplayWindow(256, s.floors.has(pid) ? s.floors.get(pid) : -1), ip: '', port: 0, seen: 0 }; s.peers.set(pid, p); }
      if (!p.win.accept(seq)) { if (!p.seen) s.peers.delete(pid); return; }   // a replay must not leave an empty peer slot behind
      p.ip = r.address; p.port = r.port; p.seen = Date.now();
      if (!s.host || !inner.length) return;
      const out = Buffer.concat([Buffer.from([0x44, 0x52, 2, 0, 0, 0, 0]), inner]); out.writeUInt32BE(pid, 3);
      sock.send(out, s.host.port, s.host.ip, () => {}); stats.forwarded++; stats.bytes += inner.length;
    } else {                                                           // host -> joiner, or the host's hello (pid 0)
      if (!s.hostWin.accept(seq)) return;
      if (!pid) {
        s.host = { ip: r.address, port: r.port };
        const ack = Buffer.concat([Buffer.from([0x44, 0x52, 4]), msg.subarray(3, 11)]);   // 11 bytes, smaller than any frame that can trigger it
        sock.send(ack, r.port, r.address, () => {});
        return;
      }
      const p = s.peers.get(pid);
      if (!p || !p.port || !inner.length) return;
      sock.send(inner, p.port, p.ip, () => {}); stats.forwarded++; stats.bytes += inner.length;
    }
  }
  return {
    stats, sessions,
    get port() { return sock ? sock.address().port : 0; },
    start(port, bind) {
      return new Promise((resolve, reject) => {
        sock = dgram.createSocket('udp4');
        sock.on('message', onMessage);
        sock.on('error', () => {});
        sock.once('error', reject);
        sock.bind(port, bind, () => { sock.removeListener('error', reject); if (sock.unref) sock.unref(); resolve(sock.address().port); });
        timer = setInterval(() => { const t = Date.now(); for (const s of sessions.values()) for (const [k, p] of s.peers) if (t - p.seen > 120000 && p.seen) { s.peers.delete(k); s.floors.delete(k); s.floors.set(k, Math.max(p.win.max, p.win.floor)); if (s.floors.size > 64) s.floors.delete(s.floors.keys().next().value); } }, 30000);
        if (timer.unref) timer.unref();
      });
    },
    stop() { if (timer) clearInterval(timer); timer = null; try { sock && sock.close(); } catch { /* closed */ } sock = null; sessions.clear(); },
    running: () => !!sock,
    add(sid, token) {
      if (sessions.has(sid)) return true;
      if (sessions.size >= o.sessions) return false;
      sessions.set(sid, { token, host: null, hostWin: new ReplayWindow(), peers: new Map(), floors: new Map(), bucket: new Bucket(o.bps, o.bps), bytes: 0 });
      return true;
    },
    remove(sid) { sessions.delete(sid); },
  };
}

function createLobby(opts) {
  const o = { ttl: 90, max: 500, perIp: 3, rate: 60, key: '', trustProxy: false, allowOverride: false, relay: false, relayPort: 0, relayBind: '', relayHost: '', relayBps: 262144, relaySessions: 100, tunnel: true, tunnelRate: 240, tunnelTtl: 60, maxTunnels: 200, ...opts };
  const tunnels = new Map();           // sid -> tunnel session (in memory only)
  const relay = o.relay ? createRelay({ sessions: o.relaySessions, bps: o.relayBps }) : null;
  const listings = new Map();          // "ip|port" -> listing
  const rates = new Map();             // client ip -> [timestamps]
  const keyHash = o.key ? crypto.createHash('sha256').update(o.key).digest() : null;
  const now = () => Date.now();

  const sweep = () => { const t = now(); for (const [k, v] of tunnels) if (t - v.seen > o.tunnelTtl * 1000) { tunnels.delete(k); if (relay) relay.remove(k); for (const w of v.waiters) w.finish(); } for (const [k, v] of listings) if (t - v.seen > o.ttl * 1000) listings.delete(k); for (const [k, v] of rates) { while (v.length && t - v[0] > 60000) v.shift(); if (!v.length) rates.delete(k); } };

  function clientIp(req) {
    let ip = req.socket.remoteAddress || '';
    if (o.trustProxy && req.headers['x-forwarded-for']) ip = String(req.headers['x-forwarded-for']).split(',').pop().trim(); // the entry the trusted proxy appended; earlier ones are client-supplied
    ip = ip.replace(/^::ffff:/i, '');
    return validHost(ip) || '';
  }
  function limited(ip) {
    const t = now(); let a = rates.get(ip);
    if (!a) rates.set(ip, a = []);
    while (a.length && t - a[0] > 60000) a.shift();
    if (a.length >= o.rate) return true;
    a.push(t); return false;
  }
  const keyOk = req => {
    if (!keyHash) return true;
    const got = crypto.createHash('sha256').update(String(req.headers['x-room-key'] || '')).digest();
    return crypto.timingSafeEqual(got, keyHash);
  };
  const sameToken = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  function checkBody(b, ip, isPriv) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw Object.assign(new Error('Body must be a JSON object.'), { code: 400 });
    const port = validPort(b.port);
    if (!port) throw Object.assign(new Error('port must be 1..65535'), { code: 400 });
    let host = ip;
    if (b.ip !== undefined && b.ip !== '') {
      const h = validHost(String(b.ip));
      if (!h) throw Object.assign(new Error('ip is not a valid address'), { code: 400 });
      if (h !== ip) {
        if (!(o.allowOverride || isPriv)) throw Object.assign(new Error('Overriding the address is not allowed on this lobby (the connection address is used).'), { code: 403 });
        host = h;
      }
    }
    if (!host) throw Object.assign(new Error('Cannot determine your address.'), { code: 400 });
    let mods = [];
    if (b.mods !== undefined) {
      if (!Array.isArray(b.mods) || b.mods.length > 64) throw Object.assign(new Error('mods must be a list of up to 64 entries'), { code: 400 });
      mods = b.mods.map(m => {
        if (!m || typeof m.name !== 'string' || !MODNAME.test(m.name)) throw Object.assign(new Error('bad mod name'), { code: 400 });
        const hash = typeof m.hash === 'string' && /^[0-9a-f]{8}$/.test(m.hash.slice(0, 8)) ? m.hash.slice(0, 8) : '';
        return { name: m.name, version: clean(m.version, 16), hash };
      });
    }
    const map = b.map === undefined || b.map === '' ? '' : (typeof b.map === 'string' && MAPNAME.test(b.map) ? b.map : null);
    if (map === null) throw Object.assign(new Error('bad map name'), { code: 400 });
    const build = b.build === undefined || b.build === '' ? '' : (typeof b.build === 'string' && /^[0-9a-f]{6,16}$/.test(b.build) ? b.build : null);
    if (build === null) throw Object.assign(new Error('bad build id'), { code: 400 });
    const modset = b.modset === undefined || b.modset === '' ? '' : (typeof b.modset === 'string' && /^[0-9a-f]{8,64}$/.test(b.modset) ? b.modset.slice(0, 16) : null);
    if (modset === null) throw Object.assign(new Error('bad modset hash'), { code: 400 });
    const players = b.players === undefined ? 0 : num(b.players, 0, 64), max = b.max === undefined ? 0 : num(b.max, 0, 64);
    if (players === null || max === null) throw Object.assign(new Error('players and max must be numbers 0..64'), { code: 400 });
    const tk = b.tk === undefined || b.tk === '' ? '' : (typeof b.tk === 'string' && /^[A-Z2-7]{26}$/.test(b.tk) ? b.tk : null);
    if (tk === null) throw Object.assign(new Error('bad tunnel key'), { code: 400 });
    return { ip: host, port, name: clean(b.name, 40) || 'Unnamed game', map, mode: clean(b.mode, 24), difficulty: clean(b.difficulty, 16), players, max, build, modset, mods, password: b.password === true, easy: b.easy === true, tk };
  }

  function view(l, t) {
    return { id: l.id, name: l.name, ip: l.ip, port: l.port, map: l.map, mode: l.mode, difficulty: l.difficulty, players: l.players, max: l.max, build: l.build, modset: l.modset, mods: l.mods, password: l.password, easy: !!l.easy, tk: l.tk || '', ageSec: Math.round((t - l.seen) / 1000) };
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > 4096) { if (size - c.length <= 4096) reject(Object.assign(new Error('Body too large (4 KB limit).'), { code: 413 })); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('Body is not valid JSON.'), { code: 400 })); } });
      req.on('error', reject);
    });
  }

  // ---- Easy connect signalling (in memory, short lived, no personal data: a random session id and candidate endpoints)
  const trates = new Map();
  function tlimited(ip) {
    const t = now(); let a = trates.get(ip);
    if (!a) trates.set(ip, a = []);
    while (a.length && t - a[0] > 60000) a.shift();
    if (a.length >= o.tunnelRate) return true;
    a.push(t); return false;
  }
  const relayAdv = s => (relay && relay.running() && s.relay ? { port: relay.port, host: o.relayHost || '' } : null);
  async function tunnelRoute(req, res, send, p, url, ip) {
    const token = String(req.headers['x-tunnel-token'] || '');
    const fail = (code, msg) => send(code, { error: msg });
    if (!TOK_RE.test(token)) return fail(400, 'A tunnel token (header X-Tunnel-Token, 32 hex characters) is required.');
    if (p === '/tunnel/poll' && req.method === 'GET') {
      const sid = url.searchParams.get('sid') || '';
      const s = SID_RE.test(sid) && tunnels.get(sid);
      if (!s || !sameToken(s.token, token)) return fail(404, 'No such tunnel session (or wrong token).');
      const after = Math.max(0, Number.parseInt(url.searchParams.get('after') || '0', 10) || 0);
      const wait = Math.min(25, Math.max(0, Number.parseInt(url.searchParams.get('wait') || '0', 10) || 0));
      const answer = () => { const t = now(); s.joiners = s.joiners.filter(j => t - j.at < 120000); return send(200, { joiners: s.joiners.filter(j => j.n > after).map(j => ({ pid: j.pid, cands: j.cands, n: j.n })), cursor: s.n }); };
      if (!wait || s.n > after) return answer();
      if (s.waiters.size >= 4) return answer();
      const w = { finish: () => { if (w.done) return; w.done = true; clearTimeout(w.timer); s.waiters.delete(w); try { answer(); } catch { /* client gone */ } } };
      w.timer = setTimeout(w.finish, wait * 1000);
      s.waiters.add(w);
      res.on('close', () => { w.done = true; clearTimeout(w.timer); s.waiters.delete(w); });
      return undefined;
    }
    if (p !== '/tunnel/host' && p !== '/tunnel/join') return fail(404, 'Not found.');
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(415, 'Content-Type must be application/json.');
    const b = await readBody(req);
    if (!b || typeof b !== 'object' || Array.isArray(b) || !SID_RE.test(String(b.sid))) return fail(400, 'sid must be 16 hex characters.');
    const s = tunnels.get(b.sid);
    if (req.method === 'DELETE' && p === '/tunnel/host') {
      if (!s || !sameToken(s.token, token)) return fail(404, 'No such tunnel session (or wrong token).');
      tunnels.delete(b.sid); if (relay) relay.remove(b.sid); for (const w of [...s.waiters]) w.finish();
      return send(200, { removed: true });
    }
    if (req.method !== 'POST') return fail(405, 'Method not allowed.');
    if (p === '/tunnel/host') {
      const nat = ['ei', 'sym', 'open', 'unk'].includes(b.nat) ? b.nat : 'unk';
      const cands = cleanCands(b.cands);
      let t = s;
      if (t) { if (!sameToken(t.token, token)) return fail(409, 'That tunnel session id is taken.'); }
      else {
        if (tunnels.size >= o.maxTunnels) return fail(503, 'Too many tunnel sessions.');
        let mine = 0; for (const x of tunnels.values()) if (x.owner === ip) mine++;
        if (mine >= 2) return fail(429, 'At most 2 tunnel sessions per address.');
        t = { sid: b.sid, token, owner: ip, joiners: [], n: 0, waiters: new Set(), relay: false, cands: [], nat: 'unk', seen: 0 };
        tunnels.set(b.sid, t);
      }
      t.cands = cands; t.nat = nat; t.seen = now();
      t.relay = !!(relay && relay.running() && b.relay === true && relay.add(b.sid, Buffer.from(token, 'hex')));
      return send(200, { ok: true, ttl: o.tunnelTtl, relay: relayAdv(t) });
    }
    // join
    if (!s || !sameToken(s.token, token)) return fail(404, 'No such tunnel session (or wrong token).');
    const pid = String(b.pid);
    if (!PID_RE.test(pid) || pid === '00000000') return fail(400, 'pid must be 8 hex characters.');
    const cands = cleanCands(b.cands);
    s.joiners = s.joiners.filter(j => j.pid !== pid);
    if (s.joiners.length >= 16) s.joiners.shift();
    s.joiners.push({ pid, cands, n: ++s.n, at: now() });
    for (const w of [...s.waiters]) w.finish();
    return send(200, { cands: s.cands, nat: s.nat, relay: relayAdv(s) });
  }

  const server = http.createServer(async (req, res) => {
    const send = (code, data, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    };
    try {
      sweep();
      const ip = clientIp(req);
      const url = new URL(req.url, 'http://x'), p = url.pathname.replace(/\/+$/, '') || '/';
      if (p.startsWith('/tunnel') ? tlimited(ip || 'unknown') : limited(ip || 'unknown')) return send(429, { error: 'Too many requests; slow down.' });
      if (!keyOk(req)) return send(403, { error: 'This lobby needs the right room key.' });
      if (p.startsWith('/tunnel')) { if (!o.tunnel) return send(404, { error: 'Not found.' }); return await tunnelRoute(req, res, send, p, url, ip); }
      if (req.method === 'GET' && p === '/') return send(200, 'Defender\'s Forge lobby directory. GET /list, POST /host, DELETE /host, GET /whoami' + (o.tunnel ? ', /tunnel/* (Easy connect' + (relay ? ' with relay' : '') + ')' : '') + '.\n', 'text/plain');
      if (req.method === 'GET' && p === '/whoami') return send(200, { ip });
      if (req.method === 'GET' && p === '/list') { const t = now(); return send(200, { lobbies: [...listings.values()].sort((a, b) => b.seen - a.seen).map(l => view(l, t)), ttl: o.ttl }); }
      if ((req.method === 'POST' || req.method === 'DELETE') && p === '/host') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(415, { error: 'Content-Type must be application/json.' });
        const b = await readBody(req);
        if (req.method === 'DELETE') {
          for (const [k, l] of listings) if (sameToken(l.token, b && b.token) && l.id === b.id) { listings.delete(k); return send(200, { removed: true }); }
          return send(404, { error: 'No such listing (or wrong token).' });
        }
        const priv = isPrivate(ip);
        const c = checkBody(b, ip, priv);
        const k = c.ip + '|' + c.port;
        const old = listings.get(k);
        if (old) {
          if (!sameToken(old.token, b.token)) return send(409, { error: 'That address is already listed by someone else (or your token is missing).' });
          Object.assign(old, c, { seen: now() });
          return send(200, { id: old.id, token: old.token, ip: old.ip, ttl: o.ttl });
        }
        if (listings.size >= o.max) return send(503, { error: 'The lobby is full.' });
        let mine = 0; for (const l of listings.values()) if (l.owner === ip) mine++;
        if (mine >= o.perIp) return send(429, { error: `At most ${o.perIp} listings per address.` });
        const l = { ...c, id: crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(16).toString('hex'), owner: ip, seen: now() };
        listings.set(k, l);
        return send(200, { id: l.id, token: l.token, ip: l.ip, ttl: o.ttl });
      }
      return send(404, { error: 'Not found.' });
    } catch (e) {
      if (e.code === 413) res.on('finish', () => req.destroy());
      send(e.code && Number.isInteger(e.code) ? e.code : 400, { error: e.message });
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000;
  const closeAll = () => { for (const s of tunnels.values()) for (const w of [...s.waiters]) w.finish(); if (relay) relay.stop(); };
  server.on('close', closeAll);
  return {
    server, listings, tunnels, relay, options: o,
    // starts the UDP relay (when enabled) and returns its port
    startRelay: (port, bind) => (relay ? relay.start(port === undefined ? o.relayPort : port, bind || o.relayBind || '127.0.0.1') : Promise.resolve(0)),
    close: () => { closeAll(); server.close(); },
  };
}

module.exports = { createLobby, createRelay, validHost, validPort, parseArgs };

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  const lobby = createLobby(o);
  const { server } = lobby;
  server.listen(o.port, o.bind, async () => {
    console.log(`Lobby directory on http://${o.bind}:${server.address().port}  (listings expire after ${o.ttl}s${o.key ? ', private: room key required' : ''})`);
    if (o.relay) {
      try { const rp = await lobby.startRelay(o.relayPort, o.relayBind || o.bind); console.log(`UDP relay on ${o.relayBind || o.bind}:${rp} (open this UDP port in your firewall / router${o.relayHost ? '; advertised as ' + o.relayHost : '; clients use the lobby URL\'s host name'})`); }
      catch (e) { console.error('The relay could not start: ' + e.message); }
    }
    if (o.bind === '0.0.0.0' || o.bind === '::') console.log('Listening on all interfaces. Put it behind HTTPS (a reverse proxy) before exposing it to the internet; the room key travels in a header.');
  });
}
