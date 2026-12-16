'use strict';
/*
 * Play page backend: invite codes, mod-set hash and compatibility, joining by IP, hosting helpers, optional lobby lists
 * (extension module, page: web/play.html, user guide: docs/multiplayer.md).
 *
 *   GET  /api/play?build=32|64            everything the page needs (settings, game / bridge state, LAN addresses, mod set, mp.json, history, favourites)
 *   GET  /api/play/lobbies?build=         lists from the configured lobby URLs (none by default), with a compatibility verdict per row
 *   POST /api/play/settings   {changes:{key:value}} | {reset:true}
 *   POST /api/play/host       {fields}                  the Host tab form (kept locally)
 *   POST /api/play/invite     {host, port, map?, mode?, difficulty?, includeMods?, password?, build}   -> DDJ1- code + share text
 *   POST /api/play/decode     {code | address}          -> parsed invite + compatibility verdict against the installed mods
 *   POST /api/play/join       {host, port, build, name?}  one whitelisted game command through the bridge (or the exact manual steps)
 *   POST /api/play/ping       {host, port}              TCP (and optional UDP) probe, only when the user presses the button
 *   POST /api/play/publish    {action:'start'|'stop'|'once', build}    list this game on a lobby the user configured (opt-in)
 *   POST /api/play/whoami     {}                        asks the configured lobby server which address it sees (never a third party)
 *   POST /api/play/favourite  {action:'add'|'remove'|'note', host, port, name?, note?}
 *   POST /api/play/history    {action:'clear'|'remove', host?, port?}
 *   POST /api/play/modset/write {build}                 writes ForgeMods\bridge\modset.json for the Lua side
 *
 * Privacy and safety
 *  - nothing here contacts any server unless the user typed a lobby URL into Settings. There is no default lobby and no public-IP lookup
 *    through a third party. The host's address is only sent to a lobby the user configured AND started publishing to (or switched auto-publish on for);
 *  - joining only ever sends the fixed script in joinScript(); host and port are validated (IPv4 / IPv6 / hostname charset, port 1..65535) and
 *    nothing else from a request reaches the game. There is no way to run Lua of the browser's choosing through this module;
 *  - every request body, lobby answer, mp.json and invite code is size capped and type checked; text is clipped and stripped of control characters;
 *  - the server only answers localhost pages (server.js checks Host and Origin).
 *
 * Easy connect (UDP tunnel, no port forwarding): implemented in server/ext/tunnel.js. This module only (a) tells the tunnel manager which lobby URLs
 * and room key the user configured, (b) carries the tunnel part of an invite code (field t: key, candidate addresses, lobby URL, relay flag) and
 * (c) adds "easy" (and, only if the user chose so, the tunnel key) to a lobby listing. Nothing here opens a socket for the tunnel.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const dgram = require('dgram');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');
const { iniGet } = require('../mods').internals;
const tunnelExt = require('./tunnel.js');

const fail = (m, extra) => Object.assign(new Error(m), extra);
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const CODE_PREFIX = 'DDJ1-';
const MAX_MODS = 64, MAX_MOD_FILE = 2 * 1024 * 1024, MAX_CODE = 8 * 1024, MAX_JSON = 512 * 1024, MAX_LOBBIES = 500;

// ------------------------------------------------------------------ text, host and port validation
const clean = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const MODNAME = /^[A-Za-z0-9_-]{1,40}$/;
const MAPNAME = /^[A-Za-z0-9_]{1,48}$/;
const HASHRE = /^[0-9a-f]{8,64}$/;

function validPort(p) {
  const n = typeof p === 'string' && /^\d{1,5}$/.test(p) ? Number(p) : p;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}
// returns the normalised host (lower case, no brackets) or null
function validHost(h) {
  if (typeof h !== 'string') return null;
  h = h.trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (!h || h.length > 253) return null;
  if (net.isIPv4(h)) return h === '0.0.0.0' || h === '255.255.255.255' ? null : h;
  if (h.includes(':')) return net.isIPv6(h) && /^[0-9a-fA-F:.]+$/.test(h) && !/^[0:]+$/.test(h) ? h.toLowerCase() : null;
  const labels = h.split('.');
  if (labels.some(l => !LABEL.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // 1.2.3 or 0x7f style forms are not hostnames
  return h.toLowerCase();
}
const hostPort = (h, p) => (h.includes(':') ? `[${h}]` : h) + ':' + p;

// "1.2.3.4", "1.2.3.4:7777", "[::1]:7777", "::1", "host.name:7777"
function parseAddress(text, defPort) {
  text = clean(text, 300);
  if (!text) throw fail('Type an address like 203.0.113.5:7777.');
  let host = text, port = null;
  let m;
  if ((m = /^\[([^\]]+)\](?::(\d+))?$/.exec(text))) { host = m[1]; port = m[2]; }
  else if (!net.isIPv6(text) && (m = /^([^:]+):(\d+)$/.exec(text))) { host = m[1]; port = m[2]; }
  else if (!net.isIPv6(text) && text.includes(':')) throw fail('That is not an address. Use ip:port, for example 203.0.113.5:7777.');
  const h = validHost(host);
  if (!h) throw fail('That is not a valid IP address or host name.');
  const p = port === null || port === undefined ? validPort(defPort || 7777) : validPort(port);
  if (!p) throw fail('The port must be a whole number from 1 to 65535.');
  return { host: h, port: p };
}

// ------------------------------------------------------------------ mod set
// Documented in docs/multiplayer.md and MODDING.md (Multiplayer join helper): the algorithm is the contract with the Lua side.
function normaliseSource(buf) {
  let b = buf;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  return Buffer.from(b.toString('latin1').replace(/\r\n?/g, '\n'), 'latin1');
}
const modHash = buf => sha256(normaliseSource(buf));
function modVersion(buf) {
  const head = buf.subarray(0, 4096).toString('utf8');
  const m = /^[ \t]*--[ \t]*@?version[ \t]*[:=]?[ \t]*v?([0-9][0-9A-Za-z._-]{0,15})/im.exec(head);
  return m ? m[1] : '';
}
// modsDir: folder with *.lua; iniText: forge.ini ([Mods] name=0 switches a mod off); ignore: mod names left out
function computeModset(modsDir, iniText, ignore) {
  const skip = new Set((ignore || []).map(s => String(s).toLowerCase()));
  const mods = [], ignored = [], problems = [];
  let names = [];
  try { names = fs.readdirSync(modsDir, { withFileTypes: true }); } catch { /* no folder */ }
  for (const ent of names) {
    if (!ent.isFile() || !/\.lua$/i.test(ent.name)) continue;
    const name = ent.name.slice(0, -4);
    const setting = iniText ? iniGet(iniText, 'Mods', name) : undefined;
    if (setting !== undefined && setting === 0) continue;                 // switched off
    if (!MODNAME.test(name)) { problems.push(`${ent.name}: name not usable in an invite`); continue; }
    if (skip.has(name.toLowerCase())) { ignored.push(name); continue; }
    const file = path.join(modsDir, ent.name);
    let buf;
    try { if (fs.statSync(file).size > MAX_MOD_FILE) { problems.push(`${ent.name}: file too large to hash`); continue; } buf = fs.readFileSync(file); } catch { continue; }
    mods.push({ name, version: modVersion(buf), hash: modHash(buf) });
  }
  mods.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
  ignored.sort();
  const hash = sha256(mods.map(m => `${m.name.toLowerCase()}\0${m.hash}\n`).join(''));
  return { hash, mods, ignored, problems };
}

// remote: {build?, hash?, mods?:[{name,version,hash}]}  local: {build, hash, mods}
function compare(remote, local, ignore) {
  const skip = new Set((ignore || []).map(s => s.toLowerCase()));
  const out = { verdict: 'ok', reasons: [], missing: [], different: [], extra: [], buildMatch: null, setMatch: null };
  if (remote.build && local.build) out.buildMatch = remote.build === local.build;
  if (remote.hash && local.hash) { const n = Math.min(remote.hash.length, local.hash.length); out.setMatch = remote.hash.slice(0, n) === local.hash.slice(0, n); } // invites and lobbies carry only a 16 character prefix
  const theirs = new Map((remote.mods || []).filter(m => !skip.has(m.name.toLowerCase())).map(m => [m.name.toLowerCase(), m]));
  const mine = new Map(local.mods.filter(m => !skip.has(m.name.toLowerCase())).map(m => [m.name.toLowerCase(), m]));
  if (remote.mods && remote.mods.length) {
    for (const [k, t] of theirs) {
      const y = mine.get(k);
      if (!y) out.missing.push({ name: t.name, version: t.version || '' });
      else if (t.hash && y.hash && t.hash.slice(0, 8) !== y.hash.slice(0, 8)) out.different.push({ name: t.name, theirs: { version: t.version || '', hash: t.hash.slice(0, 8) }, yours: { version: y.version || '', hash: y.hash.slice(0, 8) } });
    }
    for (const [k, y] of mine) if (!theirs.has(k)) out.extra.push({ name: y.name, version: y.version || '' });
  }
  if (out.setMatch === true && !out.missing.length && !out.different.length) { out.extra = []; }
  const sev = { ok: 0, unknown: 1, warn: 2, bad: 3 };
  const raise = (v, why) => { if (sev[v] > sev[out.verdict]) out.verdict = v; out.reasons.push(why); };
  if (out.buildMatch === false) raise('warn', 'The game build differs from the host\'s. Different game versions usually cannot connect.');
  if (out.missing.length) raise('bad', `${out.missing.length} mod${out.missing.length > 1 ? 's' : ''} the host uses ${out.missing.length > 1 ? 'are' : 'is'} not installed or not switched on here: ${out.missing.map(m => m.name).join(', ')}.`);
  if (out.different.length) raise('bad', `${out.different.length} mod${out.different.length > 1 ? 's differ' : ' differs'} from the host's copy: ${out.different.map(m => m.name).join(', ')}.`);
  if (out.extra.length) raise('warn', `You have ${out.extra.length} mod${out.extra.length > 1 ? 's' : ''} the host does not list: ${out.extra.map(m => m.name).join(', ')}. Gameplay mods the host lacks can desync.`);
  if (!(remote.mods && remote.mods.length) && !remote.hash) { if (out.verdict === 'ok') out.verdict = 'unknown'; out.reasons.push('No mod information from this host (a plain address, or an old invite).'); }
  else if (!(remote.mods && remote.mods.length) && remote.hash && out.setMatch === false) raise('bad', 'Your mod set is different from the host\'s (the code carries only a hash, so the mods cannot be listed).');
  if (out.verdict === 'ok' && !out.reasons.length) out.reasons.push(out.setMatch ? 'Same game build and identical mod set.' : 'Compatible.');
  return out;
}

// ------------------------------------------------------------------ invite codes: DDJ1- + base32 groups of (deflated JSON + 4 byte checksum)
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
    if (i < 0) throw fail('The invite code has a character that cannot be part of a code.');
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
const checksum = buf => crypto.createHash('sha256').update('DDJ1').update(buf).digest().subarray(0, 4);

// tunnel part of an invite: {k: 26 character base32 key, e: ["ip:port"], l: lobby url or '', r: relay offered}
function checkTunnelPart(t, what) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw fail(what + ' has a bad Easy connect part.');
  const k = typeof t.k === 'string' && tunnelExt.internals.KEY_RE.test(t.k) ? t.k : null;
  if (!k) throw fail(what + ' has a bad Easy connect key.');
  const e = tunnelExt.internals.cleanCands(t.e).map(c => c.ip + ':' + c.port);
  let l = '';
  if (t.l) { try { l = checkUrl(t.l); } catch { throw fail(what + ' has a bad lobby address in its Easy connect part.'); } }
  return { k, e, l, r: t.r === true };
}
// o: {host, port, map?, mode?, difficulty?, build?, hash?, mods?:[{name,version,hash}], password?, name?, tunnel?:{k,e,l,r}}
function encodeInvite(o) {
  const host = validHost(o.host), port = validPort(o.port);
  if (!host) throw fail('The host must be an IP address or a host name.');
  if (!port) throw fail('The port must be from 1 to 65535.');
  const j = { v: 1, h: host, p: port };
  if (o.map) { if (!MAPNAME.test(o.map)) throw fail('The map name may only use letters, digits and _.'); j.m = o.map; }
  if (o.mode) j.g = clean(o.mode, 24);
  if (o.difficulty) j.d = clean(o.difficulty, 16);
  if (o.name) j.n = clean(o.name, 24);
  if (o.build) { if (!/^[0-9a-f]{6,16}$/.test(o.build)) throw fail('Bad game build id.'); j.b = o.build; }
  if (o.hash) { if (!HASHRE.test(o.hash)) throw fail('Bad mod set hash.'); j.s = o.hash.slice(0, 16); }
  if (Array.isArray(o.mods) && o.mods.length) {
    if (o.mods.length > MAX_MODS) throw fail('Too many mods for an invite code.');
    j.l = o.mods.map(m => { if (!MODNAME.test(m.name)) throw fail('A mod name cannot be used in a code.'); return [m.name, clean(m.version, 16), String(m.hash || '').slice(0, 8)]; });
  }
  if (o.password) j.w = 1;
  if (o.tunnel) { const t = checkTunnelPart(o.tunnel, 'The tunnel'); j.t = { k: t.k, ...(t.e.length ? { e: t.e } : {}), ...(t.l ? { l: t.l } : {}), ...(t.r ? { r: 1 } : {}) }; }
  const payload = zlib.deflateRawSync(Buffer.from(JSON.stringify(j), 'utf8'), { level: 9 });
  const body = b32enc(Buffer.concat([payload, checksum(payload)]));
  return CODE_PREFIX + body.match(/.{1,5}/g).join('-');
}
function decodeInvite(code) {
  if (typeof code !== 'string') throw fail('Paste an invite code.');
  if (code.length > MAX_CODE) throw fail('That invite code is too long.');
  let s = code.trim();
  const at = s.toUpperCase().indexOf(CODE_PREFIX);
  if (at < 0) throw fail('That is not an invite code (it should start with DDJ1-).');
  s = s.slice(at + CODE_PREFIX.length).split(/\s/)[0].replace(/-/g, '').toUpperCase();
  if (!/^[A-Z2-7]+$/.test(s)) throw fail('The invite code has a character that cannot be part of a code.');
  const raw = b32dec(s);
  if (raw.length < 6) throw fail('The invite code is too short.');
  const payload = raw.subarray(0, raw.length - 4);
  if (!checksum(payload).equals(raw.subarray(raw.length - 4))) throw fail('The invite code is damaged (checksum mismatch). Copy it again, in full.');
  let j;
  try { j = JSON.parse(zlib.inflateRawSync(payload, { maxOutputLength: 64 * 1024 }).toString('utf8')); } catch { throw fail('The invite code could not be read.'); }
  if (!j || typeof j !== 'object' || j.v !== 1) throw fail('This invite code is from a newer version of the tool.');
  const host = validHost(j.h), port = validPort(j.p);
  if (!host || !port) throw fail('The invite code holds an invalid address.');
  const out = { host, port, map: '', mode: '', difficulty: '', name: '', build: '', hash: '', mods: [], password: !!j.w, tunnel: null };
  if (j.t !== undefined) out.tunnel = checkTunnelPart({ ...j.t, r: j.t && j.t.r === 1 }, 'The invite code');
  if (j.m !== undefined) { if (typeof j.m !== 'string' || !MAPNAME.test(j.m)) throw fail('The invite code holds a bad map name.'); out.map = j.m; }
  if (typeof j.g === 'string') out.mode = clean(j.g, 24);
  if (typeof j.d === 'string') out.difficulty = clean(j.d, 16);
  if (typeof j.n === 'string') out.name = clean(j.n, 24);
  if (j.b !== undefined) { if (typeof j.b !== 'string' || !/^[0-9a-f]{6,16}$/.test(j.b)) throw fail('Bad game build in the code.'); out.build = j.b; }
  if (j.s !== undefined) { if (typeof j.s !== 'string' || !HASHRE.test(j.s)) throw fail('Bad mod set hash in the code.'); out.hash = j.s; }
  if (j.l !== undefined) {
    if (!Array.isArray(j.l) || j.l.length > MAX_MODS) throw fail('Bad mod list in the code.');
    out.mods = j.l.map(e => {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !MODNAME.test(e[0]) || typeof e[1] !== 'string' || typeof e[2] !== 'string' || (e[2] && !/^[0-9a-f]{8}$/.test(e[2]))) throw fail('Bad mod list in the code.');
      return { name: e[0], version: clean(e[1], 16), hash: e[2] };
    });
  }
  return out;
}

// ------------------------------------------------------------------ the script sent through the test bridge
// Built from a validated host and port ONLY. The Lua side may define ForgeJoin (see MODDING.md, Multiplayer join helper); without it the
// PlayerController.ClientTravel("host:port") is issued directly (the console command "open" is filtered by the game and does nothing).
function joinScript(host, port) {
  const h = validHost(host), p = validPort(port);
  if (!h || !p) throw fail('Invalid address.');
  const target = hostPort(h, p);
  return [
    `local h, p, t = ${JSON.stringify(h)}, ${p}, ${JSON.stringify(target)}`,
    'if ForgeJoin and ForgeJoin.join then return ForgeJoin.join(h, p) end',
    'local pc = forge.all("DunDefPlayerController")[1] or forge.all("PlayerController")[1]',
    'if not pc then return "ERROR: no player controller yet (is the main menu or a level loaded?)" end',
    'forge.call(pc, "ClientTravel", t, 0, false, nil)',
    'return "sent: ClientTravel " .. t',
  ].join('\n');
}

// ------------------------------------------------------------------ settings
const DEFAULTS = { lobbyUrls: [], displayName: '', autoPublish: false, heartbeatSec: 30, pingTimeoutMs: 1500, historySize: 20, defaultPort: 7777, roomKey: '', ignoreMods: ['dashboard', 'perfprobe', 'forgekeys'] };
const HOST_DEFAULTS = { name: '', publicHost: '', port: 7777, map: '', mode: '', difficulty: '', maxPlayers: 4, password: false, includeMods: true, listenOpt: 'open' };
const SETTING_INFO = {
  lobbyUrls: 'Lobby servers to list games from and publish to (empty by default; nothing is contacted until you add one).',
  displayName: 'Name shown in a lobby listing (not your Windows or game name).',
  autoPublish: 'Publish automatically while the game reports that you host (needs a lobby URL).',
  heartbeatSec: 'Seconds between lobby heartbeats (10 to 60; listings expire after 90 seconds without one).',
  pingTimeoutMs: 'How long the Ping button waits (200 to 10000 ms).',
  historySize: 'How many recent servers to remember (0 to 100).',
  defaultPort: 'Port used when an address has none (Dungeon Defenders: 7777).',
  roomKey: 'Shared key for a private lobby server (sent only to your lobby URLs).',
  ignoreMods: 'Mods left out of the mod set (client-only helpers that do not need to match).',
};
function checkUrl(u) {
  let x;
  try { x = new URL(String(u).trim()); } catch { throw fail('"' + clean(u, 60) + '" is not a web address.'); }
  if (!/^https?:$/.test(x.protocol)) throw fail('A lobby URL must start with http:// or https://');
  if (x.username || x.password) throw fail('Do not put a user name or password in the URL; use the room key setting.');
  if (String(u).length > 200) throw fail('That URL is too long.');
  return x.origin + x.pathname.replace(/\/+$/, '');
}
function checkSetting(key, v) {
  const int = (lo, hi) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; if (!Number.isInteger(n) || n < lo || n > hi) throw fail(`${key} must be a whole number from ${lo} to ${hi}.`); return n; };
  switch (key) {
    case 'lobbyUrls': {
      if (!Array.isArray(v) || v.length > 5) throw fail('Give up to 5 lobby URLs.');
      return [...new Set(v.map(u => checkUrl(u)))];
    }
    case 'displayName': if (typeof v !== 'string') throw fail('Name must be text.'); return clean(v, 24);
    case 'autoPublish': if (typeof v !== 'boolean') throw fail('autoPublish must be true or false.'); return v;
    case 'heartbeatSec': return int(10, 60);
    case 'pingTimeoutMs': return int(200, 10000);
    case 'historySize': return int(0, 100);
    case 'defaultPort': return int(1, 65535);
    case 'roomKey': if (typeof v !== 'string' || !/^[\x20-\x7e]{0,64}$/.test(v)) throw fail('The room key may use printable ASCII only, up to 64 characters.'); return v;
    case 'ignoreMods': {
      if (!Array.isArray(v) || v.length > 40 || v.some(x => typeof x !== 'string' || !MODNAME.test(x))) throw fail('ignoreMods must be a list of mod names.');
      return [...new Set(v.map(x => x.toLowerCase()))];
    }
    default: throw fail('Unknown setting ' + clean(key, 40) + '.');
  }
}
function checkHost(f) {
  const out = {};
  for (const [k, v] of Object.entries(f || {})) {
    switch (k) {
      case 'name': out.name = clean(v, 32); break;
      case 'publicHost': if (v === '') out.publicHost = ''; else { const h = validHost(String(v)); if (!h) throw fail('The public address must be an IP address or host name.'); out.publicHost = h; } break;
      case 'port': { const p = validPort(v); if (!p) throw fail('The port must be from 1 to 65535.'); out.port = p; break; }
      case 'map': if (v !== '' && !MAPNAME.test(v)) throw fail('The map name may only use letters, digits and _.'); out.map = v; break;
      case 'mode': out.mode = clean(v, 24); break;
      case 'difficulty': out.difficulty = clean(v, 16); break;
      case 'maxPlayers': { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 32) throw fail('Max players must be from 1 to 32.'); out.maxPlayers = n; break; }
      case 'password': case 'includeMods': if (typeof v !== 'boolean') throw fail(k + ' must be true or false.'); out[k] = v; break;
      case 'listenOpt': if (!['open', 'servertravel'].includes(v)) throw fail('listenOpt must be open or servertravel.'); out.listenOpt = v; break;
      default: throw fail('Unknown field ' + clean(k, 40) + '.');
    }
  }
  return out;
}

// ------------------------------------------------------------------ mp.json (written by the Lua side, read here with a strict, size-capped reader)
function readMp(file, now) {
  let st;
  try { st = fs.statSync(file); } catch { return { present: false }; }
  if (st.size > 64 * 1024) return { present: true, error: 'mp.json is too large and was ignored.' };
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { present: true, error: 'mp.json is not valid JSON.' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { present: true, error: 'mp.json has the wrong shape.' };
  const num = (x, lo, hi) => (Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : null);
  const mode = ['host', 'client', 'none'].includes(j.mode) ? j.mode : 'none';
  const players = j.players && typeof j.players === 'object' ? { count: num(j.players.count, 0, 64), max: num(j.players.max, 0, 64) } : { count: null, max: null };
  const ms = j.modset && typeof j.modset === 'object' ? j.modset : {};
  const mods = Array.isArray(ms.mods) ? ms.mods.slice(0, MAX_MODS).filter(m => m && typeof m.name === 'string' && MODNAME.test(m.name)).map(m => ({ name: m.name, version: clean(m.version, 16), hash: typeof m.hash === 'string' && /^[0-9a-f]{8,64}$/.test(m.hash) ? m.hash : '' })) : [];
  const updated = Number.isFinite(j.updated) ? j.updated : 0;
  const ageSec = updated ? Math.max(0, Math.round(now / 1000 - updated)) : Math.max(0, Math.round((now - st.mtimeMs) / 1000));
  return {
    present: true, mode, map: typeof j.map === 'string' && MAPNAME.test(j.map) ? j.map : '', gameMode: clean(j.gameMode, 24), difficulty: clean(j.difficulty, 16),
    port: validPort(j.port), address: typeof j.address === 'string' ? clean(j.address, 80) : '', players, modset: { hash: typeof ms.hash === 'string' && HASHRE.test(ms.hash) ? ms.hash : '', mods },
    ageSec, fresh: ageSec <= 30,
  };
}

// ------------------------------------------------------------------ small helpers
function limiter(max, ms) {
  const stamps = [];
  return () => { const now = Date.now(); while (stamps.length && now - stamps[0] > ms) stamps.shift(); if (stamps.length >= max) return false; stamps.push(now); return true; };
}
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) for (const a of list || []) {
    if (a.internal) continue;
    if (a.family === 'IPv6' && /^fe80/i.test(a.address)) continue;
    out.push({ iface: name, address: a.address, family: a.family === 'IPv4' || a.family === 4 ? 4 : 6 });
  }
  return out.sort((a, b) => a.family - b.family || a.iface.localeCompare(b.iface));
}
function httpJson(urlStr, { method = 'GET', body, key, timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { return reject(fail('Bad lobby URL.')); }
    const mod = u.protocol === 'https:' ? https : http;
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { Accept: 'application/json', 'User-Agent': 'defenders-forge-play' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    if (key) headers['X-Room-Key'] = key;
    const req = mod.request(u, { method, headers, timeout }, res => {
      let size = 0; const chunks = [];
      res.on('data', c => { size += c.length; if (size > MAX_JSON) { req.destroy(fail('The lobby answer is too large.')); } else chunks.push(c); });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not json */ }
        if (res.statusCode >= 300) return reject(fail(`The lobby answered ${res.statusCode}${j && j.error ? ': ' + clean(j.error, 120) : ''}.`, { status: res.statusCode }));
        if (j === null) return reject(fail('The lobby did not answer with JSON.'));
        resolve(j);
      });
    });
    req.on('timeout', () => req.destroy(fail('The lobby did not answer in time.')));
    const deadline = setTimeout(() => req.destroy(fail('The lobby took too long to answer.')), timeout * 2); // idle timeout alone lets a trickling server hold the request open
    req.on('close', () => clearTimeout(deadline));
    req.on('error', e => reject(e.message ? fail(clean(e.message, 160)) : fail('Could not reach the lobby.')));
    if (data) req.write(data);
    req.end();
  });
}
function cleanLobby(e, source) {
  if (!e || typeof e !== 'object') return null;
  const host = validHost(e.ip), port = validPort(e.port);
  if (!host || !port) return null;
  const n = (x, lo, hi) => (Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : null);
  const mods = Array.isArray(e.mods) ? e.mods.slice(0, MAX_MODS).filter(m => m && typeof m.name === 'string' && MODNAME.test(m.name)).map(m => ({ name: m.name, version: clean(m.version, 16), hash: typeof m.hash === 'string' && /^[0-9a-f]{8,64}$/.test(m.hash) ? m.hash : '' })) : [];
  return {
    id: clean(e.id, 40), name: clean(e.name, 40) || 'Unnamed game', host, port, map: typeof e.map === 'string' && MAPNAME.test(e.map) ? e.map : '', mode: clean(e.mode, 24), difficulty: clean(e.difficulty, 16),
    players: n(e.players, 0, 64) ?? 0, max: n(e.max, 0, 64) ?? 0, build: typeof e.build === 'string' && /^[0-9a-f]{6,16}$/.test(e.build) ? e.build : '', modset: typeof e.modset === 'string' && HASHRE.test(e.modset) ? e.modset : '',
    mods, password: !!e.password, ageSec: n(e.ageSec, 0, 86400) ?? 0, source,
    easy: e.easy === true, tunnelKey: typeof e.tk === 'string' && tunnelExt.internals.KEY_RE.test(e.tk) ? e.tk : '',
  };
}

// ====================================================================== module
module.exports = function create(ctx) {
  const FILE = path.join(ctx.data, 'play.json');
  const norm = b => ctx.builds.normBuild(b);
  const M = b => ctx.builds.modsFor(norm(b));
  const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };

  // ---- stored state
  let store = null;
  function load() {
    if (store) return store;
    let j = {};
    try { j = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }
    store = { settings: { ...DEFAULTS }, host: { ...HOST_DEFAULTS }, history: [], favourites: [] };
    if (j && typeof j === 'object') {
      for (const [k, v] of Object.entries(j.settings || {})) { try { store.settings[k] = checkSetting(k, v); } catch { /* keep default */ } }
      try { Object.assign(store.host, checkHost(j.host)); } catch { /* keep default */ }
      const ent = e => { const host = e && validHost(e.host), port = e && validPort(e.port); return host && port ? { host, port, name: clean(e.name, 40), note: clean(e.note, 200), at: Number(e.at) || 0, result: clean(e.result, 120) } : null; };
      store.history = (Array.isArray(j.history) ? j.history : []).map(ent).filter(Boolean).slice(0, 100);
      store.favourites = (Array.isArray(j.favourites) ? j.favourites : []).map(ent).filter(Boolean).slice(0, 100);
    }
    return store;
  }
  function save() {
    fs.mkdirSync(ctx.data, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1));
    fs.renameSync(tmp, FILE);
  }
  const S = () => load().settings;
  const tm = tunnelExt.shared(ctx);
  tm.setLobbyProvider(() => ({ urls: S().lobbyUrls, key: S().roomKey }));

  // ---- game side
  function bridgeOn(b) { try { return !!iniGet(fs.readFileSync(M(b).paths.INI, 'utf8'), 'Forge', 'Bridge'); } catch { return false; } }
  const forgeDir = b => M(b).paths.FORGE;
  const bridgeDir = b => path.join(forgeDir(b), 'bridge');
  const gameExe = b => path.join(ctx.game, 'Binaries', b === '64' ? 'Win64' : 'Win32', 'DunDefGame.exe');
  const buildCache = {};
  function gameBuildId(b) {
    const f = gameExe(b);
    let st; try { st = fs.statSync(f); } catch { return ''; }
    const key = st.size + ':' + st.mtimeMs, c = buildCache[b];
    if (c && c.key === key) return c.id;
    const id = sha256(fs.readFileSync(f)).slice(0, 12);
    buildCache[b] = { key, id };
    return id;
  }
  function localModset(b) {
    b = norm(b);
    let ini = '';
    try { ini = fs.readFileSync(M(b).paths.INI, 'utf8'); } catch { /* none */ }
    const ms = computeModset(M(b).paths.MODS, ini, S().ignoreMods);
    return { build: gameBuildId(b), ...ms };
  }
  let lastModsetWrite = {};
  function writeModset(b, ms) {
    b = norm(b);
    if (!exists(forgeDir(b))) return false;
    const doc = { schema: 1, build: b, gameBuild: ms.build, hash: ms.hash, mods: ms.mods.map(m => ({ name: m.name, version: m.version, hash: m.hash })), ignored: ms.ignored };
    const text = JSON.stringify(doc);
    if (lastModsetWrite[b] === text) return true;
    fs.mkdirSync(bridgeDir(b), { recursive: true });
    const f = path.join(bridgeDir(b), 'modset.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify({ ...doc, generated: Math.floor(Date.now() / 1000) }));
    fs.renameSync(f + '.tmp', f);
    lastModsetWrite[b] = text;
    return true;
  }
  const mpFile = b => path.join(bridgeDir(b), 'mp.json');

  // ---- history and favourites
  function remember(list, host, port, extra) {
    const s = load(), cap = Math.max(0, S().historySize);
    const old = s.history.find(e => e.host === host && e.port === port);
    s.history = s.history.filter(e => !(e.host === host && e.port === port));
    if (cap > 0) s.history.unshift({ host, port, name: clean(extra.name, 40) || (old && old.name) || '', note: '', at: Date.now(), result: clean(extra.result, 120) });
    s.history = s.history.slice(0, cap);
    save();
  }

  // ---- lobbies
  const urls = () => S().lobbyUrls;
  async function lobbies(b) {
    const ms = localModset(b), list = [], errors = [];
    if (!urls().length) return { configured: false, lobbies: [], errors, howto: 'No lobby server is configured. Self-host one with: node tools/lobby-server.js --port 8780  and add its address in Settings.' };
    await Promise.all(urls().map(async u => {
      try {
        const j = await httpJson(u + '/list', { key: S().roomKey, timeout: 5000 });
        const arr = Array.isArray(j) ? j : Array.isArray(j.lobbies) ? j.lobbies : null;
        if (!arr) throw fail('The lobby list has the wrong shape.');
        for (const e of arr.slice(0, MAX_LOBBIES)) {
          const c = cleanLobby(e, u);
          if (c) list.push(c);
        }
      } catch (e) { errors.push({ url: u, error: e.message }); }
    }));
    for (const l of list) l.compat = compare({ build: l.build, hash: l.modset, mods: l.mods }, ms, S().ignoreMods);
    return { configured: true, lobbies: list, errors };
  }

  // ---- publishing (opt-in, only to the configured lobby URLs)
  const pub = { active: false, auto: false, timer: null, state: {}, build: '32' };   // state[url] = {id, token, ok, error, at}
  function publishBody(b) {
    b = norm(b);
    const s = load(), ms = localModset(b), mp = readMp(mpFile(b), Date.now()), h = s.host;
    const live = mp.present && !mp.error && mp.mode === 'host' && mp.fresh ? mp : null;
    const map = (live && live.map) || h.map;
    const body = {
      name: clean(S().displayName || h.name, 40) || 'Dungeon Defenders game',
      map: map || undefined, mode: (live && live.gameMode) || h.mode || undefined, difficulty: (live && live.difficulty) || h.difficulty || undefined,
      players: live && live.players.count !== null ? live.players.count : 1, max: live && live.players.max ? live.players.max : h.maxPlayers,
      build: ms.build || undefined, modset: ms.hash, mods: ms.mods.map(m => ({ name: m.name, version: m.version, hash: m.hash.slice(0, 8) })),
      port: (live && live.port) || h.port, password: !!h.password,
    };
    if (h.publicHost) body.ip = h.publicHost;
    const listing = tm.hostListing();
    if (listing) { body.easy = true; if (listing.tk) body.tk = listing.tk; }
    return body;
  }
  async function publishOnce(b) {
    if (!urls().length) throw fail('No lobby URL is configured (Settings tab).');
    const body = publishBody(b);
    await Promise.all(urls().map(async u => {
      const st = pub.state[u] || (pub.state[u] = {});
      try {
        const r = await httpJson(u + '/host', { method: 'POST', body: { ...body, ...(st.token ? { id: st.id, token: st.token } : {}) }, key: S().roomKey, timeout: 5000 });
        if (r && typeof r.id === 'string' && typeof r.token === 'string') { st.id = clean(r.id, 40); st.token = clean(r.token, 80); }
        st.ok = true; st.error = ''; st.at = Date.now(); st.ip = r && validHost(String(r.ip || '')) || st.ip;
      } catch (e) { st.ok = false; st.error = e.message; st.at = Date.now(); if (e.status === 403 || e.status === 409) { st.id = st.token = undefined; } }
    }));
    return pubStatus();
  }
  async function unpublishAll() {
    await Promise.all(urls().map(async u => {
      const st = pub.state[u];
      if (!st || !st.token) return;
      try { await httpJson(u + '/host', { method: 'DELETE', body: { id: st.id, token: st.token }, key: S().roomKey, timeout: 3000 }); } catch { /* it expires by itself */ }
      st.token = st.id = undefined; st.ok = false;
    }));
  }
  const pubStatus = () => ({ active: pub.active, auto: pub.auto, lobbies: urls().map(u => ({ url: u, ok: !!(pub.state[u] && pub.state[u].ok), error: (pub.state[u] && pub.state[u].error) || '', at: (pub.state[u] && pub.state[u].at) || 0, id: (pub.state[u] && pub.state[u].id) || '' })) });
  function schedule() {
    if (pub.timer) { clearInterval(pub.timer); pub.timer = null; }
    if (!pub.active && !S().autoPublish) { if (pub.auto) { pub.auto = false; unpublishAll().catch(() => {}); } return; }
    pub.timer = setInterval(async () => {
      try {
        if (!urls().length) return;
        if (!pub.active) {           // auto mode: only while the game says it hosts
          const mp = readMp(mpFile(pub.build), Date.now());
          if (!(mp.present && !mp.error && mp.mode === 'host' && mp.fresh)) { if (pub.auto) { pub.auto = false; await unpublishAll(); } return; }
          pub.auto = true;
        }
        await publishOnce(pub.build);
      } catch { /* shown in the status */ }
    }, S().heartbeatSec * 1000);
    if (pub.timer.unref) pub.timer.unref();
  }

  // ---- probes (only on a button press)
  const pingLimit = limiter(10, 10000), joinLimit = limiter(8, 10000), publishLimit = limiter(10, 10000);
  function tcpProbe(host, port, timeout) {
    return new Promise(resolve => {
      const t0 = process.hrtime.bigint();
      const done = (result, extra) => { try { sock.destroy(); } catch { /* ignore */ } resolve({ result, ms: Number(process.hrtime.bigint() - t0) / 1e6, ...extra }); };
      const sock = net.connect({ host, port });
      sock.setTimeout(timeout, () => done('timeout'));
      sock.once('connect', () => done('open'));
      sock.once('error', e => done(e.code === 'ECONNREFUSED' ? 'refused' : 'error', { code: e.code || '' }));
    });
  }
  function udpProbe(host, port, timeout) {
    return new Promise(resolve => {
      const t0 = process.hrtime.bigint();
      const sock = dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4');
      let finished = false;
      const done = (result, extra) => { if (finished) return; finished = true; clearTimeout(timer); try { sock.close(); } catch { /* ignore */ } resolve({ result, ms: Number(process.hrtime.bigint() - t0) / 1e6, ...extra }); };
      const timer = setTimeout(() => done('no-answer'), timeout);
      sock.once('error', e => done(e.code === 'ECONNREFUSED' ? 'refused' : 'error', { code: e.code || '' }));
      sock.once('message', () => done('answer'));
      sock.connect(port, host, err => { if (err) return done('error', { code: err.code || '' }); sock.send(Buffer.from([0]), e => { if (e) done('error', { code: e.code || '' }); }); });
    });
  }
  async function ping(body) {
    const host = validHost(String(body.host || '')), port = validPort(body.port);
    if (!host || !port) throw fail('Give a valid address and port.');
    if (!pingLimit()) throw fail('Too many pings; wait a few seconds.');
    const timeout = S().pingTimeoutMs;
    const tcp = await tcpProbe(host, port, timeout);
    const out = { host, port, tcp: { ...tcp, ms: Math.round(tcp.ms * 10) / 10 } };
    if (body.udp === true) { const u = await udpProbe(host, port, timeout); out.udp = { ...u, ms: Math.round(u.ms * 10) / 10 }; }
    out.summary = tcp.result === 'open' ? `Reachable over TCP in ${out.tcp.ms} ms.` : tcp.result === 'refused' ? `The machine answered in ${out.tcp.ms} ms (nothing listens on TCP ${port}, which is normal for a UDP game port).` : tcp.result === 'timeout' ? 'No answer (blocked by a firewall, wrong address, or the machine is off).' : 'The probe failed (' + (tcp.code || 'error') + ').';
    return out;
  }

  // ---- joining
  async function join(body) {
    const host = validHost(String(body.host || '')), port = validPort(body.port);
    if (!host || !port) throw fail('Give a valid address and port.');
    if (!joinLimit()) throw fail('Too many join attempts; wait a few seconds.');
    const b = norm(body.build), target = hostPort(host, port);
    const manual = { command: 'forgejoin ' + target, steps: [
      'Start Dungeon Defenders (the ' + b + '-bit game) and wait for the main menu or a level.',
      'Press the console key (usually the key under Esc, ~ or `) to open the console.',
      'Type:  forgejoin ' + target + '  and press Enter (needs the Forge mods; the game\'s own console command "open" does nothing).',
      'If nothing happens, check the Windows firewall and that the host forwarded port ' + port + ' (see the multiplayer guide).',
    ] };
    if (body.noHistory !== true) remember('history', host, port, { name: body.name, result: 'join requested' });
    if (!ctx.gameRunning()) return { done: false, reason: 'not-running', message: 'The game is not running. Start it, then press Join again, or paste the command below into its console.', ...manual };
    if (!bridgeOn(b)) return { done: false, reason: 'bridge-off', message: 'The test bridge is off (Bridge=1 is needed in forge.ini; Dev tools > Lua console switches it on while the game is closed). Use the console command below.', ...manual };
    const dir = bridgeDir(b);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, 'join-' + crypto.randomBytes(6).toString('hex'));
    fs.writeFileSync(base + '.part', joinScript(host, port));
    fs.renameSync(base + '.part', base + '.lua');
    const t0 = Date.now();
    let out = null;
    while (Date.now() - t0 < 4000) {
      if (exists(base + '.out')) { await new Promise(r => setTimeout(r, 30)); out = fs.readFileSync(base + '.out', 'utf8').replace(/\n$/, '').slice(0, 300); try { fs.unlinkSync(base + '.out'); } catch { /* ignore */ } break; }
      await new Promise(r => setTimeout(r, 60));
    }
    sweep(b);
    if (out === null) {
      let cancelled = false;
      try { fs.unlinkSync(base + '.lua'); cancelled = true; } catch { /* already picked up */ }
      return { done: false, reason: 'no-answer', cancelled, message: 'The game did not answer. It only runs bridge scripts while its window is in the foreground. Click the game window, or use the console command below.', ...manual };
    }
    const ok = !/^ERROR:/.test(out);
    const s = load(); const h = s.history.find(e => e.host === host && e.port === port); if (h) { h.result = clean(out, 120); save(); }
    return { done: true, ok, result: out.replace(/^ERROR:\s*/, ''), ...(ok ? {} : manual) };
  }
  function sweep(b) {
    let names = [];
    try { names = fs.readdirSync(bridgeDir(b)); } catch { return; }
    for (const n of names) if (/^join-[a-f0-9]{12}\.(out|part|tmp|lua)$/.test(n)) {
      try { if (Date.now() - fs.statSync(path.join(bridgeDir(b), n)).mtimeMs > 20000) fs.unlinkSync(path.join(bridgeDir(b), n)); } catch { /* ignore */ }
    }
  }

  // ---- views
  function state(b) {
    b = norm(b);
    const s = load(), ms = localModset(b);
    let modsetFile = false;
    try { modsetFile = writeModset(b, ms); } catch { /* folder not writable */ }
    const mp = readMp(mpFile(b), Date.now());
    const settings = { ...s.settings, roomKey: '' };
    return {
      build: b, settings: settings, roomKeySet: !!s.settings.roomKey, defaults: { ...DEFAULTS, roomKey: '' }, settingInfo: SETTING_INFO, host: s.host, hostDefaults: HOST_DEFAULTS,
      game: { running: !!ctx.gameRunning(), bridge: bridgeOn(b), loaderInstalled: exists(M(b).paths.LOADER), forgeFolder: exists(forgeDir(b)), exeFound: exists(gameExe(b)) },
      lan: lanAddresses(), modset: { build: ms.build, hash: ms.hash, mods: ms.mods, ignored: ms.ignored, problems: ms.problems, fileWritten: modsetFile }, mp,
      history: s.history, favourites: s.favourites, publish: pubStatus(), codePrefix: CODE_PREFIX, tunnel: { enabled: tm.settings().enabled, hostActive: tm.hostActive() },
    };
  }
  function hostCommands(b, h) {
    const map = h.map && MAPNAME.test(h.map) ? h.map : '<MapName>';
    const opt = h.password ? '?listen?Password=<password>' : '?listen';
    return [
      { label: 'Host a map (listen server)', command: 'forgehost start ' + map, note: 'Needs the loader of 2026-12-15 evening or newer and the join helper (forgejoin) with its net driver setting on ip (the default): the game then listens on UDP ' + h.port + '. Or use the game\'s own menu: Play Online > Open > hero > Start! > Private Match > Yes. The console command "open" is filtered by the game and does nothing.' + (h.password ? ' A password is not set by forgehost start (not tested in the game); the invite code only records that you want one.' : '') },
      { label: 'Join yourself (loopback test)', command: 'forgejoin 127.0.0.1:' + h.port, note: 'Only useful from a second game window (a 32-bit and a 64-bit game can run side by side, see docs/multiplayer.md). From the same game it would leave your own game.' },
      { label: 'Status of the join helper', command: 'forgehost', note: 'Answered by the Lua join helper (forgejoin.lua): mode, map, players, net driver (ip = UDP, works without Steam), mod-set hash.' },
    ];
  }

  async function post(p, body) {
    body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const s = load();
    switch (p) {
      case '/api/play/settings': {
        if (body.reset === true) { s.settings = { ...DEFAULTS }; s.host = { ...HOST_DEFAULTS }; }
        else {
          const ch = body.changes;
          if (!ch || typeof ch !== 'object' || Array.isArray(ch)) throw fail('Nothing to change.');
          const next = {};
          for (const [k, v] of Object.entries(ch)) { if (!Object.prototype.hasOwnProperty.call(DEFAULTS, k)) throw fail('Unknown setting ' + clean(k, 40) + '.'); next[k] = checkSetting(k, v); }
          Object.assign(s.settings, next);
          if (s.history.length > s.settings.historySize) s.history = s.history.slice(0, s.settings.historySize);
        }
        save(); schedule();
        return state(body.build);
      }
      case '/api/play/host': s.host = { ...s.host, ...checkHost(body.fields) }; save(); return { host: s.host, commands: hostCommands(body.build, s.host) };
      case '/api/play/invite': {
        const b = norm(body.build), ms = localModset(b), h = s.host;
        const tun = body.tunnel === false ? null : tm.hostInvite();
        let host = validHost(String(body.host || h.publicHost || ''));
        if (!host && tun && tun.e.length) host = tun.e[0].split(':')[0];       // Easy connect: friends reach you through the tunnel, the address is informational
        if (!host) throw fail('Choose or type the address friends should use to reach you.');
        const port = validPort(body.port !== undefined ? body.port : h.port);
        if (!port) throw fail('The port must be from 1 to 65535.');
        const includeMods = body.includeMods !== undefined ? body.includeMods !== false : h.includeMods;
        const code = encodeInvite({ host, port, map: body.map || h.map, mode: body.mode || h.mode, difficulty: body.difficulty || h.difficulty, name: S().displayName || h.name, build: ms.build, hash: ms.hash, mods: includeMods ? ms.mods.map(m => ({ name: m.name, version: m.version, hash: m.hash.slice(0, 8) })) : [], password: body.password !== undefined ? !!body.password : h.password, tunnel: tun || undefined });
        const text = ['Join my Dungeon Defenders game!', 'Address: ' + hostPort(host, port), 'Mods: ' + ms.mods.length + ' (set ' + ms.hash.slice(0, 12) + ')', ...(tun ? ['Easy connect: no port forwarding needed (switch it on in the Play page settings, then press Join).'] : []), 'Invite code (paste it into the Play page, Join tab):', code].join('\n');
        return { code, text, length: code.length, address: hostPort(host, port), tunnel: !!tun, commands: ['forgejoin ' + hostPort(host, port)] };
      }
      case '/api/play/decode': {
        const b = norm(body.build), ms = localModset(b);
        let remote;
        if (typeof body.code === 'string' && body.code.trim()) {
          const o = decodeInvite(body.code);
          remote = { host: o.host, port: o.port, name: o.name, map: o.map, mode: o.mode, difficulty: o.difficulty, password: o.password, build: o.build, hash: o.hash, mods: o.mods, fromInvite: true, tunnel: o.tunnel };
        } else {
          const a = parseAddress(body.address, S().defaultPort);
          remote = { host: a.host, port: a.port, name: '', map: '', mode: '', difficulty: '', password: false, build: '', hash: '', mods: [], fromInvite: false, tunnel: null };
        }
        const compat = compare(remote, ms, S().ignoreMods);
        return { invite: remote, address: hostPort(remote.host, remote.port), command: 'forgejoin ' + hostPort(remote.host, remote.port), compat, favourite: s.favourites.some(f => f.host === remote.host && f.port === remote.port) };
      }
      case '/api/play/join': return join(body);
      case '/api/play/ping': return ping(body);
      case '/api/play/publish': {
        const act = body.action;
        if (!['start', 'stop', 'once'].includes(act)) throw fail('Unknown action.');
        pub.build = norm(body.build);
        if (act === 'stop') { pub.active = false; pub.auto = false; schedule(); await unpublishAll(); return pubStatus(); }
        if (!urls().length) throw fail('No lobby URL is configured. Add one in Settings first (nothing is published without it).');
        if (!publishLimit()) throw fail('Too many publish requests; wait a few seconds.');
        if (act === 'start') { pub.active = true; schedule(); }
        return publishOnce(pub.build);
      }
      case '/api/play/whoami': {
        if (!urls().length) throw fail('No lobby URL is configured, so there is nobody to ask. Type your public address by hand (the tool never asks a third-party website).');
        const r = await httpJson(urls()[0] + '/whoami', { key: S().roomKey, timeout: 4000 });
        const ip = validHost(String(r && r.ip || ''));
        if (!ip) throw fail('The lobby did not return a valid address.');
        return { ip, from: urls()[0] };
      }
      case '/api/play/favourite': {
        const a = body.action;
        const host = validHost(String(body.host || '')), port = validPort(body.port);
        if (!host || !port) throw fail('Give a valid address and port.');
        const i = s.favourites.findIndex(f => f.host === host && f.port === port);
        if (a === 'add') { if (i < 0) { if (s.favourites.length >= 100) throw fail('The favourites list is full (100).'); s.favourites.push({ host, port, name: clean(body.name, 40), note: clean(body.note, 200), at: Date.now(), result: '' }); } }
        else if (a === 'remove') { if (i >= 0) s.favourites.splice(i, 1); }
        else if (a === 'note') { if (i < 0) throw fail('That server is not a favourite.'); s.favourites[i].note = clean(body.note, 200); if (body.name !== undefined) s.favourites[i].name = clean(body.name, 40); }
        else throw fail('Unknown action.');
        save();
        return { favourites: s.favourites };
      }
      case '/api/play/history': {
        if (body.action === 'clear') s.history = [];
        else if (body.action === 'remove') { const host = validHost(String(body.host || '')), port = validPort(body.port); s.history = s.history.filter(e => !(e.host === host && e.port === port)); }
        else throw fail('Unknown action.');
        save();
        return { history: s.history };
      }
      case '/api/play/modset/write': { const b = norm(body.build); const ms = localModset(b); lastModsetWrite[b] = ''; if (!writeModset(b, ms)) throw fail('The ForgeMods folder of the ' + b + '-bit game does not exist yet.'); return { written: path.join(bridgeDir(b), 'modset.json'), hash: ms.hash, mods: ms.mods.length }; }
      default: return undefined;
    }
  }

  schedule();
  return {
    async get(p, q) {
      if (p === '/api/play') return state(q.get('build'));
      if (p === '/api/play/lobbies') return lobbies(q.get('build'));
      if (p === '/api/play/commands') { const s = load(); return { commands: hostCommands(q.get('build'), s.host) }; }
      return undefined;
    },
    post,
    close() { if (pub.timer) clearInterval(pub.timer); pub.timer = null; },
  };
};
module.exports.internals = { validHost, validPort, parseAddress, hostPort, computeModset, compare, encodeInvite, decodeInvite, joinScript, readMp, checkSetting, checkTunnelPart, checkHost, checkUrl, normaliseSource, modHash, modVersion, cleanLobby, DEFAULTS, tcpProbe: null };
