'use strict';
/*
 * Easy connect: a UDP tunnel between two tool instances, so a friend can join without port forwarding, accounts or extra programs.
 * Extension module (page: web/play.html, Host and Join tabs; guide: docs/multiplayer.md; lobby side: tools/lobby-server.js).
 *
 *   GET  /api/play/tunnel                 settings, defaults, disclosure text and the live status of the host / join session
 *   POST /api/play/tunnel/settings        {changes:{...}, ack?:true} | {reset:true}   (switching "enabled" on needs ack:true = the user read the disclosure)
 *   POST /api/play/tunnel/test            {}   runs the NAT check once (STUN) without opening a session
 *   POST /api/play/tunnel/host            {action:'start'|'stop', gamePort?}
 *   POST /api/play/tunnel/reply           {code}   host: paste the joiner's reply code (manual mode, no lobby)
 *   POST /api/play/tunnel/join            {action:'start'|'stop', code, allowLobby?, localPort?}
 *
 * How it works (details and honest limits in docs/multiplayer.md)
 *  1. STUN (RFC 5389 binding request) asks a public server which address and port our UDP socket looks like from outside. One socket is used for
 *     STUN, hole punching and data, so the address STUN reports is the one the friend must reach. Two answers from two servers tell whether the NAT
 *     keeps one mapping for all destinations (hole punching likely works) or makes a new one per destination (symmetric, unlikely).
 *  2. The invite carries a random 128 bit secret. Everything on the wire is authenticated with HMAC-SHA256 keys derived from it and carries a
 *     sequence number checked by a replay window, and a direction flag so a packet cannot be reflected back. Nothing unauthenticated is ever answered.
 *  3. The joiner and the host send punch packets to each other's candidate addresses at the same time. Candidates travel through the lobby server
 *     (short lived, in memory) or, with no lobby, by hand: the invite holds the host's candidates and the joiner sends back a short reply code.
 *  4. The host forwards the punched peers to 127.0.0.1:<game port> (one loopback socket per peer); the joiner listens on 127.0.0.1:<local port> only
 *     and forwards to the host. The game then connects to 127.0.0.1:<local port>.
 *  5. If punching fails and the lobby advertises a UDP relay (tools/lobby-server.js --relay), the tunnel falls back to it. The relay only sees
 *     authenticated frames it forwards; it cannot read or forge the game traffic's authentication.
 *
 * Privacy / safety
 *  - the whole feature is OFF until the user switches "Easy connect" on in the page (a disclosure is shown and ack:true is enforced here);
 *  - sockets exist only while a host or join session is open: the tunnel socket (ephemeral UDP port, all interfaces, needed for NAT traversal),
 *    the joiner's proxy (127.0.0.1 only) and one loopback socket per peer. Nothing listens on a fixed public port;
 *  - nothing is written to disk except the settings (data/tunnel.json); addresses of peers and friends are never stored or logged;
 *  - packets are validated (size, magic, MAC, replay window, direction, peer limit, per peer packet and byte rate limits).
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const dns = require('dns');
const dgram = require('dgram');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const fail = (m, extra) => Object.assign(new Error(m), extra);
const now = () => Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------------ constants and wire format
const MAGIC = 0xdf;                                   // first byte of a tunnel frame (STUN starts with 0b00, relay frames with 'D')
const T = { PUNCH: 1, ACK: 2, DATA: 3, PING: 4, PONG: 5, BYE: 6 };
const HDR = 15, MACLEN = 8, OVERHEAD = HDR + MACLEN;  // magic, type, dir, pid(4), seq(8) | payload | mac(8)
const MAX_FRAME = 1200;                               // IPv6-minimum-MTU safe, relay wrapper included stays below 1280
const MAX_PAYLOAD = MAX_FRAME - OVERHEAD;             // largest game datagram the tunnel carries (UE3 packets are about 512 bytes at most)
const RELAY_HDR = 23, RELAY_OVERHEAD = RELAY_HDR + MACLEN; // 'D','R',type, sid(8), pid(4), seq(8) | mac(8) | inner
const STUN_COOKIE = 0x2112a442;

const DISCLOSURE = [
  'Easy connect lets you host or join without port forwarding. While a session is open, this tool does the following in the background:',
  '1. It sends one small UDP packet (a standard STUN request, no personal data) from your PC to the STUN servers listed in Settings and receives your public IP address and port. Those servers see your public IP address. The default list is: stun.l.google.com, stun1.l.google.com and stun.cloudflare.com (run by Google and Cloudflare). You can change the list.',
  '2. It opens a UDP port on your PC (random, not fixed) to exchange packets with your friend and, if needed, with the lobby server\'s relay. Your friend sees your public IP address; if you use a lobby, the lobby server sees it too, together with a short-lived random session id.',
  '3. Nothing is stored on disk apart from these settings, and no address is logged. Everything stops when you close the session or the tool.',
  'Your Windows firewall may ask once whether this program may use the network; allow it for private and public networks only if you want Easy connect to work.',
].join('\n');

// ------------------------------------------------------------------ small helpers
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) {
  let bits = 0, val = 0, out = '';
  for (const byte of buf) { val = (val << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32dec(s) {
  let bits = 0, val = 0;
  const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw fail('That code has a character that cannot be part of a code.');
    val = ((val << 5) | i) & 0xfffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
const clean = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
function validPort(p) { const n = typeof p === 'string' && /^\d{1,5}$/.test(p) ? Number(p) : p; return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null; }
function validHostName(h) {
  if (typeof h !== 'string' || !h || h.length > 253) return null;
  if (net.isIPv4(h)) return h === '0.0.0.0' ? null : h;
  const labels = h.split('.');
  if (labels.some(l => !LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) return null;
  return h.toLowerCase();
}
// "host:port" of a STUN server
function parseServer(s) {
  const m = /^([^:\s]+):(\d{1,5})$/.exec(String(s).trim());
  if (!m) return null;
  const host = validHostName(m[1]), port = validPort(m[2]);
  return host && port ? { host, port } : null;
}
// candidate "a.b.c.d:port" (IPv4 only; the tunnel socket is udp4)
function parseCand(s) {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):(\d{1,5})$/.exec(String(s));
  if (!m || !net.isIPv4(m[1])) return null;
  const port = validPort(m[2]), first = Number(m[1].split('.')[0]);
  if (!port || first === 0 || first >= 224) return null;
  return { ip: m[1], port };
}
const candStr = c => c.ip + ':' + c.port;
function cleanCands(list, max = 4) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) { const c = parseCand(s); if (c && !out.some(o => o.ip === c.ip && o.port === c.port)) out.push(c); if (out.length >= max) break; }
  return out;
}
function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces() || {})) for (const a of list || []) if (!a.internal && (a.family === 'IPv4' || a.family === 4)) out.push(a.address);
  return out;
}
const hrms = () => Number(process.hrtime.bigint()) / 1e6;

// ------------------------------------------------------------------ keys, frames, replay window, rate bucket
function deriveKeys(secret) {
  const h = label => crypto.createHmac('sha256', secret).update('ddf-tunnel-v1/' + label).digest();
  return { key: h('key'), sid: h('sid').subarray(0, 8), token: h('token').subarray(0, 16) };   // key never leaves the two tools; token + sid are shared with the lobby
}
const mac8 = (key, ...parts) => { const h = crypto.createHmac('sha256', key); for (const p of parts) h.update(p); return h.digest().subarray(0, MACLEN); };
function buildFrame(key, type, dir, pid, seq, payload) {
  payload = payload || Buffer.alloc(0);
  const n = HDR + payload.length;
  const b = Buffer.allocUnsafe(n + MACLEN);
  b[0] = MAGIC; b[1] = type; b[2] = dir; b.writeUInt32BE(pid >>> 0, 3); b.writeBigUInt64BE(BigInt(seq), 7);
  payload.copy(b, HDR);
  mac8(key, b.subarray(0, n)).copy(b, n);
  return b;
}
function parseFrame(key, b) {
  if (!Buffer.isBuffer(b) || b.length < OVERHEAD || b.length > MAX_FRAME || b[0] !== MAGIC) return null;
  const n = b.length - MACLEN;
  if (!crypto.timingSafeEqual(mac8(key, b.subarray(0, n)), b.subarray(n))) return null;
  if (b[1] < 1 || b[1] > 6 || b[2] > 1) return null;
  return { type: b[1], dir: b[2], pid: b.readUInt32BE(3), seq: Number(b.readBigUInt64BE(7)), payload: b.subarray(HDR, n) };
}
const seqBase = () => now() * 1024;           // a restarted peer always starts above anything it sent before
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
  constructor(rate, burst) { this.rate = rate; this.burst = burst; this.tokens = burst; this.at = now(); }
  take(n = 1) {
    const t = now();
    this.tokens = Math.min(this.burst, this.tokens + (t - this.at) * this.rate / 1000); this.at = t;
    if (this.tokens < n) return false;
    this.tokens -= n; return true;
  }
}
// relay wrapper (tool <-> lobby relay): 'D','R',type(1 from joiner, 3 from host), sid(8), pid(4), seq(8), mac(8), inner
function relayWrap(token, type, sid, pid, seq, inner) {
  const head = Buffer.allocUnsafe(RELAY_HDR);
  head[0] = 0x44; head[1] = 0x52; head[2] = type; sid.copy(head, 3); head.writeUInt32BE(pid >>> 0, 11); head.writeBigUInt64BE(BigInt(seq), 15);
  inner = inner || Buffer.alloc(0);
  return Buffer.concat([head, mac8(token, head, inner), inner]);
}

// ------------------------------------------------------------------ STUN (RFC 5389 binding request, just what we need)
function stunRequest() {
  const tx = crypto.randomBytes(12), b = Buffer.alloc(20);
  b.writeUInt16BE(0x0001, 0); b.writeUInt16BE(0, 2); b.writeUInt32BE(STUN_COOKIE, 4); tx.copy(b, 8);
  return { buf: b, tx };
}
const looksLikeStun = m => m.length >= 20 && (m[0] & 0xc0) === 0 && m.readUInt32BE(4) === STUN_COOKIE;
// returns {tx:hex, ip, port} for a binding success response, else null
function parseStunResponse(m) {
  if (!looksLikeStun(m) || m.readUInt16BE(0) !== 0x0101) return null;
  const len = m.readUInt16BE(2);
  if (len % 4 || 20 + len > m.length) return null;
  const tx = m.subarray(8, 20).toString('hex');
  let xor = null, plain = null;
  for (let o = 20; o + 4 <= 20 + len;) {
    const type = m.readUInt16BE(o), alen = m.readUInt16BE(o + 2), v = o + 4;
    if (v + alen > 20 + len) return null;
    if ((type === 0x0020 || type === 0x0001) && alen >= 8 && m[v + 1] === 0x01) {      // IPv4 only
      if (type === 0x0020) {
        const port = m.readUInt16BE(v + 2) ^ (STUN_COOKIE >>> 16);
        const ip = [0, 1, 2, 3].map(i => m[v + 4 + i] ^ ((STUN_COOKIE >>> (24 - 8 * i)) & 255)).join('.');
        xor = { ip, port };
      } else plain = { ip: [0, 1, 2, 3].map(i => m[v + 4 + i]).join('.'), port: m.readUInt16BE(v + 2) };
    }
    o = v + alen + ((4 - (alen % 4)) % 4);
  }
  const r = xor || plain;
  return r && r.port > 0 && parseCand(r.ip + ':' + r.port) ? { tx, ...r } : null;
}
// for the test harness' fake STUN server: a success response for the given request that reports `ip:port`
function stunResponse(req, ip, port) {
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(0x0020, 0); attr.writeUInt16BE(8, 2); attr[5] = 1; attr.writeUInt16BE(port ^ (STUN_COOKIE >>> 16), 6);
  ip.split('.').forEach((x, i) => { attr[8 + i] = Number(x) ^ ((STUN_COOKIE >>> (24 - 8 * i)) & 255); });
  const h = Buffer.alloc(20);
  h.writeUInt16BE(0x0101, 0); h.writeUInt16BE(12, 2); h.writeUInt32BE(STUN_COOKIE, 4); req.copy(h, 8, 8, 20);
  return Buffer.concat([h, attr]);
}

// what the mapping behaviour means for a direct connection (we cannot see the filtering behaviour without RFC 5780 servers: said openly in the text)
function natReport(state, results, localPort, localIp) {
  const ok = results.filter(r => r.ip);
  const base = { state, results: results.map(r => ({ server: r.server, ip: r.ip || '', port: r.port || 0, error: r.error || '' })), publicIp: '', publicPort: 0, localPort: localPort || 0, mapping: 'unknown', verdict: 'unknown', text: '' };
  if (state === 'skipped') return { ...base, verdict: 'unavailable', text: 'No STUN server is configured, so the connection type is not known. Only the relay or a manual address can work.' };
  if (!ok.length) return { ...base, state: 'failed', verdict: 'unavailable', text: 'No STUN server answered (offline, blocked by a firewall, or the servers are down). A direct connection cannot be predicted; the lobby relay may still work.' };
  base.publicIp = ok[0].ip; base.publicPort = ok[0].port;
  const mine = localAddresses();
  const open = (localIp ? [localIp] : mine).includes(ok[0].ip) && ok.every(r => r.ip === ok[0].ip && r.port === localPort);
  if (open) return { ...base, mapping: 'none', verdict: 'likely', text: 'Direct connection likely: this PC has a public address (no NAT in between).' };
  if (ok.length < 2) return { ...base, mapping: 'unknown', verdict: 'unknown', text: 'Only one STUN server answered, so the NAT type is unknown. Direct connection is possible but cannot be predicted.' };
  const same = ok.every(r => r.ip === ok[0].ip && r.port === ok[0].port);
  if (same) return { ...base, mapping: 'endpoint-independent', verdict: 'likely', text: 'Direct connection likely: your router keeps one public port for all destinations (endpoint independent mapping). It works unless the other side is strict (symmetric).' };
  return { ...base, mapping: 'symmetric', verdict: 'unlikely', text: 'Direct connection unlikely: your router uses a different public port for each destination (symmetric NAT). The relay (if the lobby offers one) is the way.' };
}
// both sides together; 'maybe' = one side is symmetric
function predict(a, b) {
  const sym = x => x === 'symmetric', unk = x => !x || x === 'unknown';
  if (sym(a) && sym(b)) return { verdict: 'unlikely', text: 'Direct connection unlikely: both routers are symmetric. The relay is needed.' };
  if (unk(a) || unk(b)) return { verdict: 'unknown', text: 'Direct connection cannot be predicted (a NAT type is unknown).' };
  if (sym(a) || sym(b)) return { verdict: 'maybe', text: 'Direct connection uncertain: one router is symmetric; it works only if the other side is not strict.' };
  return { verdict: 'likely', text: 'Direct connection likely.' };
}

// ------------------------------------------------------------------ invite part and reply code
const KEY_RE = /^[A-Z2-7]{26}$/;
function newSecret() { return crypto.randomBytes(16); }
const secretToText = s => b32enc(s).slice(0, 26);
function textToSecret(t) {
  if (typeof t !== 'string' || !KEY_RE.test(t)) throw fail('The tunnel key in the invite is not valid.');
  return b32dec(t).subarray(0, 16);
}
// reply code: version(1) pid(4) n(1) n*(ip4 + port2) mac(6) as base32 groups, prefix DDR1-
function encodeReply(key, pid, cands) {
  const body = Buffer.alloc(6 + cands.length * 6);
  body[0] = 1; body.writeUInt32BE(pid >>> 0, 1); body[5] = cands.length;
  cands.forEach((c, i) => { c.ip.split('.').forEach((x, k) => { body[6 + i * 6 + k] = Number(x); }); body.writeUInt16BE(c.port, 6 + i * 6 + 4); });
  const m = crypto.createHmac('sha256', key).update('reply').update(body).digest().subarray(0, 6);
  return 'DDR1-' + (b32enc(Buffer.concat([body, m])).match(/.{1,5}/g) || []).join('-');
}
function decodeReply(key, code) {
  if (typeof code !== 'string' || code.length > 400) throw fail('Paste the reply code your friend sent.');
  const at = code.toUpperCase().indexOf('DDR1-');
  if (at < 0) throw fail('That is not a reply code (it should start with DDR1-).');
  const s = code.slice(at + 5).split(/\s/)[0].replace(/-/g, '').toUpperCase();
  if (!/^[A-Z2-7]+$/.test(s)) throw fail('The reply code has a character that cannot be part of a code.');
  const raw = b32dec(s);
  if (raw.length < 12) throw fail('The reply code is too short.');
  const n = raw[5];
  const len = 6 + n * 6 + 6;
  if (raw[0] !== 1 || n > 4 || raw.length < len) throw fail('The reply code is damaged. Copy it again, in full.');
  const body = raw.subarray(0, len - 6);
  if (!crypto.timingSafeEqual(crypto.createHmac('sha256', key).update('reply').update(body).digest().subarray(0, 6), raw.subarray(len - 6, len))) throw fail('The reply code does not belong to this session (or is damaged).');
  const cands = [];
  for (let i = 0; i < n; i++) { const o = 6 + i * 6; const c = parseCand(`${raw[o]}.${raw[o + 1]}.${raw[o + 2]}.${raw[o + 3]}:${raw.readUInt16BE(o + 4)}`); if (c) cands.push(c); }
  return { pid: raw.readUInt32BE(1), cands };
}

// ------------------------------------------------------------------ settings
const DEFAULTS = {
  enabled: false,
  stunServers: ['stun.l.google.com:19302', 'stun.cloudflare.com:3478', 'stun1.l.google.com:19302'],
  gamePort: 7777, localPort: 17777, maxPeers: 8, relayAllowed: true,
  keepaliveMs: 8000, punchTimeoutMs: 15000, peerTimeoutMs: 30000, stunTimeoutMs: 2000,
  shareLocalAddresses: false, publishKey: false, maxPps: 600,
};
const SETTING_INFO = {
  enabled: 'Easy connect: host or join without port forwarding. Off until you switch it on (a disclosure is shown first).',
  stunServers: 'STUN servers (host:port, up to 5, one per line). They only see your public IP address and port. Two different ones are needed to judge your router.',
  gamePort: 'UDP port the game listens on while you host (7777). Verified against the real game on 2026-12-15: while hosting, with the join helper net driver setting on ip (the default), the game binds UDP 0.0.0.0:7777, and a second game joined through this tunnel and played. The tunnel forwards friends to 127.0.0.1 on this port.',
  localPort: 'Port on 127.0.0.1 where the tunnel listens while you join; the game connects to it. 0 picks a free one.',
  maxPeers: 'How many friends may be connected to your game through the tunnel at once (1 to 16).',
  relayAllowed: 'Use the lobby server\'s relay when a direct connection cannot be made (higher latency).',
  keepaliveMs: 'Milliseconds between keepalive pings (500 to 60000). Keeps the router\'s hole open and measures latency.',
  punchTimeoutMs: 'How long to try for a direct connection before giving up (1000 to 120000 ms).',
  peerTimeoutMs: 'A silent peer is dropped after this many ms (1000 to 300000).',
  stunTimeoutMs: 'How long to wait for each STUN server (200 to 10000 ms).',
  shareLocalAddresses: 'Also offer your local network address (for friends on the same network). Off: only your public address is shared.',
  publishKey: 'When you list your game on a lobby, also publish the tunnel key, so anyone who sees the listing can connect through the tunnel. Off: friends need your invite code.',
  maxPps: 'Packets per second allowed per friend in each direction (50 to 5000).',
};
function checkSetting(key, v) {
  const int = (lo, hi) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; if (!Number.isInteger(n) || n < lo || n > hi) throw fail(`${key} must be a whole number from ${lo} to ${hi}.`); return n; };
  const bool = () => { if (typeof v !== 'boolean') throw fail(key + ' must be true or false.'); return v; };
  switch (key) {
    case 'enabled': case 'relayAllowed': case 'shareLocalAddresses': case 'publishKey': return bool();
    case 'stunServers': {
      if (!Array.isArray(v) || v.length > 5) throw fail('Give up to 5 STUN servers.');
      const out = v.map(s => { const p = parseServer(s); if (!p) throw fail('"' + clean(s, 60) + '" is not a STUN server. Use host:port, for example stun.example.com:3478.'); return p.host + ':' + p.port; });
      return [...new Set(out)];
    }
    case 'gamePort': return int(1, 65535);
    case 'localPort': return int(0, 65535);
    case 'maxPeers': return int(1, 16);
    case 'keepaliveMs': return int(500, 60000);
    case 'punchTimeoutMs': return int(1000, 120000);
    case 'peerTimeoutMs': return int(1000, 300000);
    case 'stunTimeoutMs': return int(200, 10000);
    case 'maxPps': return int(50, 5000);
    default: throw fail('Unknown setting ' + clean(key, 40) + '.');
  }
}

// ------------------------------------------------------------------ signalling client (HTTP to the lobby server)
function jsonReq(urlStr, { method = 'GET', body, key, token, timeout = 5000, signal } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { return reject(fail('Bad lobby URL.')); }
    const mod = u.protocol === 'https:' ? https : http;
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { Accept: 'application/json', 'User-Agent': 'defenders-forge-tunnel' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    if (key) headers['X-Room-Key'] = key;
    if (token) headers['X-Tunnel-Token'] = token;
    const req = mod.request(u, { method, headers, timeout, signal }, res => {
      let size = 0; const chunks = [];
      res.on('data', c => { size += c.length; if (size > 64 * 1024) req.destroy(fail('The lobby answer is too large.')); else chunks.push(c); });
      res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not json */ } resolve({ status: res.statusCode, json: j }); });
    });
    req.on('timeout', () => req.destroy(fail('The lobby did not answer in time.')));
    const deadline = setTimeout(() => req.destroy(fail('The lobby took too long to answer.')), timeout * 2 + 30000);
    if (deadline.unref) deadline.unref();
    req.on('close', () => clearTimeout(deadline));
    req.on('error', e => reject(e.name === 'AbortError' ? fail('aborted') : fail(clean(e.message, 160) || 'Could not reach the lobby.')));
    if (data) req.write(data);
    req.end();
  });
}
const joinUrl = (base, p) => base.replace(/\/+$/, '') + p;

// ------------------------------------------------------------------ shared session base: one UDP socket for STUN, punching and data
class Endpoint extends EventEmitter {
  constructor(deps, cfg) {
    super();
    this.deps = deps; this.cfg = cfg;
    this.sock = null; this.closed = false; this.timers = new Set();
    this.stunWait = new Map(); this.nat = null; this.localIp = null; this.localPort = 0;
    this.stats = { bytesIn: 0, bytesOut: 0, pktsIn: 0, pktsOut: 0, dropped: { badFrame: 0, replay: 0, oversize: 0, rate: 0, full: 0, notConnected: 0, wrongDir: 0 } };
    this.error = '';
  }
  async openSocket() {
    const sock = this.deps.socketFactory();
    this.sock = sock;
    sock.on('message', (m, r) => { try { this._onMessage(m, r); } catch { /* a hostile packet must never stop the tunnel */ } });
    sock.on('error', e => { this.error = 'Socket error: ' + clean(e.message, 120); });
    await new Promise((resolve, reject) => {
      const onErr = e => reject(e);
      sock.once('error', onErr);
      sock.bind(0, this.deps.bindAddress, () => { sock.removeListener('error', onErr); resolve(); });
    });
    if (sock.unref) sock.unref();
    const a = sock.address();
    this.localPort = a.port; this.localIp = a.address && a.address !== '0.0.0.0' ? a.address : null;
  }
  every(ms, fn) { const t = setInterval(() => { if (!this.closed) { try { fn(); } catch { /* keep running */ } } }, ms); if (t.unref) t.unref(); this.timers.add(t); return t; }
  rawSend(buf, ip, port) {
    if (this.closed || !this.sock) return;
    try { this.sock.send(buf, port, ip, () => {}); } catch { /* socket gone */ }
  }
  _onMessage(m, r) {
    if (this.closed) return;
    if (m[0] === MAGIC) return this.onTunnel(m, r);
    if (m[0] === 0x44 && m[1] === 0x52) return this.onRelay(m, r);
    if (looksLikeStun(m)) return this._onStun(m, r);
  }
  onTunnel() { /* subclass */ }
  onRelay() { /* subclass */ }
  // ---- STUN
  async _resolve(server) {
    const s = parseServer(server);
    if (!s) throw fail('bad STUN server');
    if (net.isIPv4(s.host)) return { ip: s.host, port: s.port };
    const r = await dns.promises.lookup(s.host, { family: 4 });
    return { ip: r.address, port: s.port };
  }
  async stun(server) {
    const dst = await this._resolve(server);
    const { buf, tx } = stunRequest();
    const id = tx.toString('hex');
    return new Promise((resolve, reject) => {
      const done = (fn, v) => { clearTimeout(t1); clearTimeout(t2); this.stunWait.delete(id); fn(v); };
      const t1 = setTimeout(() => this.rawSend(buf, dst.ip, dst.port), Math.min(500, this.cfg.stunTimeoutMs / 2)); // one retransmission
      const t2 = setTimeout(() => done(reject, fail('no answer')), this.cfg.stunTimeoutMs);
      this.stunWait.set(id, { dst, resolve: v => done(resolve, v), reject: e => done(reject, e) });
      this.rawSend(buf, dst.ip, dst.port);
    });
  }
  _onStun(m, r) {
    const p = parseStunResponse(m);
    if (!p) return;
    const w = this.stunWait.get(p.tx);
    if (!w || r.address !== w.dst.ip || r.port !== w.dst.port) return;    // only the server we asked, only an answer we are waiting for
    w.resolve({ ip: p.ip, port: p.port });
  }
  async detectNat() {
    const servers = (this.cfg.stunServers || []).slice(0, 4);
    if (!servers.length) return (this.nat = natReport('skipped', [], this.localPort, this.localIp));
    const results = await Promise.all(servers.map(s => this.stun(s).then(r => ({ server: s, ...r }), e => ({ server: s, error: e.message }))));
    return (this.nat = natReport('detected', results, this.localPort, this.localIp));
  }
  candidates() {
    const out = [];
    if (this.nat && this.nat.publicIp) out.push({ ip: this.nat.publicIp, port: this.nat.publicPort });
    if (this.cfg.shareLocalAddresses) for (const ip of (this.localIp ? [this.localIp] : localAddresses())) if (!out.some(c => c.ip === ip && c.port === this.localPort)) out.push({ ip, port: this.localPort });
    return out.slice(0, 4);
  }
  close(delayMs = 0) {
    if (this.closed) return;
    this.closed = true;
    for (const t of this.timers) clearInterval(t);
    this.timers.clear();
    for (const w of [...this.stunWait.values()]) { try { w.reject(fail('closed')); } catch { /* ignore */ } }
    this.stunWait.clear();
    const sock = this.sock;
    const shut = () => { try { sock && sock.close(); } catch { /* already closed */ } };
    if (delayMs > 0) { const t = setTimeout(shut, delayMs); if (t.unref) t.unref(); } else shut();   // a short delay lets the last BYE frames leave
  }
}

// ------------------------------------------------------------------ host session
class HostSession extends Endpoint {
  constructor(deps, cfg) {
    super(deps, cfg);
    this.secret = newSecret(); this.keys = deriveKeys(this.secret);
    this.sid = this.keys.sid.toString('hex'); this.token = this.keys.token.toString('hex');
    this.state = 'starting'; this.peers = new Map(); this.pending = new Map();
    this.signal = { url: '', ok: false, error: '', at: 0, relay: null };
    this.relay = null; this.relayAt = 0; this.relayOk = false; this.relaySeq = seqBase(); this.seqc = seqBase();   // one sequence counter for every frame the host sends: a punch sent before the peer exists and the frames after it can never collide
    this.cursor = 0; this.abort = new AbortController(); this.startedAt = now(); this.floors = new Map();   // pid -> highest sequence of a dropped peer
  }
  async start() {
    try {
      await this.openSocket();
      this.state = 'detecting';
      await this.detectNat();
      this.state = 'ready';
    } catch (e) { this.error = clean(e.message, 160); this.state = 'error'; this.close(); throw e; }
    this.every(250, () => this.tick());
    this.every(10000, () => this.register().catch(() => {}));
    this.every(120000, () => this.refreshStun().catch(() => {}));
    await this.register().catch(() => {});        // so the first invite already names the lobby and relay
    if (this.closed) return this;
    this.pollLoop();
    return this;
  }
  async refreshStun() {
    const s = (this.cfg.stunServers || [])[0];
    if (!s) return;
    const r = await this.stun(s).catch(() => null);
    if (r && this.nat && r.port && (r.ip !== this.nat.publicIp || r.port !== this.nat.publicPort) && this.nat.mapping !== 'symmetric') { this.nat.publicIp = r.ip; this.nat.publicPort = r.port; this.register().catch(() => {}); }
  }
  invitePart() {
    return { k: secretToText(this.secret), e: this.candidates().map(candStr), l: this.signal.ok ? this.signal.url : '', r: !!(this.signal.ok && this.signal.relay) };
  }
  listingPart(publishKey) { return { easy: true, tk: publishKey ? secretToText(this.secret) : undefined }; }
  // ---- lobby signalling
  lobbies() { try { return this.deps.getLobby() || { urls: [], key: '' }; } catch { return { urls: [], key: '' }; } }
  async register() {
    if (this.closed) return;
    const lob = this.lobbies();
    const body = { sid: this.sid, cands: this.candidates().map(candStr), nat: this.nat ? ({ 'endpoint-independent': 'ei', symmetric: 'sym', none: 'open' }[this.nat.mapping] || 'unk') : 'unk', relay: !!this.cfg.relayAllowed };
    const urls = this.signal.ok ? [this.signal.url, ...lob.urls.filter(u => u !== this.signal.url)] : lob.urls;
    for (const url of urls) {
      try {
        const r = await jsonReq(joinUrl(url, '/tunnel/host'), { method: 'POST', body, key: lob.key, token: this.token, timeout: 4000, signal: this.abort.signal });
        if (r.status === 200 && r.json && r.json.ok) {
          if (this.signal.url !== url) this.cursor = 0;
          this.signal = { url, ok: true, error: '', at: now(), relay: this.cfg.relayAllowed && r.json.relay && validPort(r.json.relay.port) ? { host: typeof r.json.relay.host === 'string' ? r.json.relay.host : '', port: validPort(r.json.relay.port) } : null };
          if (this.signal.relay) await this.setupRelay(url).catch(() => {});
          return;
        }
        this.signal.error = (r.json && r.json.error) ? clean(r.json.error, 120) : 'The lobby answered ' + r.status + (r.status === 404 ? ' (an older lobby server without Easy connect?)' : '') + '.';
      } catch (e) { this.signal.error = e.message; }
    }
    if (urls.length) { this.signal.ok = false; this.signal.at = now(); } else this.signal.error = '';
  }
  async setupRelay(baseUrl) {
    if (this.relay) return;
    const adv = this.signal.relay;
    const host = adv.host && validHostName(adv.host) ? adv.host : new URL(baseUrl).hostname;
    const ip = net.isIPv4(host) ? host : (await dns.promises.lookup(host, { family: 4 })).address;
    this.relay = { ip, port: adv.port };
    this.sendRelayHello();
  }
  sendRelayHello() {
    if (!this.relay) return;
    this.rawSend(relayWrap(this.keys.token, 3, this.keys.sid, 0, this.relaySeq++, Buffer.alloc(0)), this.relay.ip, this.relay.port);
    this.relayAt = now();
  }
  async pollLoop() {
    while (!this.closed) {
      if (!this.signal.ok) { await sleep(1500); continue; }
      try {
        const lob = this.lobbies();
        const r = await jsonReq(joinUrl(this.signal.url, `/tunnel/poll?sid=${this.sid}&after=${this.cursor}&wait=20`), { key: lob.key, token: this.token, timeout: 30000, signal: this.abort.signal });
        if (this.closed) return;
        if (r.status !== 200 || !r.json) { if (r.status === 404) this.signal.ok = false; await sleep(1500); continue; }
        if (Number.isInteger(r.json.cursor)) this.cursor = r.json.cursor;
        for (const j of Array.isArray(r.json.joiners) ? r.json.joiners.slice(0, 16) : []) {
          if (typeof j.pid !== 'string' || !/^[0-9a-f]{8}$/.test(j.pid)) continue;
          this.expect(parseInt(j.pid, 16), cleanCands(j.cands));
        }
      } catch (e) { if (this.closed) return; await sleep(2000); }
    }
  }
  // a joiner announced itself: punch toward it right away
  expect(pid, cands) {
    if (!pid || !cands.length || this.peers.has(pid)) return;
    if (this.peers.size + this.pending.size >= this.cfg.maxPeers) { this.stats.dropped.full++; return; }   // a full host must not punch either: the joiner would think it is in
    this.pending.set(pid, { cands, until: now() + this.cfg.punchTimeoutMs, next: 0 });
  }
  acceptReply(code) {
    const r = decodeReply(this.keys.key, code);
    if (!r.cands.length) throw fail('The reply code holds no address.');
    this.expect(r.pid, r.cands);
    return { pid: r.pid.toString(16).padStart(8, '0') };
  }
  // ---- peers
  newPeer(pid) {
    if (this.peers.size >= this.cfg.maxPeers) { this.stats.dropped.full++; return null; }
    const loop = dgram.createSocket('udp4');
    const p = { pid, addr: null, lastDirect: 0, lastRelay: 0, replay: new ReplayWindow(256, this.floors.has(pid) ? this.floors.get(pid) : -1), seq: 0, loop, lastSeen: now(), created: now(), rtt: null, nextPing: now() + 300, bytesIn: 0, bytesOut: 0, pktsIn: 0, pktsOut: 0, inB: new Bucket(this.cfg.maxPps, this.cfg.maxPps), outB: new Bucket(this.cfg.maxPps, this.cfg.maxPps) };
    loop.on('error', () => this.dropPeer(p, false));
    loop.on('message', (m, r) => {
      if (r.address !== '127.0.0.1' || r.port !== this.cfg.gamePort) return;               // only the game answers through this socket
      if (m.length > MAX_PAYLOAD) { this.stats.dropped.oversize++; return; }
      if (!p.outB.take()) { this.stats.dropped.rate++; return; }
      p.bytesOut += m.length; p.pktsOut++; this.stats.bytesOut += m.length; this.stats.pktsOut++;
      this.sendPeer(p, T.DATA, m);
    });
    loop.bind(0, '127.0.0.1');
    if (loop.unref) loop.unref();
    this.peers.set(pid, p); this.pending.delete(pid);
    return p;
  }
  dropPeer(p, bye = true) {
    if (!this.peers.delete(p.pid)) return;
    this.floors.delete(p.pid); this.floors.set(p.pid, Math.max(p.replay.max, p.replay.floor));
    if (this.floors.size > 256) this.floors.delete(this.floors.keys().next().value);
    if (bye) this.sendPeer(p, T.BYE, Buffer.alloc(0));
    try { p.loop.close(); } catch { /* ignore */ }
  }
  route(p) {
    const t = now(), fresh = Math.max(3 * this.cfg.keepaliveMs, 3000);
    if (p.addr && t - p.lastDirect < fresh) return 'direct';
    if (this.relay && t - p.lastRelay < this.cfg.peerTimeoutMs) return 'relay';
    return p.addr ? 'direct' : null;
  }
  sendPeer(p, type, payload) {
    const via = this.route(p);
    if (!via) return;
    const f = buildFrame(this.keys.key, type, 1, p.pid, this.seqc++, payload);
    if (via === 'direct') this.rawSend(f, p.addr.ip, p.addr.port);
    else this.rawSend(relayWrap(this.keys.token, 3, this.keys.sid, p.pid, this.relaySeq++, f), this.relay.ip, this.relay.port);
  }
  onTunnel(m, r) { this.handleFrame(m, { ip: r.address, port: r.port }, 'direct'); }
  onRelay(m, r) {
    if (!this.relay || r.address !== this.relay.ip || r.port !== this.relay.port) return;  // relay frames only from the relay we registered with
    if (m[2] === 4) { if (m.length >= 11 && m.subarray(3, 11).equals(this.keys.sid)) this.relayOk = true; return; }
    if (m[2] !== 2 || m.length < 7 + OVERHEAD) return;
    const pid = m.readUInt32BE(3);
    this.handleFrame(m.subarray(7), null, 'relay', pid);
  }
  handleFrame(buf, addr, via, wrapPid) {
    const f = parseFrame(this.keys.key, buf);
    if (!f) { this.stats.dropped.badFrame++; return; }
    if (f.dir !== 0) { this.stats.dropped.wrongDir++; return; }            // a reflected copy of our own packet
    if (wrapPid !== undefined && wrapPid !== f.pid) { this.stats.dropped.badFrame++; return; }
    let p = this.peers.get(f.pid);
    if (!p) {
      if (f.type !== T.PUNCH && f.type !== T.PING) return;                  // only a punch or ping creates a peer
      if (f.pid === 0) return;
      if (this.floors.has(f.pid) && f.seq <= this.floors.get(f.pid)) { this.stats.dropped.replay++; return; }   // an old captured packet of a peer that left: no slot, no socket, no answer
      p = this.newPeer(f.pid);
      if (!p) return;
    }
    if (!p.replay.accept(f.seq)) { this.stats.dropped.replay++; return; }
    const t = now();
    p.lastSeen = t; p.pktsIn++;
    if (via === 'direct') { p.addr = addr; p.lastDirect = t; } else p.lastRelay = t;
    // answer on the route the packet came by
    const reply = (type, payload) => {
      const out = buildFrame(this.keys.key, type, 1, p.pid, this.seqc++, payload);
      if (via === 'direct') this.rawSend(out, addr.ip, addr.port);
      else if (this.relay) this.rawSend(relayWrap(this.keys.token, 3, this.keys.sid, p.pid, this.relaySeq++, out), this.relay.ip, this.relay.port);
    };
    switch (f.type) {
      case T.PUNCH: reply(T.ACK, Buffer.alloc(0)); break;
      case T.PING: reply(T.PONG, f.payload.subarray(0, 16)); break;
      case T.PONG: if (f.payload.length >= 8) { const rtt = hrms() - f.payload.readDoubleBE(0); if (rtt >= 0 && rtt < 60000) p.rtt = p.rtt === null ? rtt : p.rtt * 0.7 + rtt * 0.3; } break;
      case T.DATA:
        if (f.payload.length > MAX_PAYLOAD || !f.payload.length) { this.stats.dropped.oversize++; break; }
        if (!p.inB.take()) { this.stats.dropped.rate++; break; }
        p.bytesIn += f.payload.length; this.stats.bytesIn += f.payload.length; this.stats.pktsIn++;
        try { p.loop.send(f.payload, this.cfg.gamePort, '127.0.0.1', () => {}); } catch { /* peer socket closing */ }
        break;
      case T.BYE: this.dropPeer(p, false); break;
      default: break;
    }
  }
  tick() {
    const t = now();
    for (const [pid, q] of this.pending) {        // punch toward announced joiners until they answer or the time is up
      if (t > q.until) { this.pending.delete(pid); continue; }
      if (t < q.next) continue;
      q.next = t + (t - (q.until - this.cfg.punchTimeoutMs) < 3000 ? 250 : 600);
      const f = buildFrame(this.keys.key, T.PUNCH, 1, pid, this.seqc++, Buffer.alloc(0));
      for (const c of q.cands) this.rawSend(f, c.ip, c.port);
    }
    for (const p of [...this.peers.values()]) {
      if (t - p.lastSeen > this.cfg.peerTimeoutMs) { this.dropPeer(p, false); continue; }
      if (t >= p.nextPing) { p.nextPing = t + this.cfg.keepaliveMs; const b = Buffer.alloc(8); b.writeDoubleBE(hrms(), 0); this.sendPeer(p, T.PING, b); }
    }
    if (this.relay && t - this.relayAt >= Math.min(5000, this.cfg.keepaliveMs)) this.sendRelayHello();
  }
  status() {
    const t = now();
    return {
      role: 'host', active: !this.closed, state: this.state, error: this.error, gamePort: this.cfg.gamePort, startedAt: this.startedAt, sid: this.sid,
      nat: this.nat, candidates: this.candidates().map(candStr), maxPeers: this.cfg.maxPeers,
      signal: { url: this.signal.url, ok: this.signal.ok, error: this.signal.error, relayAdvertised: !!this.signal.relay, relayReady: this.relayOk, at: this.signal.at },
      peers: [...this.peers.values()].map(p => ({ id: p.pid.toString(16).padStart(8, '0'), via: this.route(p) || 'none', rttMs: p.rtt === null ? null : Math.round(p.rtt * 10) / 10, bytesIn: p.bytesIn, bytesOut: p.bytesOut, idleMs: t - p.lastSeen })),
      waiting: this.pending.size, bytesIn: this.stats.bytesIn, bytesOut: this.stats.bytesOut, pktsIn: this.stats.pktsIn, pktsOut: this.stats.pktsOut, dropped: { ...this.stats.dropped },
    };
  }
  close() {
    if (this.closed) return;
    for (const p of [...this.peers.values()]) this.dropPeer(p, true);
    const lob = this.lobbies();
    if (this.signal.ok && this.signal.url) jsonReq(joinUrl(this.signal.url, '/tunnel/host'), { method: 'DELETE', body: { sid: this.sid }, key: lob.key, token: this.token, timeout: 1500 }).catch(() => {});
    this.abort.abort();
    this.state = 'stopped';
    this.pending.clear();
    super.close(30);
  }
}

// ------------------------------------------------------------------ join session
class JoinSession extends Endpoint {
  constructor(deps, cfg, invite) {
    super(deps, cfg);
    this.secret = textToSecret(invite.k); this.keys = deriveKeys(this.secret);
    this.sid = this.keys.sid.toString('hex'); this.token = this.keys.token.toString('hex');
    this.pid = crypto.randomBytes(4).readUInt32BE(0) || 1;
    this.invite = invite; this.state = 'starting'; this.hostCands = cleanCands(invite.e); this.hostNat = 'unknown';
    this.signal = { url: '', ok: false, error: '' }; this.relay = null; this.relayStage = false; this.relayAdv = null;
    this.proxy = null; this.gameAddr = null; this.localProxyPort = 0;
    this.replay = new ReplayWindow(); this.seq = seqBase(); this.relaySeq = seqBase();
    this.lastSeen = 0; this.lastDirect = 0; this.lastRelay = 0; this.directAddr = null; this.rtt = null; this.nextPing = 0; this.nextProbe = 0; this.nextDirectProbe = 0;
    this.connectedAt = 0; this.startedAt = now(); this.deadline = 0; this.mode = 'lobby'; this.reply = ''; this.everConnected = false;
    this.outB = new Bucket(cfg.maxPps, cfg.maxPps); this.inB = new Bucket(cfg.maxPps, cfg.maxPps);
    this.prediction = predict('unknown', 'unknown');
  }
  async start(allowInviteLobby) {
    try {
      await this.openProxy();
      this.state = 'detecting';
      await this.openSocket();
      this.every(250, () => this.tick());
      this._run(allowInviteLobby).catch(e => { if (!this.closed) { this.error = clean(e.message, 160); this.state = 'failed'; } });
    } catch (e) { this.error = clean(e.message, 160); this.state = 'error'; this.close(); throw e; }
    return this;
  }
  async openProxy() {
    const sock = dgram.createSocket('udp4');
    const bindTo = port => new Promise((resolve, reject) => { const onErr = e => reject(e); sock.once('error', onErr); sock.bind(port, '127.0.0.1', () => { sock.removeListener('error', onErr); resolve(); }); });
    this.proxy = sock;
    try { await bindTo(this.cfg.localPort); }
    catch (e) {
      if (e.code !== 'EADDRINUSE' || !this.cfg.localPort) throw e;
      this.portNote = `Port ${this.cfg.localPort} was busy, a free one was used instead.`;
      await bindTo(0);
    }
    sock.on('error', () => {});
    sock.on('message', (m, r) => this.onGame(m, r));
    if (sock.unref) sock.unref();
    this.localProxyPort = sock.address().port;
  }
  async _run(allowInviteLobby) {
    await this.detectNat();
    if (this.closed) return;
    const own = this.candidates();
    // signalling: configured lobbies, plus the lobby named in the invite only if the user allowed it
    const lob = this.deps.getLobby() || { urls: [], key: '' };
    const urls = [...lob.urls];
    if (allowInviteLobby && this.invite.l && !urls.includes(this.invite.l)) urls.push(this.invite.l);
    this.state = 'signalling';
    for (const url of urls) {
      try {
        const r = await jsonReq(joinUrl(url, '/tunnel/join'), { method: 'POST', body: { sid: this.sid, pid: this.pid.toString(16).padStart(8, '0'), cands: own.map(candStr) }, key: lob.key, token: this.token, timeout: 4000 });
        if (r.status === 200 && r.json) {
          this.signal = { url, ok: true, error: '' };
          for (const c of cleanCands(r.json.cands)) if (!this.hostCands.some(h => h.ip === c.ip && h.port === c.port)) this.hostCands.push(c);
          this.hostNat = { ei: 'endpoint-independent', sym: 'symmetric', open: 'none' }[r.json.nat] || 'unknown';
          if (this.cfg.relayAllowed && r.json.relay && validPort(r.json.relay.port)) {
            const host = r.json.relay.host && validHostName(r.json.relay.host) ? r.json.relay.host : new URL(url).hostname;
            const ip = net.isIPv4(host) ? host : (await dns.promises.lookup(host, { family: 4 })).address;
            this.relay = { ip, port: validPort(r.json.relay.port) };
          }
          break;
        }
        this.signal.error = r.json && r.json.error ? clean(r.json.error, 120) : 'The lobby answered ' + r.status + '.';
      } catch (e) { this.signal.error = e.message; }
    }
    if (this.closed) return;
    this.prediction = predict(this.nat && this.nat.mapping, this.hostNat);
    this.mode = this.signal.ok ? 'lobby' : 'manual';
    if (this.mode === 'manual') this.reply = encodeReply(this.keys.key, this.pid, own);
    const t = now();
    this.punchStart = t;
    this.deadline = t + (this.mode === 'manual' ? Math.max(this.cfg.punchTimeoutMs, 180000) : this.cfg.punchTimeoutMs);
    this.relayAt = this.relay ? t + Math.min(5000, Math.floor(this.cfg.punchTimeoutMs / 2)) : 0;
    this.state = 'punching';
    if (!this.hostCands.length && !this.relay) { this.error = 'The host sent no address and no relay is available. Ask for a new invite code.'; this.state = 'failed'; }
  }
  // ---- sending
  sendFrame(type, payload) {
    const f = buildFrame(this.keys.key, type, 0, this.pid, this.seq++, payload);
    const direct = this.directAddr && now() - this.lastDirect < Math.max(3 * this.cfg.keepaliveMs, 3000);
    if (direct) this.rawSend(f, this.directAddr.ip, this.directAddr.port);
    else if (this.relay && this.relayStage) this.rawSend(relayWrap(this.keys.token, 1, this.keys.sid, this.pid, this.relaySeq++, f), this.relay.ip, this.relay.port);
    else if (this.directAddr) this.rawSend(f, this.directAddr.ip, this.directAddr.port);
    return f;
  }
  probe() {
    const f = buildFrame(this.keys.key, T.PUNCH, 0, this.pid, this.seq++, Buffer.alloc(0));
    if (!this.relayOnly()) {
      const to = this.hostCands.slice();
      if (this.directAddr && !to.some(c => c.ip === this.directAddr.ip && c.port === this.directAddr.port)) to.push(this.directAddr);   // learned from a host punch
      for (const c of to) this.rawSend(f, c.ip, c.port);
    }
    if (this.relay && this.relayStage) this.rawSend(relayWrap(this.keys.token, 1, this.keys.sid, this.pid, this.relaySeq++, f), this.relay.ip, this.relay.port);
  }
  relayOnly() { return this.state === 'connected' && !(this.directAddr && now() - this.lastDirect < 3 * this.cfg.keepaliveMs); }
  tick() {
    const t = now();
    if (this.state === 'punching' || this.state === 'reconnecting') {
      if (this.relay && !this.relayStage && t >= this.relayAt) this.relayStage = true;
      if (t >= this.nextProbe) { this.nextProbe = t + (t - this.punchStart < 3000 ? 250 : 600); this.probe(); }
      if (this.deadline && t > this.deadline) {
        this.state = 'failed';
        this.error = this.relay ? 'No connection could be made, directly or through the relay.' : 'No direct connection could be made' + (this.nat && this.nat.mapping === 'symmetric' ? ' (your router is symmetric)' : '') + ' and no relay is available.' + (this.mode === 'manual' ? ' The host did not enter your reply code in time.' : '');
      }
    } else if (this.state === 'connected') {
      if (t >= this.nextPing) { this.nextPing = t + this.cfg.keepaliveMs; const b = Buffer.alloc(8); b.writeDoubleBE(hrms(), 0); this.sendFrame(T.PING, b); }
      if (this.relayStage && t >= this.nextDirectProbe) {        // while relayed, keep knocking: a direct path is preferred as soon as it opens
        this.nextDirectProbe = t + 2000;
        const f = buildFrame(this.keys.key, T.PUNCH, 0, this.pid, this.seq++, Buffer.alloc(0));
        for (const c of this.hostCands) this.rawSend(f, c.ip, c.port);
      }
      if (t - this.lastSeen > this.cfg.peerTimeoutMs) { this.state = 'reconnecting'; this.deadline = t + this.cfg.punchTimeoutMs; this.punchStart = t; this.relayStage = !!this.relay; this.error = ''; }
    }
  }
  // ---- receiving
  onTunnel(m, r) { this.handleFrame(m, { ip: r.address, port: r.port }, r.address === (this.relay && this.relay.ip) && r.port === (this.relay && this.relay.port) ? 'relay' : 'direct'); }
  onRelay() { /* relay acks are for hosts only */ }
  handleFrame(buf, addr, via) {
    const f = parseFrame(this.keys.key, buf);
    if (!f) { this.stats.dropped.badFrame++; return; }
    if (f.dir !== 1 || f.pid !== this.pid) { this.stats.dropped.wrongDir++; return; }
    if (!this.replay.accept(f.seq)) { this.stats.dropped.replay++; return; }
    const t = now();
    this.lastSeen = t;
    if (via === 'direct') { this.directAddr = addr; this.lastDirect = t; } else this.lastRelay = t;
    // a punch from the host only proves that the path host -> us is open; we count as connected once the host has answered something of ours
    if (f.type !== T.PUNCH && f.type !== T.BYE && (this.state === 'punching' || this.state === 'reconnecting' || this.state === 'failed')) {
      this.state = 'connected'; this.connectedAt = t; this.nextPing = t; this.error = ''; this.everConnected = true;
    }
    switch (f.type) {
      case T.PUNCH: if (via === 'direct' && this.state !== 'connected') this.rawSend(buildFrame(this.keys.key, T.PUNCH, 0, this.pid, this.seq++, Buffer.alloc(0)), addr.ip, addr.port); break;
      case T.PING: this.sendFrame(T.PONG, f.payload.subarray(0, 16)); break;
      case T.PONG: if (f.payload.length >= 8) { const rtt = hrms() - f.payload.readDoubleBE(0); if (rtt >= 0 && rtt < 60000) this.rtt = this.rtt === null ? rtt : this.rtt * 0.7 + rtt * 0.3; } break;
      case T.DATA:
        if (!f.payload.length || f.payload.length > MAX_PAYLOAD) { this.stats.dropped.oversize++; break; }
        if (!this.inB.take()) { this.stats.dropped.rate++; break; }
        if (this.gameAddr) { this.stats.bytesIn += f.payload.length; this.stats.pktsIn++; try { this.proxy.send(f.payload, this.gameAddr.port, '127.0.0.1', () => {}); } catch { /* closing */ } }
        break;
      case T.BYE: this.state = 'reconnecting'; this.deadline = t + this.cfg.punchTimeoutMs; this.punchStart = t; this.lastSeen = 0; break;
      default: break;
    }
  }
  onGame(m, r) {
    if (r.address !== '127.0.0.1') return;
    this.gameAddr = { port: r.port };
    if (this.state !== 'connected') { this.stats.dropped.notConnected++; return; }
    if (m.length > MAX_PAYLOAD) { this.stats.dropped.oversize++; return; }
    if (!this.outB.take()) { this.stats.dropped.rate++; return; }
    this.stats.bytesOut += m.length; this.stats.pktsOut++;
    this.sendFrame(T.DATA, m);
  }
  currentRoute() {
    if (this.state !== 'connected') return null;
    return this.directAddr && now() - this.lastDirect < Math.max(3 * this.cfg.keepaliveMs, 3000) ? 'direct' : 'relay';
  }
  status() {
    return {
      role: 'join', active: !this.closed, state: this.state, error: this.error, mode: this.mode, localPort: this.localProxyPort, portNote: this.portNote || '',
      route: this.currentRoute(), rttMs: this.rtt === null ? null : Math.round(this.rtt * 10) / 10, nat: this.nat, hostNat: this.hostNat, prediction: this.prediction,
      signal: { url: this.signal.url, ok: this.signal.ok, error: this.signal.error }, relayAvailable: !!this.relay, reply: this.reply, startedAt: this.startedAt,
      secondsLeft: this.deadline && (this.state === 'punching' || this.state === 'reconnecting') ? Math.max(0, Math.round((this.deadline - now()) / 1000)) : null,
      bytesIn: this.stats.bytesIn, bytesOut: this.stats.bytesOut, pktsIn: this.stats.pktsIn, pktsOut: this.stats.pktsOut, dropped: { ...this.stats.dropped },
    };
  }
  close() {
    if (this.closed) return;
    if (this.state === 'connected') this.sendFrame(T.BYE, Buffer.alloc(0));
    this.state = this.state === 'failed' ? 'failed' : 'stopped';
    super.close(30);
    try { this.proxy && this.proxy.close(); } catch { /* closed */ }
  }
}

// ------------------------------------------------------------------ manager: settings, one host session, one join session
function createManager(opts = {}) {
  const o = { file: '', getLobby: () => ({ urls: [], key: '' }), socketFactory: () => dgram.createSocket('udp4'), bindAddress: '0.0.0.0', settings: {} };
  for (const [k, v] of Object.entries(opts)) if (v !== undefined) o[k] = v;
  let settings = { ...DEFAULTS };
  const loadFile = () => {
    if (!o.file) return;
    let j = {};
    try { j = JSON.parse(fs.readFileSync(o.file, 'utf8')); } catch { return; }
    for (const [k, v] of Object.entries((j && j.settings) || {})) { try { if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) settings[k] = checkSetting(k, v); } catch { /* keep default */ } }
  };
  const saveFile = () => {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    fs.writeFileSync(o.file + '.tmp', JSON.stringify({ settings }, null, 1));
    fs.renameSync(o.file + '.tmp', o.file);
  };
  loadFile();
  for (const [k, v] of Object.entries(o.settings)) settings[k] = checkSetting(k, v);
  let host = null, join = null, lobbyProvider = o.getLobby, hostStarting = false, joinStarting = false;
  const deps = { get socketFactory() { return o.socketFactory; }, get bindAddress() { return o.bindAddress; }, getLobby: () => lobbyProvider() };
  const needOn = () => { if (!settings.enabled) throw fail('Easy connect is switched off. Switch it on first (the settings card explains exactly what it sends).'); };
  const snapshot = extra => ({ ...settings, ...extra });

  const api = {
    setLobbyProvider(fn) { lobbyProvider = typeof fn === 'function' ? fn : o.getLobby; },
    settings: () => ({ ...settings, stunServers: [...settings.stunServers] }),
    info: SETTING_INFO, defaults: DEFAULTS, disclosure: DISCLOSURE,
    setSettings(changes, ack) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw fail('Nothing to change.');
      const next = {};
      for (const [k, v] of Object.entries(changes)) { if (!Object.prototype.hasOwnProperty.call(DEFAULTS, k)) throw fail('Unknown setting ' + clean(k, 40) + '.'); next[k] = checkSetting(k, v); }
      if (next.enabled === true && !settings.enabled && ack !== true) throw fail('Read the disclosure and confirm it before switching Easy connect on.');
      Object.assign(settings, next);
      if (next.enabled === false) { api.stopHost(); api.stopJoin(); }
      saveFile();
      return api.settings();
    },
    resetSettings() { api.stopHost(); api.stopJoin(); settings = { ...DEFAULTS }; saveFile(); return api.settings(); },
    // NAT check without a session
    async test() {
      needOn();
      const ep = new Endpoint(deps, snapshot());
      try { await ep.openSocket(); return await ep.detectNat(); } finally { ep.close(); }
    },
    async startHost(more = {}) {
      needOn();
      if (host && !host.closed) return host.status();
      if (hostStarting) throw fail('Already starting.');
      hostStarting = true;
      try {
        const cfg = snapshot(more.gamePort ? { gamePort: checkSetting('gamePort', more.gamePort) } : {});
        host = new HostSession(deps, cfg);
        await host.start();
        return host.status();
      } finally { hostStarting = false; }
    },
    stopHost() { if (host) { host.close(); } return host ? host.status() : null; },
    hostActive: () => !!(host && !host.closed && host.state === 'ready'),
    hostInvite: () => (api.hostActive() ? host.invitePart() : null),
    hostListing: () => (api.hostActive() ? host.listingPart(settings.publishKey) : null),
    hostReply(code) { if (!api.hostActive()) throw fail('Easy connect hosting is not running.'); return host.acceptReply(code); },
    async startJoin(invite, more = {}) {
      needOn();
      if (!invite || typeof invite.k !== 'string') throw fail('This invite code does not carry Easy connect information.');
      if (joinStarting) throw fail('Already starting.');
      joinStarting = true;
      try {
        if (join && !join.closed) join.close();
        const cfg = snapshot(more.localPort !== undefined ? { localPort: checkSetting('localPort', more.localPort) } : {});
        const inv = { k: invite.k, e: Array.isArray(invite.e) ? invite.e : [], l: typeof invite.l === 'string' ? invite.l : '', r: !!invite.r };
        join = new JoinSession(deps, cfg, inv);
        await join.start(more.allowInviteLobby === true);
        return join.status();
      } finally { joinStarting = false; }
    },
    stopJoin() { if (join) join.close(); return join ? join.status() : null; },
    status() {
      return { enabled: settings.enabled, host: host ? host.status() : null, join: join ? join.status() : null };
    },
    closeAll() { api.stopHost(); api.stopJoin(); },
    // test helpers
    get _host() { return host; }, get _join() { return join; },
  };
  return api;
}

// ------------------------------------------------------------------ extension module
const registry = new Map();
function shared(ctx) {
  const key = path.resolve(ctx.data || '.');
  let m = registry.get(key);
  if (!m) { m = createManager({ file: path.join(ctx.data, 'tunnel.json'), ...(ctx.tunnelOptions || {}) }); registry.set(key, m); }   // tunnelOptions: test hook (loopback sockets)
  return m;
}
function limiter(max, ms) {
  const stamps = [];
  return () => { const t = now(); while (stamps.length && t - stamps[0] > ms) stamps.shift(); if (stamps.length >= max) return false; stamps.push(t); return true; };
}
module.exports = function create(ctx) {
  const mgr = shared(ctx);
  const startLimit = limiter(30, 10000), setLimit = limiter(20, 10000);
  const view = () => ({ settings: mgr.settings(), defaults: DEFAULTS, info: SETTING_INFO, disclosure: DISCLOSURE, status: mgr.status() });
  return {
    async get(p) {
      if (p === '/api/play/tunnel') return view();
      return undefined;
    },
    async post(p, body) {
      body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      switch (p) {
        case '/api/play/tunnel/settings': {
          if (!setLimit()) throw fail('Too many requests; wait a few seconds.');
          if (body.reset === true) mgr.resetSettings(); else mgr.setSettings(body.changes, body.ack);
          return view();
        }
        case '/api/play/tunnel/test': { if (!startLimit()) throw fail('Too many requests; wait a few seconds.'); return { nat: await mgr.test() }; }
        case '/api/play/tunnel/host': {
          if (!startLimit()) throw fail('Too many requests; wait a few seconds.');
          if (body.action === 'stop') mgr.stopHost();
          else if (body.action === 'start') await mgr.startHost({ gamePort: body.gamePort });
          else throw fail('Unknown action.');
          return view();
        }
        case '/api/play/tunnel/reply': { const r = mgr.hostReply(body.code); return { ...r, status: mgr.status() }; }
        case '/api/play/tunnel/join': {
          if (!startLimit()) throw fail('Too many requests; wait a few seconds.');
          if (body.action === 'stop') { mgr.stopJoin(); return view(); }
          if (body.action !== 'start') throw fail('Unknown action.');
          let inv = null;
          if (typeof body.key === 'string') {                  // a lobby listing that publishes its tunnel key; signalling goes to the user's own lobby URLs
            if (!KEY_RE.test(body.key)) throw fail('The tunnel key is not valid.');
            inv = { k: body.key, e: [], l: '', r: true };
          } else if (typeof body.code === 'string') inv = require('./lobby.js').internals.decodeInvite(body.code).tunnel;
          if (!inv) throw fail('That invite code has no Easy connect information.');
          await mgr.startJoin(inv, { allowInviteLobby: body.allowLobby === true, localPort: body.localPort });
          return view();
        }
        default: return undefined;
      }
    },
    close() { mgr.closeAll(); },
  };
};
module.exports.shared = shared;
module.exports.createManager = createManager;
module.exports.internals = {
  T, MAGIC, HDR, MACLEN, OVERHEAD, MAX_FRAME, MAX_PAYLOAD, RELAY_HDR, RELAY_OVERHEAD, STUN_COOKIE, DEFAULTS,
  deriveKeys, buildFrame, parseFrame, ReplayWindow, Bucket, relayWrap, stunRequest, parseStunResponse, stunResponse, looksLikeStun, natReport, predict,
  encodeReply, decodeReply, newSecret, secretToText, textToSecret, parseCand, cleanCands, parseServer, checkSetting, b32enc, b32dec, KEY_RE, seqBase, HostSession, JoinSession, Endpoint,
};
