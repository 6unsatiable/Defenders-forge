'use strict';
// Workshop extension (offline): package index, Lua mod compatibility checker, safe mode controls.
//   GET  /api/workshop                  package cards (bundled packages\*.forgemod, data\workshop\*.forgemod, local index files)
//   GET  /api/workshop/compat?build=32|64|all    static analysis of every installed Lua mod
//   GET  /api/workshop/safe             safe mode + saved mod set state for both builds
//   POST /api/workshop/install | uninstall | import | index/generate | settings | refresh-remote
//   POST /api/workshop/safe/set | safe/disable-all | safe/restore
// Nothing here uses the network unless the user switches "fetchEnabled" on AND presses refresh-remote.
// Package install/uninstall go through server/modpack.js (never duplicated). Mod files are never deleted.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const safe = require('../safe');

const fail = (m, extra) => Object.assign(new Error(m), extra);
const BUILDS = ['32', '64'];
const MAX_PACKAGE = 3 * 1024 * 1024;
const MAX_INDEX = 512 * 1024;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };

// ======================================================================= Lua tokeniser
const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);
const OPS3 = new Set(['...']);
const OPS2 = new Set(['..', '==', '~=', '<=', '>=', '//', '<<', '>>', '::']);
const RE_NAME = /[A-Za-z_][A-Za-z0-9_]*/y, RE_NUM = /\d[A-Za-z0-9_.]*/y, RE_LONG = /\[(=*)\[/y;

// Returns { toks:[{t:'s'|'n'|'x'|'o', v, line}], notes:[] }. Comments are dropped, strings keep their text, so a mention
// inside a comment or a string never looks like code. Never throws.
function lex(src) {
  const toks = [], notes = [];
  let i = 0, line = 1;
  const n = src.length;
  const longAt = (pos) => { RE_LONG.lastIndex = pos; const m = RE_LONG.exec(src); return m; };
  const readLong = (pos, m) => { // returns [text, newPos]
    const close = ']' + m[1] + ']', start = pos + m[0].length, end = src.indexOf(close, start);
    if (end < 0) { notes.push('unterminated long string or comment near line ' + line); return [src.slice(start), n]; }
    return [src.slice(start, end), end + close.length];
  };
  const countNl = s => { let c = 0; for (let k = 0; k < s.length; k++) if (s.charCodeAt(k) === 10) c++; return c; };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c <= ' ') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      const m = src[i + 2] === '[' ? longAt(i + 2) : null;
      if (m) { const [text, np] = readLong(i + 2, m); line += countNl(text); i = np; }
      else { while (i < n && src[i] !== '\n') i++; }
      continue;
    }
    if (c === '"' || c === "'") {
      const startLine = line; let s = '', j = i + 1, closed = false;
      while (j < n) {
        const d = src[j];
        if (d === '\\') {
          const e = src[j + 1];
          if (e === '\n') { line++; s += '\n'; } else s += ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'" })[e] ?? e ?? '';
          j += 2; continue;
        }
        if (d === '\n') break;
        if (d === c) { closed = true; j++; break; }
        s += d; j++;
      }
      if (!closed) notes.push('unterminated string at line ' + startLine);
      toks.push({ t: 's', v: s, line: startLine }); i = j; continue;
    }
    if (c === '[') {
      const m = longAt(i);
      if (m) { const startLine = line, [text, np] = readLong(i, m); line += countNl(text); toks.push({ t: 's', v: text.replace(/^\r?\n/, ''), line: startLine }); i = np; continue; }
    }
    RE_NAME.lastIndex = i;
    let m = RE_NAME.exec(src);
    if (m && m.index === i) { toks.push({ t: 'n', v: m[0], line }); i += m[0].length; continue; }
    RE_NUM.lastIndex = i; m = RE_NUM.exec(src);
    if (m && m.index === i) { toks.push({ t: 'x', v: m[0], line }); i += m[0].length; continue; }
    if (c === '.' && /\d/.test(src[i + 1] || '')) { RE_NUM.lastIndex = i + 1; m = RE_NUM.exec(src); toks.push({ t: 'x', v: '.' + m[0], line }); i += 1 + m[0].length; continue; }
    const three = src.substr(i, 3), two = src.substr(i, 2);
    if (OPS3.has(three)) { toks.push({ t: 'o', v: three, line }); i += 3; continue; }
    if (OPS2.has(two)) { toks.push({ t: 'o', v: two, line }); i += 2; continue; }
    toks.push({ t: 'o', v: c, line }); i++;
  }
  return { toks, notes };
}

// ======================================================================= what the loader offers
const FORGE_API = ['log', 'hook', 'after', 'command', 'tick', 'all', 'find', 'call', 'callx', 'crashtest', 'timer', 'every', 'cancel', 'time', 'store', 'recall', 'describe', 'netdriver', 'cursor', 'settings', 'fs', 'perf', 'guard', 'mods'];
const STD_GLOBALS = new Set(['assert', 'error', 'getmetatable', 'ipairs', 'next', 'pairs', 'pcall', 'xpcall', 'rawequal', 'rawget', 'rawlen', 'rawset', 'select', 'setmetatable',
  'tonumber', 'tostring', 'type', 'print', 'warn', '_G', '_VERSION', 'string', 'table', 'math', 'utf8', 'coroutine', 'os', 'forge', 'self', 'arg']);
// removed from the loader's sandbox (see OpenSafeLibs in loader/proxy.cpp)
const BLOCKED = { io: 'file access', package: 'package loading', debug: 'the debug library', require: 'loading other code', dofile: 'loading other code', loadfile: 'loading other code',
  load: 'running code from text', collectgarbage: 'garbage collector control' };
const OS_ALLOWED = new Set(['time', 'clock', 'date']);
// Lua 5.1 names that do not exist in Lua 5.4 (what the loader embeds)
const LUA51 = { unpack: 'table.unpack', loadstring: null, setfenv: null, getfenv: null, bit32: null, module: 'a plain table', newproxy: null };
const LUA51_FIELDS = { 'table.getn': '#t', 'table.maxn': null, 'math.pow': 'x ^ y', 'math.mod': 'math.fmod or %', 'string.gfind': 'string.gmatch', 'math.ldexp': null, 'math.cosh': null, 'math.sinh': null, 'math.tanh': null, 'math.log10': 'math.log(x, 10)' };
// Features that only work when a [Forge] switch is on
const STRUCT_METHODS = new Set(['array', 'struct', 'members']);
// Providers of shared globals that other mods may rely on
const KNOWN_PROVIDERS = { ForgeNet: 'forgenet', ForgeMenu: 'forgemenu' };
// Per-build restrictions. Empty on purpose: nothing about the 32 vs 64-bit Lua API is known to differ; hooks being switched off
// by a failed 64-bit layout check is detected from forge.log instead. Add { build, api, why } entries here when one is found.
const BUILD_LIMITS = [];
const COMMAND_RESERVED = new Set(['forge']);
const HOOK_TARGET_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;
const STORE_KEY_RE = /^[A-Za-z0-9_-]{1,60}$/;

function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const nearest = (w, list) => { let best = null, bd = 99; for (const x of list) { const e = levenshtein(w.toLowerCase(), x); if (e < bd) { bd = e; best = x; } } return bd <= 3 ? best : null; };

// ======================================================================= static scan of one mod
const scanCache = new Map();
function scanMod(name, source) {
  const key = name + '\0' + sha256(Buffer.from(source));
  const hit = scanCache.get(key); if (hit) return hit;
  const r = scanUncached(name, source);
  if (scanCache.size > 400) scanCache.clear();
  scanCache.set(key, r);
  return r;
}

function scanUncached(name, source) {
  const { toks, notes } = lex(source);
  const T = (i) => toks[i] || { t: '?', v: '', line: 0 };
  const isN = (i, v) => T(i).t === 'n' && (v === undefined || T(i).v === v);
  const isO = (i, v) => T(i).t === 'o' && T(i).v === v;
  const out = { name, notes: [...notes], hooks: [], commands: [], ticks: 0, late: [], globalsDef: new Map(), fieldsDef: new Map(), globalsUsed: new Map(),
    stores: [], issues: [], finds: new Map(), hasSet: false, structUse: [], tokens: toks.length, unbalanced: false };

  // pass 1: names declared local anywhere (scope-insensitive on purpose: avoids false "undefined global" reports)
  const locals = new Set(['self']);
  for (let i = 0; i < toks.length; i++) {
    if (!isN(i)) continue;
    const v = T(i).v;
    if (v === 'local') {
      if (isN(i + 1, 'function')) { if (isN(i + 2)) locals.add(T(i + 2).v); continue; }
      let j = i + 1;
      for (;;) {
        if (!isN(j) || KEYWORDS.has(T(j).v)) break;
        locals.add(T(j).v); j++;
        if (isO(j, '<') && isN(j + 1) && isO(j + 2, '>')) j += 3;
        if (isO(j, ',')) j++; else break;
      }
    } else if (v === 'for') {
      let j = i + 1;
      while (isN(j) && !KEYWORDS.has(T(j).v)) { locals.add(T(j).v); j++; if (isO(j, ',')) j++; else break; }
    } else if (v === 'function') {
      let j = i + 1;
      while (j < toks.length && !isO(j, '(') && j < i + 12) j++;
      if (isO(j, '(')) for (j++; j < toks.length && !isO(j, ')'); j++) if (isN(j)) locals.add(T(j).v);
    }
  }

  // pass 2a: nesting context for every token, assignments and function definitions
  const ctx = new Array(toks.length);       // { fn: function depth, top: innermost opener }
  const writeOnly = new Set();               // token indexes of plain `name =` targets (not reads)
  const stack = [];
  const blkGuards = []; // one Set of "tested for nil" names per open if/do block (kept in step with the 'blk' entries)
  let fnDepth = 0;
  const popBlock = () => {
    while (stack.length) { const s = stack.pop(); if (s === 'fn') { fnDepth--; return true; } if (s === 'blk') { blkGuards.pop(); return true; } }
    return false;
  };
  const condNames = (from) => { // names a condition tests: if X then / X and ... (not "not X")
    const set = new Set();
    for (let j = from; j < toks.length && j < from + 80 && !isN(j, 'then') && !isN(j, 'do'); j++)
      if (isN(j) && !KEYWORDS.has(T(j).v) && !isO(j - 1, '.') && !isO(j - 1, ':') && !isN(j - 1, 'not') && !isO(j + 1, '.') && !isO(j + 1, ':') && !isO(j + 1, '(')) set.add(T(j).v);
    return set;
  };
  const defGlobal = (nm, line, shared) => {
    const prev = out.globalsDef.get(nm);
    if (!prev) out.globalsDef.set(nm, { line, shared });
    else if (!shared) prev.shared = false;
  };
  const defField = (p, line) => { if (!out.fieldsDef.has(p)) out.fieldsDef.set(p, line); };
  const noteChain = (nm, fields, line, rhsShared, plain) => { // a global name or field of a global was assigned
    if (locals.has(nm) || KEYWORDS.has(nm)) return;
    if (nm === '_G' && fields.length) { defGlobal(fields[0], line, false); if (fields.length > 1) defField(fields.slice(0, 3).join('.'), line); return; }
    if (!fields.length) { if (plain) defGlobal(nm, line, rhsShared); return; }
    defField([nm, ...fields].slice(0, 3).join('.'), line);
  };
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    ctx[i] = { fn: fnDepth, top: stack.length ? stack[stack.length - 1] : '', g: blkGuards.length ? blkGuards.slice() : null };
    if (tk.t === 'n') {
      if (tk.v === 'function') {
        if (!(isN(i - 1, 'local'))) { // function Name.a.b:c(...) defines a global function or a field of a global
          let j = i + 1; const names = [];
          while (isN(j) && !KEYWORDS.has(T(j).v)) { names.push(T(j).v); if ((isO(j + 1, '.') || isO(j + 1, ':')) && isN(j + 2)) j += 2; else { j++; break; } }
          if (names.length && isO(j, '(')) noteChain(names[0], names.slice(1), tk.line, false, true);
        }
        stack.push('fn'); fnDepth++;
      } else if (tk.v === 'if' || tk.v === 'do') { stack.push('blk'); blkGuards.push(tk.v === 'if' ? condNames(i + 1) : new Set()); }
      else if (tk.v === 'elseif' && blkGuards.length) { for (const g of condNames(i + 1)) blkGuards[blkGuards.length - 1].add(g); }
      else if (tk.v === 'end') { if (!popBlock()) out.unbalanced = true; }
    } else if (tk.t === 'o') {
      const v = tk.v;
      if (v === '{' || v === '(' || v === '[') stack.push(v);
      else if (v === '}' || v === ')' || v === ']') {
        const want = v === '}' ? '{' : v === ')' ? '(' : '[';
        const at = stack.lastIndexOf(want);
        if (at >= 0) { for (let k = stack.length - 1; k > at; k--) { if (stack[k] === 'fn') fnDepth--; else if (stack[k] === 'blk') blkGuards.pop(); } stack.length = at; }
      } else if (v === '=') {
        const top = stack.length ? stack[stack.length - 1] : '';
        if (top === '' || top === 'fn' || top === 'blk') {
          // walk back over the target list: a.b[i].c, d = ...
          let j = i - 1, guard = 0;
          while (j >= 0 && guard++ < 6) {
            const fields = []; let root = null, bracket = false, k = j;
            for (;;) {
              if (isO(k, ']')) { let d = 0; while (k >= 0) { if (isO(k, ']')) d++; else if (isO(k, '[')) { d--; if (!d) break; } k--; } k--; bracket = true; fields.length = 0; if (k < 0) break; continue; }
              if (!isN(k) || KEYWORDS.has(T(k).v)) break;
              if (isO(k - 1, '.') || isO(k - 1, ':')) { fields.unshift(T(k).v); k -= 2; continue; }
              root = k; break;
            }
            if (root === null) break;
            if (!isN(root - 1, 'local')) {
              const rhsShared = isN(i + 1, T(root).v) && isN(i + 2, 'or');
              if (!fields.length) writeOnly.add(root);
              noteChain(T(root).v, fields, T(root).line, rhsShared, true);
            }
            if (isO(root - 1, ',')) j = root - 2; else break;
          }
        }
      }
    }
  }
  if (stack.some(s => s === 'fn' || s === 'blk')) out.unbalanced = true;

  // function bodies: [startIdx, endIdx] of the `function` handler beginning at idx
  const bodyEnd = (start) => {
    let d = 0;
    for (let k = start; k < toks.length; k++) {
      if (toks[k].t !== 'n') continue;
      const v = toks[k].v;
      if (v === 'function' || v === 'if' || v === 'do') d++;
      else if (v === 'end') { d--; if (d === 0) return k; }
    }
    return toks.length - 1;
  };
  const effectOf = (from, to) => {
    let blocks = false, modifies = false; const args = new Set();
    for (let k = from; k <= to; k++) {
      if (isO(k, ':') && isN(k + 1, 'block') && isO(k + 2, '(')) blocks = true;
      else if (isO(k, ':') && isN(k + 1, 'set') && isO(k + 2, '(')) { modifies = true; if (T(k + 3).t === 's') args.add(T(k + 3).v.replace(/\[\d+\]$/, '')); }
      else if (isN(k, 'forge') && isO(k + 1, '.') && (isN(k + 2, 'call') || isN(k + 2, 'callx') || isN(k + 2, 'store'))) modifies = true;
    }
    return { effect: blocks ? 'blocks' : modifies ? 'modifies' : 'passive', args: [...args] };
  };

  // pass 2b: uses and API calls
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t === 'o' && tk.v === ':' && isN(i + 1) && isO(i + 2, '(')) {
      const m = T(i + 1).v;
      if (m === 'set') out.hasSet = true;
      if (STRUCT_METHODS.has(m)) out.structUse.push({ what: ':' + m + '(', line: tk.line });
    }
    if (tk.t !== 'n' || KEYWORDS.has(tk.v)) continue;
    const prev = T(i - 1), nxt = T(i + 1);
    const afterDot = prev.t === 'o' && (prev.v === '.' || prev.v === ':');
    if (afterDot) {
      // _G.Name reads are guarded (nil instead of an error)
      if (prev.v === '.' && isN(i - 2, '_G') && !writeOnly.has(i)) noteUse(tk.v, tk.line, ctx[i].fn === 0, true);
      continue;
    }
    if (isN(i - 1, 'function') || prev.v === '::' || nxt.v === '::' || isN(i - 1, 'goto') || isN(i - 1, 'local')) continue;
    if (nxt.t === 'o' && nxt.v === '=' && (ctx[i].top === '{' || ctx[i].top === '(')) continue; // table key / named argument
    const v = tk.v;
    // forge API
    if (v === 'forge') {
      if (isO(i + 1, '.') && isN(i + 2)) {
        const api = T(i + 2).v, line = tk.line;
        if (!FORGE_API.includes(api)) {
          const guess = nearest(api, FORGE_API);
          out.issues.push({ code: 'unknown-forge-api', what: 'forge.' + api, line, hint: guess ? 'forge.' + guess : null });
        }
        if (api === 'crashtest') out.issues.push({ code: 'crashtest', what: 'forge.crashtest', line });
        if (api === 'callx') out.structUse.push({ what: 'forge.callx', line });
        const reg = api === 'hook' || api === 'after' || api === 'command' || api === 'tick';
        if (reg && ctx[i].fn > 0) out.late.push({ what: 'forge.' + api, line });
        if ((api === 'hook' || api === 'after' || api === 'command') && isO(i + 3, '(')) {
          const a1 = T(i + 4);
          // handler: after the first argument and a comma
          let hstart = -1, k = i + 5;
          if (isO(k, ',')) { k++; if (isN(k, 'function')) hstart = k; }
          const eff = hstart >= 0 ? effectOf(hstart, bodyEnd(hstart)) : { effect: 'unknown', args: [] };
          if (a1.t === 's') {
            if (api === 'command') out.commands.push({ name: a1.v.toLowerCase(), line });
            else {
              out.hooks.push({ target: a1.v, kind: api === 'hook' ? 'before' : 'after', line, ...eff });
              if (!HOOK_TARGET_RE.test(a1.v)) out.issues.push({ code: 'bad-hook-target', what: a1.v, line });
            }
          } else out.issues.push({ code: 'nonliteral-target', what: 'forge.' + api, line });
        } else if (api === 'tick') out.ticks++;
        else if ((api === 'store' || api === 'recall') && isO(i + 3, '(')) {
          const a1 = T(i + 4);
          if (a1.t === 's') {
            out.stores.push({ key: a1.v, kind: api, line });
            if (!STORE_KEY_RE.test(a1.v)) out.issues.push({ code: 'bad-store-key', what: a1.v, line });
          } else out.issues.push({ code: 'nonliteral-store', what: 'forge.' + api, line });
        } else if (api === 'find' && isO(i + 3, '(') && T(i + 4).t === 's') {
          if (!out.finds.has(T(i + 4).v)) out.finds.set(T(i + 4).v, tk.line);
        }
      } else if (isO(i + 1, ':')) out.issues.push({ code: 'unknown-forge-api', what: 'forge:' + T(i + 2).v, line: tk.line, hint: 'forge.' + T(i + 2).v });
      continue;
    }
    if (locals.has(v)) continue;
    // sandbox and Lua 5.1
    if (Object.hasOwn(BLOCKED, v)) { out.issues.push({ code: 'sandbox', what: v, why: BLOCKED[v], line: tk.line }); continue; }
    if (v === 'os') {
      if (isO(i + 1, '.') && isN(i + 2) && !OS_ALLOWED.has(T(i + 2).v)) out.issues.push({ code: 'sandbox', what: 'os.' + T(i + 2).v, why: 'running programs or touching files', line: tk.line });
      continue;
    }
    if (Object.hasOwn(LUA51, v)) { out.issues.push({ code: 'lua51', what: v, use: LUA51[v], line: tk.line }); continue; }
    if ((v === 'table' || v === 'math' || v === 'string') && isO(i + 1, '.') && isN(i + 2)) {
      const f = v + '.' + T(i + 2).v;
      if (Object.hasOwn(LUA51_FIELDS, f)) out.issues.push({ code: 'lua51', what: f, use: LUA51_FIELDS[f], line: tk.line });
      continue;
    }
    if (STD_GLOBALS.has(v)) continue;
    if (writeOnly.has(i)) continue;
    noteUse(v, tk.line, ctx[i].fn === 0, isGuarded(i));
  }
  function isGuarded(i) {
    if (ctx[i].g && ctx[i].g.some(set => set.has(T(i).v))) return true;
    const nxt = T(i + 1), prev = T(i - 1);
    if (nxt.t === 'n' && (nxt.v === 'and' || nxt.v === 'or' || nxt.v === 'then' || nxt.v === 'do')) return true;
    if (nxt.t === 'o' && (nxt.v === '~=' || nxt.v === '==')) return true;
    if (prev.t === 'n' && prev.v === 'and' && isN(i - 2, T(i).v)) return true; // X and X.f()
    return false;
  }
  function noteUse(v, line, top, guarded) {
    if (STD_GLOBALS.has(v)) return;
    let u = out.globalsUsed.get(v);
    if (!u) out.globalsUsed.set(v, u = { line, topLine: 0, unguardedLine: 0, topUnguardedLine: 0 });
    if (top && !u.topLine) u.topLine = line;
    if (!guarded && !u.unguardedLine) u.unguardedLine = line;
    if (!guarded && top && !u.topUnguardedLine) u.topUnguardedLine = line;
  }
  // using a name the mod defines itself is not a dependency on another mod
  for (const g of out.globalsDef.keys()) out.globalsUsed.delete(g);
  return out;
}

// ======================================================================= analysis across mods
const SEV = { error: 0, warning: 1, info: 2 };
const bump = (sev, by) => (by <= 0 ? sev : sev === 'error' ? 'warning' : 'info');
const hookOverlap = (a, b) => a === b ? 'same' : (!a.includes('.') && b.endsWith('.' + a)) || (!b.includes('.') && a.endsWith('.' + b)) ? 'generic' : null;
const sortKey = n => n.toLowerCase();

// mods: [{name, source, enabled, state?, error?, problems?}]; opts: { build, structsOn, hooksOff, hooksOffWhy }
function analyze(mods, opts = {}) {
  const build = opts.build || '32';
  const findings = [];
  const add = (severity, code, title, o = {}) => findings.push({ severity, code, title, mods: [], detail: '', fix: '', build, ...o });
  const scans = new Map();
  for (const m of mods) scans.set(m.name, scanMod(m.name, m.source || ''));
  const enabled = mods.filter(m => m.enabled !== false).sort((a, b) => sortKey(a.name) < sortKey(b.name) ? -1 : sortKey(a.name) > sortKey(b.name) ? 1 : 0);
  const order = new Map(enabled.map((m, i) => [m.name, i]));
  const on = enabled.map(m => scans.get(m.name));
  const loadsBefore = (a, b) => order.get(a) < order.get(b);

  // per-mod problems
  for (const m of mods) {
    const s = scans.get(m.name), isOn = m.enabled !== false;
    const tag = isOn ? '' : ' (switched off)';
    if (m.state === 'failed') add('error', 'load-failed', `${m.name} failed to load`, { mods: [m.name], detail: m.error || 'The loader reported an error.', fix: 'Open the mod on the Mods page, fix the line named in the error, or switch it off.' });
    if (m.problems && m.problems.length) add('warning', 'runtime-errors', `${m.name} raised errors in the game`, { mods: [m.name], detail: m.problems.join('\n'), fix: 'Check forge.log; hooks that fail 20 times are switched off by the loader.' });
    if (s.unbalanced || s.notes.length) add('warning', 'syntax-suspect', `${m.name}${tag} may have a syntax problem`, { mods: [m.name], detail: [...s.notes, s.unbalanced ? 'The number of function/if/do blocks and "end"s does not match.' : ''].filter(Boolean).join(' '), fix: 'Look for a missing "end", ")" or closing quote. The loader log shows the exact error when it loads.' });
    if (!isOn) continue;
    for (const it of s.issues) {
      const at = `line ${it.line}`;
      if (it.code === 'sandbox') add('error', 'sandbox', `${m.name} uses ${it.what} (${at})`, { mods: [m.name], detail: `The loader's sandbox removes ${it.why}; this raises an error as soon as the code runs.`, fix: it.what === 'io' || it.what.startsWith('os.') ? 'Use forge.store / forge.recall to keep data between games.' : 'Remove it; mods are one self-contained file each. Share code through a global table (see ForgeNet) instead of require.' });
      else if (it.code === 'lua51') add('error', 'lua51', `${m.name} uses ${it.what}, which is not in Lua 5.4 (${at})`, { mods: [m.name], detail: 'The loader embeds Lua 5.4; this name is from Lua 5.1 and is nil.', fix: it.use ? `Use ${it.use}.` : 'Rewrite it with the current standard library.' });
      else if (it.code === 'unknown-forge-api' && opts.apiSource && opts.apiSource.has(it.what.replace(/^forge[.:]/, ''))) {
        if (opts.apiMissingInBuild && opts.apiMissingInBuild.has(it.what.replace(/^forge[.:]/, ''))) add('error', 'api-not-built', `${m.name} uses ${it.what}, which the installed ${build}-bit loader (dinput8.dll) does not have yet (${at})`, { mods: [m.name], detail: 'The loader source has this function, but the dinput8.dll in this build was made before it was added.', fix: 'Rebuild the loader (loader\\build.sh all) and copy the new dinput8.dll into the game folder.' });
      }
      else if (it.code === 'unknown-forge-api') add('error', 'unknown-api', `${m.name} calls ${it.what}, which this loader does not have (${at})`, { mods: [m.name], detail: 'Known: ' + FORGE_API.map(x => 'forge.' + x).join(', '), fix: it.hint ? `Did you mean ${it.hint}?` : 'The mod was written for a newer loader, or the name is mistyped.' });
      else if (it.code === 'crashtest') add('warning', 'crashtest', `${m.name} can crash the game on purpose (${at})`, { mods: [m.name], detail: 'forge.crashtest() is a crash-report test and only runs with CrashTest=1 in forge.ini.', fix: 'Remove it unless you are testing crash reports.' });
      else if (it.code === 'bad-hook-target') add('warning', 'bad-hook-target', `${m.name} hooks "${it.what}", which is not Class.Function (${at})`, { mods: [m.name], detail: 'Names are "Class.Function" or just "Function". A space, extra dot or empty part never matches.', fix: 'Check the spelling against the game script function name.' });
      else if (it.code === 'nonliteral-target') add('info', 'nonliteral-target', `${m.name}: ${it.what} gets its target from a variable (${at})`, { mods: [m.name], detail: 'The checker cannot see which function it hooks, so conflicts are not checked for it.' });
      else if (it.code === 'bad-store-key') add('error', 'bad-store-key', `${m.name} stores under "${it.what}" (${at})`, { mods: [m.name], detail: 'Stored names may use letters, digits, - and _ only, up to 60 characters.', fix: 'Rename the key.' });
      else if (it.code === 'nonliteral-store') add('info', 'nonliteral-store', `${m.name}: ${it.what} uses a computed key (${at})`, { mods: [m.name], detail: 'Stored-key clashes with other mods cannot be checked for it.' });
    }
    for (const l of s.late) add('warning', 'late-register', `${m.name} calls ${l.what} inside a function (line ${l.line})`, { mods: [m.name], detail: 'Hooks, commands and per-frame code should be registered when the file loads; later registrations can be ignored or double up after "forge reload".', fix: 'Move the call to the top level of the file.' });
    if (s.structUse.length && !opts.structsOn) {
      const w = s.structUse[0];
      add('error', 'needs-structs', `${m.name} uses ${w.what} but Structs is switched off (line ${w.line})`, { mods: [m.name], detail: 'Struct and list access needs Structs=1 under [Forge] in forge.ini; with it off these calls raise "switched off".', fix: 'Set Structs=1 in forge.ini (Mods page > settings) and type "forge reload".' });
    }
    if (opts.hooksOff && s.hooks.length) add('error', 'hooks-off', `${m.name} hooks do nothing on the ${build}-bit build`, { mods: [m.name], detail: opts.hooksOffWhy || 'The loader switched hooks off after a failed engine check (see forge.log).', fix: 'Use the 32-bit build, or update the loader for this game version.' });
    for (const lim of BUILD_LIMITS) if (lim.build === build && s.issues.concat(s.hooks.map(h => ({ what: h.target }))).some(x => x.what === lim.api)) add('warning', 'build-limit', `${m.name} uses ${lim.api}, not available on the ${build}-bit build`, { mods: [m.name], detail: lim.why });
  }

  // hooks
  const byTarget = new Map();
  for (const s of on) for (const h of s.hooks) { if (!byTarget.has(h.target)) byTarget.set(h.target, []); byTarget.get(h.target).push({ mod: s.name, ...h }); }
  const seenPair = new Set();
  const targets = [...byTarget.keys()].sort();
  for (let ai = 0; ai < targets.length; ai++) for (let bi = ai; bi < targets.length; bi++) {
    const rel = hookOverlap(targets[ai], targets[bi]);
    if (!rel) continue;
    const list = ai === bi ? byTarget.get(targets[ai]) : [...byTarget.get(targets[ai]), ...byTarget.get(targets[bi])];
    // worst pairwise severity among different mods
    let worst = null, why = '', args = new Set();
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      const p = list[x], q = list[y];
      if (p.mod === q.mod || (rel === 'generic' && p.target === q.target)) continue;
      const same = p.kind === q.kind;
      let sev = 'info', w = '';
      if (same && p.effect === 'blocks' && q.effect === 'blocks') { sev = 'error'; w = 'both cancel the call'; }
      else if (same && ((p.effect === 'blocks' && q.effect === 'modifies') || (q.effect === 'blocks' && p.effect === 'modifies'))) { sev = 'warning'; w = 'one cancels the call, the other changes it'; }
      else if (same && p.effect === 'modifies' && q.effect === 'modifies') {
        const shared = p.args.filter(a => q.args.includes(a));
        if (shared.length) { sev = 'warning'; w = 'both change ' + shared.join(', '); shared.forEach(a => args.add(a)); } else { sev = 'info'; w = 'both change arguments (different ones)'; }
      } else if (p.effect === 'blocks' || q.effect === 'blocks') { sev = 'info'; w = 'one cancels the call, before/after run in different phases'; }
      else if (p.effect === 'unknown' || q.effect === 'unknown') { sev = 'info'; w = 'handler is not an inline function; side effects unknown'; }
      else { sev = 'info'; w = 'both only observe the call'; }
      if (rel === 'generic') sev = bump(sev, 1);
      if (!worst || SEV[sev] < SEV[worst]) { worst = sev; why = w; }
    }
    if (!worst) continue;
    const names = [...new Set(list.map(x => x.mod))];
    const sig = names.slice().sort().join(',') + '|' + (rel === 'generic' ? [targets[ai], targets[bi]].sort().join('~') : targets[ai]);
    if (seenPair.has(sig)) continue; seenPair.add(sig);
    const label = rel === 'generic' ? `${targets[ai]} / ${targets[bi]}` : targets[ai];
    add(worst, 'hook-conflict', `${names.join(' and ')} both hook ${label}`, {
      mods: names, detail: why + (args.size ? ` (${[...args].join(', ')})` : '') + '. Hooks run in load order: ' + names.sort((a, b) => order.get(a) - order.get(b)).join(' then ') + '.',
      fix: worst === 'info' ? 'Usually harmless; check only if behaviour looks wrong.' : 'Switch one of the two off, or merge the logic into one mod so the result does not depend on load order.' });
  }

  // commands
  const byCmd = new Map();
  for (const s of on) for (const c of s.commands) { if (!byCmd.has(c.name)) byCmd.set(c.name, []); byCmd.get(c.name).push({ mod: s.name, line: c.line }); }
  for (const [cmd, list] of byCmd) {
    const names = [...new Set(list.map(x => x.mod))];
    if (names.length > 1) add('error', 'command-conflict', `Console command "${cmd}" is defined by ${names.join(' and ')}`, { mods: names, detail: 'Only one handler can answer the command. They load in this order: ' + names.sort((a, b) => order.get(a) - order.get(b)).join(', ') + '.', fix: 'Rename the command in one of the mods or switch one off.' });
    else if (list.length > 1) add('warning', 'command-duplicate', `${names[0]} defines command "${cmd}" ${list.length} times`, { mods: names, detail: `Lines ${list.map(x => x.line).join(', ')}.`, fix: 'Remove the duplicate.' });
    if (COMMAND_RESERVED.has(cmd)) add('warning', 'command-reserved', `${names.join(', ')} defines "${cmd}", which the loader already uses`, { mods: names, detail: '"forge reload" and friends are loader commands.', fix: 'Pick another name.' });
  }

  // globals and their fields
  const defs = new Map(); // global -> [{mod, shared, line}]
  for (const s of scans.values()) { /* all mods, so disabled providers can be named */ for (const [g, d] of s.globalsDef) { if (!defs.has(g)) defs.set(g, []); defs.get(g).push({ mod: s.name, ...d, on: order.has(s.name) }); } }
  for (const [g, list] of defs) {
    const act = list.filter(x => x.on);
    if (act.length < 2) continue;
    const plain = act.filter(x => !x.shared);
    if (plain.length >= 2) add('error', 'global-clash', `Global "${g}" is assigned by ${plain.map(x => x.mod).join(' and ')}`, { mods: plain.map(x => x.mod), detail: 'The mod loaded last replaces the earlier value, so the other mod breaks.', fix: `Make it a "local", or share it as "${g} = ${g} or {}" if it is meant to be common.` });
    else if (plain.length === 1) add('warning', 'global-clash', `Global "${g}" is shared by ${act.map(x => x.mod).join(', ')} but ${plain[0].mod} assigns it outright`, { mods: act.map(x => x.mod), detail: 'Whichever loads later wins; an outright assignment after a shared table discards it.', fix: `Use "${g} = ${g} or {}" in ${plain[0].mod}.` });
  }
  const fields = new Map();
  for (const s of on) for (const [p, line] of s.fieldsDef) { if (!fields.has(p)) fields.set(p, []); fields.get(p).push({ mod: s.name, line }); }
  for (const [p, list] of fields) {
    const names = [...new Set(list.map(x => x.mod))];
    if (names.length > 1) add('warning', 'field-clash', `${p} is defined by ${names.join(' and ')}`, { mods: names, detail: 'Both write this field of a shared table; the later load wins.', fix: 'Rename one of them or have only one mod define it.' });
  }

  // stored data files: <mod>-<key>.lua, so a mod called "a" with key "b-c" meets a mod "a-b" with key "c"
  const files = new Map();
  for (const s of on) for (const st of s.stores) { if (!STORE_KEY_RE.test(st.key)) continue; const f = (s.name.replace(/[^A-Za-z0-9_-]/g, '') + '-' + st.key).toLowerCase(); if (!files.has(f)) files.set(f, new Set()); files.get(f).add(s.name + ':' + st.key); }
  for (const [f, set] of files) if (set.size > 1) {
    const mm = [...new Set([...set].map(x => x.split(':')[0]))];
    if (mm.length > 1) add('warning', 'store-clash', `Stored data "${f}.lua" is used by ${mm.join(' and ')}`, { mods: mm, detail: 'Stored data lives in ForgeMods\\data\\<mod>-<key>.lua; these two combinations give the same file name.', fix: 'Change one key so the file names differ.' });
  }

  // same game objects looked up and written by several mods
  const findMap = new Map();
  for (const s of on) if (s.hasSet) for (const p of s.finds.keys()) { if (!findMap.has(p)) findMap.set(p, []); findMap.get(p).push(s.name); }
  for (const [p, names] of findMap) if (names.length > 1) add('info', 'shared-object', `${names.join(' and ')} both look up ${p} and write properties`, { mods: names, detail: 'If they set the same property, the later write wins.', fix: 'Only worth a look if the object behaves oddly.' });

  // dependencies and load order
  const used = new Map(); // global -> [{mod, u}]
  for (const s of on) for (const [g, u] of s.globalsUsed) { if (!used.has(g)) used.set(g, []); used.get(g).push({ mod: s.name, u }); }
  for (const [g, list] of used) {
    const prov = (defs.get(g) || []).filter(x => !list.some(l => l.mod === x.mod));
    const activeProv = prov.filter(x => x.on), offProv = prov.filter(x => !x.on);
    const consumers = list.filter(l => !defs.get(g)?.some(d => d.mod === l.mod));
    if (!consumers.length) continue;
    if (!activeProv.length) {
      const allGuarded = consumers.every(c => !c.u.unguardedLine);
      const names = consumers.map(c => c.mod), first = consumers[0];
      const provName = offProv[0]?.mod || (KNOWN_PROVIDERS[g] ? KNOWN_PROVIDERS[g] + '.lua' : null);
      if (offProv.length) add(allGuarded ? 'info' : 'error', 'dep-disabled', `${names.join(', ')} ${allGuarded ? 'can use' : 'needs'} ${g}, which ${offProv[0].mod} provides but is switched off`, { mods: [...names, offProv[0].mod], detail: `${g} is not defined while ${offProv[0].mod} is off.`, fix: `Switch ${offProv[0].mod} on.` });
      else if (KNOWN_PROVIDERS[g]) add(allGuarded ? 'info' : 'error', 'dep-missing', `${names.join(', ')} ${allGuarded ? 'optionally uses' : 'requires'} ${g} (${provName}), which is not installed`, { mods: names, detail: `First use at line ${first.u.unguardedLine || first.u.line} of ${first.mod}.`, fix: 'Install the forge-starter package (it contains forgenet and forgemenu).' });
      else add(allGuarded ? 'info' : 'warning', 'undefined-global', `${names.join(', ')} uses "${g}", which no mod defines`, { mods: names, detail: `Line ${first.u.unguardedLine || first.u.line} of ${first.mod}. Reading an undefined global gives nil; calling it raises an error.`, fix: 'A typo (add "local"), or a helper mod that is not installed.' });
      continue;
    }
    for (const c of consumers) {
      const late = activeProv.filter(p => !loadsBefore(p.mod, c.mod)); // provider loads after the consumer
      if (late.length && activeProv.every(p => !loadsBefore(p.mod, c.mod)) && c.u.topLine) {
        const hard = !!c.u.topUnguardedLine;
        add(hard ? 'error' : 'warning', 'load-order', `${c.mod} uses ${g} while its file loads, but ${late[0].mod} loads after it`, { mods: [c.mod, late[0].mod],
          detail: `Mods load in file-name order (${enabled.map(m => m.name).join(', ')}). ${g} does not exist yet at line ${c.u.topUnguardedLine || c.u.topLine} of ${c.mod}.`,
          fix: `Move the ${g} calls into a function that runs later (a hook, command or forge.timer), or rename the mods so ${late[0].mod} sorts first.` });
      }
    }
  }

  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.code.localeCompare(b.code) || (a.mods[0] || '').localeCompare(b.mods[0] || '') || a.title.localeCompare(b.title));
  const summary = { errors: 0, warnings: 0, infos: 0 };
  for (const f of findings) summary[f.severity === 'error' ? 'errors' : f.severity === 'warning' ? 'warnings' : 'infos']++;
  const overview = mods.map(m => {
    const s = scans.get(m.name);
    return { name: m.name, enabled: m.enabled !== false, loadOrder: order.has(m.name) ? order.get(m.name) + 1 : null, state: m.state || 'unseen',
      hooks: s.hooks.map(h => ({ target: h.target, kind: h.kind, effect: h.effect, line: h.line })), commands: s.commands.map(c => c.name), ticks: s.ticks,
      globals: [...s.globalsDef].map(([g, d]) => ({ name: g, shared: d.shared })), fields: [...s.fieldsDef.keys()],
      uses: [...s.globalsUsed.keys()], stores: [...new Set(s.stores.map(x => x.key))], finds: [...s.finds.keys()].slice(0, 20) };
  });
  return { build, findings, summary, mods: overview, loadOrder: enabled.map(m => m.name) };
}

// ======================================================================= the extension
module.exports = function createWorkshop(ctx) {
  const { builds, mods: mods32 } = ctx;
  const ROOT = ctx.root, DATA = ctx.data;
  const BUNDLED = path.join(ROOT, 'packages');
  const USER = path.join(DATA, 'workshop');
  const SETTINGS = path.join(USER, 'settings.json');
  const SAFE_STATE = path.join(DATA, 'safe-mode-state.json');
  const REMOTE = path.join(USER, 'remote-index.json');
  const fetchImpl = ctx.workshopFetch || defaultFetch;
  const normBuild = b => { const s = b === undefined || b === null || b === '' ? '32' : String(b); if (!BUILDS.includes(s)) throw fail('Unknown build; use 32 or 64.'); return s; };
  const modsFor = b => (builds && builds.modsFor ? builds.modsFor(b) : mods32);
  const packsFor = b => builds.packsFor(b);
  const needClosed = () => { if (ctx.gameRunning && ctx.gameRunning()) throw fail('Close Dungeon Defenders first. The loader reads forge.ini when the game starts.'); };
  const cmpVer = require('../modpack').internals.cmpVer;
  const iniFns = require('../mods').internals;

  // ---------------- ini (byte-preserving, like mods.js) ----------------
  function readIni(b) {
    const f = modsFor(b).paths.INI;
    if (!exists(f)) return '';
    const st = fs.statSync(f); if (st.size > 1024 * 1024) throw fail('forge.ini is unexpectedly large; not touching it.');
    const buf = fs.readFileSync(f);
    if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw fail('forge.ini is saved as UTF-16; edit it by hand.');
    return buf.toString('latin1');
  }
  function writeIni(b, text) {
    const m = modsFor(b).paths; fs.mkdirSync(m.FORGE, { recursive: true });
    for (let i = 0; ; i++) {
      try { return safe.write(m.INI, Buffer.from(text, 'latin1')); }
      catch (e) { if (i >= 4 || !/EPERM|EBUSY|EACCES/.test(e.code || '')) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60); }
    }
  }

  // ---------------- compatibility checker ----------------
  // forge.* functions the loader source defines beyond the built-in list (the loader grows), and which of them the installed dll has
  const srcCache = { key: '', names: new Set() };
  function loaderSourceApi() {
    const f = path.join(ROOT, 'loader', 'proxy.cpp');
    try {
      const st = fs.statSync(f), key = st.mtimeMs + ':' + st.size;
      if (srcCache.key !== key) {
        const text = fs.readFileSync(f, 'latin1'), at = text.indexOf('luaL_Reg forge[]'), names = new Set();
        if (at >= 0) { const end = text.indexOf('{nullptr', at); for (const m of text.slice(at, end > 0 ? end : at + 3000).matchAll(/\{"([A-Za-z_]\w*)"\s*,/g)) names.add(m[1]); }
        srcCache.key = key; srcCache.names = names;
      }
    } catch { /* no loader source here */ }
    return srcCache.names;
  }
  function loaderApi(b) {
    const names = loaderSourceApi(), extra = new Set([...names].filter(n => !FORGE_API.includes(n))), missing = new Set();
    if (extra.size) {
      try { const dll = fs.readFileSync(modsFor(b).paths.LOADER); for (const n of extra) if (!dll.includes(Buffer.from('\0' + n + '\0', 'latin1'))) missing.add(n); } catch { /* no dll: reported elsewhere */ }
    }
    return { source: extra, missing };
  }
  function readLogTail(b) {
    try { return modsFor(b).log(new URLSearchParams('lines=1000')).lines; } catch { return []; }
  }
  function installedSources(b) {
    const m = modsFor(b), listed = m.list().mods, out = [], unreadable = [];
    for (const x of listed) {
      let source = '';
      try { source = m.source(x.name).source; } catch (e) { unreadable.push({ name: x.name, error: e.message }); continue; }
      out.push({ name: x.name, source, enabled: x.enabled, state: x.status.state, error: x.status.error, problems: x.status.problems });
    }
    return { mods: out, unreadable };
  }
  function compat(b) {
    const { mods, unreadable } = installedSources(b);
    const ini = readIni(b);
    const structs = iniFns.iniGet(ini, 'Forge', 'Structs');
    const lines = readLogTail(b);
    let start = -1; lines.forEach((l, i) => { if (/Forge loader started/.test(l)) start = i; });
    const since = lines.slice(start < 0 ? 0 : start);
    const off = since.find(l => /layout check failed/i.test(l));
    const api = loaderApi(b);
    const r = analyze(mods, { build: b, structsOn: !!structs, hooksOff: !!off, hooksOffWhy: off ? off.replace(/^\[[\d:]+\]\s*/, '') : '', apiSource: api.source, apiMissingInBuild: api.missing });
    for (const u of unreadable) r.findings.push({ severity: 'info', code: 'unreadable', title: `${u.name} could not be read`, mods: [u.name], detail: u.error, fix: '', build: b });
    r.settings = { structs: !!structs, safeMode: !!iniFns.iniGet(ini, 'Forge', 'SafeMode') };
    r.generated = new Date().toISOString();
    return r;
  }

  // ---------------- safe mode ----------------
  const loaderCache = new Map();
  function loaderKnowsSafeMode(b) { // looks for the setting name in the loader dll (ascii or utf-16)
    const f = modsFor(b).paths.LOADER;
    try {
      const st = fs.statSync(f), key = st.mtimeMs + ':' + st.size, hit = loaderCache.get(f);
      if (hit && hit.key === key) return hit.v;
      const buf = fs.readFileSync(f);
      const v = buf.includes(Buffer.from('SafeMode', 'latin1')) || buf.includes(Buffer.from('SafeMode', 'utf16le'));
      loaderCache.set(f, { key, v }); return v;
    } catch { return null; }
  }
  const readState = () => { const j = safe.readJson(SAFE_STATE, {}); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; };
  const writeState = j => { fs.mkdirSync(path.dirname(SAFE_STATE), { recursive: true }); safe.write(SAFE_STATE, JSON.stringify(j, null, 1)); };
  function safeStatus() {
    const st = readState(), out = { builds: {}, stateFile: SAFE_STATE };
    for (const b of BUILDS) {
      let ini = '', err = '';
      try { ini = readIni(b); } catch (e) { err = e.message; }
      let list = []; try { list = modsFor(b).list().mods; } catch { /* no folder */ }
      const s = st[b];
      out.builds[b] = { build: b, safeMode: !!iniFns.iniGet(ini, 'Forge', 'SafeMode'), loaderInstalled: exists(modsFor(b).paths.LOADER), loaderKnowsSafeMode: loaderKnowsSafeMode(b),
        mods: list.length, enabledMods: list.filter(m => m.enabled).length, saved: s ? { at: s.at, count: Object.keys(s.previous || {}).length, wasEnabled: Object.values(s.previous || {}).filter(v => v !== 0).length } : null, error: err };
    }
    return out;
  }
  function setSafeMode(b, on) {
    if (typeof on !== 'boolean') throw fail('enabled must be true or false.');
    writeIni(b, iniFns.iniSet(readIni(b), 'Forge', 'SafeMode', on ? 1 : 0));
    return { build: b, safeMode: on };
  }
  function disableAll(b) {
    const list = modsFor(b).list().mods;
    if (!list.length) throw fail('There are no mods in the ' + b + '-bit build.');
    let ini = readIni(b);
    const state = readState(), prev = state[b] ? { ...state[b].previous } : {};
    const done = [], skipped = [];
    for (const m of list) {
      if (!m.manageable) { skipped.push(m.name); continue; }
      if (!Object.hasOwn(prev, m.name)) { const v = iniFns.iniGet(ini, 'Mods', m.name); prev[m.name] = v === undefined ? null : v; }
      ini = iniFns.iniSet(ini, 'Mods', m.name, 0); done.push(m.name);
    }
    // state first: if the ini write then fails, a restore is still possible (it only sets recorded values)
    state[b] = { at: state[b] ? state[b].at : new Date().toISOString(), updated: new Date().toISOString(), previous: prev };
    writeState(state);
    writeIni(b, ini);
    return { build: b, disabled: done, skipped, saved: Object.keys(prev).length };
  }
  function restoreSet(b) {
    const state = readState(), s = state[b];
    if (!s || !s.previous) throw fail('There is no saved set of mods to restore for the ' + b + '-bit build.');
    let ini = readIni(b); const restored = [];
    for (const [name, v] of Object.entries(s.previous)) {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(name)) continue;
      ini = iniFns.iniSet(ini, 'Mods', name, v === null ? 1 : v); restored.push(name);
    }
    writeIni(b, ini);
    delete state[b]; writeState(state);
    return { build: b, restored };
  }

  // ---------------- package index ----------------
  const settingsDefaults = { indexUrl: '', fetchEnabled: false };
  function readSettings() {
    const j = safe.readJson(SETTINGS, {});
    return { ...settingsDefaults, indexUrl: typeof j.indexUrl === 'string' ? j.indexUrl.slice(0, 300) : '', fetchEnabled: j.fetchEnabled === true };
  }
  function writeSettings(b) {
    const cur = readSettings(), next = { ...cur };
    if (b.indexUrl !== undefined) {
      const u = String(b.indexUrl).trim();
      if (u && !/^https:\/\/[^\s]+$/i.test(u)) throw fail('The index address must start with https://');
      next.indexUrl = u;
    }
    if (b.fetchEnabled !== undefined) { if (typeof b.fetchEnabled !== 'boolean') throw fail('fetchEnabled must be true or false.'); next.fetchEnabled = b.fetchEnabled; }
    fs.mkdirSync(USER, { recursive: true }); safe.write(SETTINGS, JSON.stringify(next, null, 1));
    return next;
  }

  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  function cleanEntry(e) { // one entry of an index.json, validated and size-limited
    if (!e || typeof e !== 'object' || !ID_RE.test(e.id || '')) return null;
    const tags = Array.isArray(e.tags) ? [...new Set(e.tags.filter(t => typeof t === 'string' && /^[\w -]{1,30}$/.test(t)).map(t => t.toLowerCase()))].slice(0, 12) : [];
    const url = typeof e.url === 'string' && /^https:\/\/[^\s]{1,400}$/i.test(e.url) ? e.url : '';
    const bl = Array.isArray(e.builds) ? e.builds.map(String).filter(x => BUILDS.includes(x)) : [];
    return { id: e.id, name: str(e.name, 80) || e.id, version: VER_RE.test(e.version || '') ? e.version : '', author: str(e.author, 80), description: str(e.description, 300),
      tags, mods: Array.isArray(e.mods) ? e.mods.filter(x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(x)).slice(0, 200) : [], builds: bl, file: /^[\w.-]{1,120}\.forgemod$/i.test(e.file || '') ? e.file : '',
      sha256: /^[a-f0-9]{64}$/i.test(e.sha256 || '') ? e.sha256.toLowerCase() : '', url, homepage: typeof e.homepage === 'string' && /^https:\/\/[^\s]{1,300}$/i.test(e.homepage) ? e.homepage : '' };
  }
  function readIndexFile(f, origin) {
    if (!exists(f)) return { entries: [], error: '' };
    try {
      const st = fs.statSync(f); if (st.size > MAX_INDEX) return { entries: [], error: path.basename(f) + ' is too large' };
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const arr = Array.isArray(j) ? j : Array.isArray(j && j.packages) ? j.packages : null;
      if (!arr) return { entries: [], error: path.basename(f) + ' has no "packages" list' };
      return { entries: arr.slice(0, 500).map(cleanEntry).filter(Boolean).map(e => ({ ...e, origin })), error: '', meta: j && !Array.isArray(j) ? { name: str(j.name, 80), generated: str(j.generated, 40) } : {} };
    } catch (e) { return { entries: [], error: path.basename(f) + ': ' + e.message }; }
  }

  const kindsOf = (sources, names) => {
    const kinds = new Set();
    for (const n of names) {
      const s = sources[n] || '', c = (() => { const sc = scanMod(n, s); return sc; })();
      if (/UserEquipmentName|\bcatalog\b/.test(s) || c.commands.some(x => x.name === 'item')) kinds.add('items');
      if (/CampaignLevelEntries/.test(s) || c.commands.some(x => ['map', 'maps', 'mission'].includes(x.name))) kinds.add('maps');
      if (c.hooks.some(h => /PostRender/.test(h.target))) kinds.add('hud');
      if (c.commands.length) kinds.add('commands');
      if (c.hooks.some(h => /TakeDamage|Died/.test(h.target))) kinds.add('gameplay');
    }
    return [...kinds];
  };

  const pkgCache = new Map();
  function readPackageFile(file, source) {
    const st = fs.statSync(file), key = st.mtimeMs + ':' + st.size, hit = pkgCache.get(file);
    if (hit && hit.key === key) return hit.v;
    let v;
    try {
      if (st.size > MAX_PACKAGE) throw fail('That package is too big.');
      const buf = fs.readFileSync(file);
      const { manifest, sources } = packsFor('32')._open({ data: buf.toString('base64') });
      v = { ok: true, file, base: path.basename(file), source, size: st.size, sha256: sha256(buf), manifest, sources, kinds: kindsOf(sources, manifest.mods) };
    } catch (e) { v = { ok: false, file, base: path.basename(file), source, error: e.message, size: st.size }; }
    pkgCache.set(file, { key, v }); return v;
  }
  function scanDirs() {
    const files = [];
    for (const [dir, source] of [[BUNDLED, 'bundled'], [USER, 'user']]) {
      let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
      for (const n of names.sort()) if (/\.forgemod$/i.test(n)) { const f = path.join(dir, n); try { if (fs.statSync(f).isFile()) files.push(readPackageFile(f, source)); } catch { /* vanished */ } }
    }
    return files;
  }

  function verdictFor(b, pkg, rep, entry) {
    const reasons = []; let state = 'ok';
    const worse = (s) => { if (s === 'bad' || (s === 'warn' && state === 'ok')) state = s; };
    const m = pkg.manifest, allowed = Array.isArray(m.builds) && m.builds.length ? m.builds.map(String) : entry.indexBuilds;
    if (allowed && allowed.length && !allowed.includes(b)) { reasons.push(`Made for the ${allowed.join(' / ')}-bit game only.`); worse('bad'); }
    if (rep.conflictsWith.length) { reasons.push('Conflicts with installed: ' + rep.conflictsWith.join(', ')); worse('bad'); }
    if (rep.missingDepends.length) { reasons.push('Needs packages: ' + rep.missingDepends.join(', ')); worse('warn'); }
    if (rep.relation === 'downgrade') { reasons.push('Older than the installed version ' + rep.installedVersion); worse('warn'); }
    if (rep.risky.length) { reasons.push('Uses risky features: ' + rep.risky.join('; ')); worse('warn'); }
    const ov = rep.mods.flatMap(x => x.overlaps.map(o => `${x.name} overlaps ${o.mod}`));
    if (ov.length) { reasons.push('Overlaps installed mods: ' + ov.slice(0, 4).join('; ')); worse('warn'); }
    // analyse what the install would look like
    try {
      const have = installedSources(b).mods.filter(x => !m.mods.includes(x.name));
      const merged = [...have, ...m.mods.map(n => ({ name: n, source: pkg.sources[n], enabled: true }))];
      const ini = readIni(b), structs = iniFns.iniGet(ini, 'Forge', 'Structs');
      const api = loaderApi(b), a = analyze(merged, { build: b, structsOn: !!structs, apiSource: api.source, apiMissingInBuild: api.missing });
      for (const f of a.findings) if (f.mods.some(x => m.mods.includes(x)) && f.severity !== 'info' && !['dep-missing', 'dep-disabled'].includes(f.code)) { reasons.push(f.title); worse(f.severity === 'error' ? 'bad' : 'warn'); }
    } catch { /* analysis is advisory */ }
    if (!exists(modsFor(b).paths.LOADER)) { reasons.push(`The ${b}-bit loader (dinput8.dll) is not installed yet.`); worse('warn'); }
    return { state, reasons: [...new Set(reasons)].slice(0, 8) };
  }

  function listPackages(q) {
    const files = scanDirs(), settings = readSettings();
    const idx = [readIndexFile(path.join(BUNDLED, 'index.json'), 'bundled'), readIndexFile(path.join(USER, 'index.json'), 'local'), readIndexFile(REMOTE, 'remote')];
    const entries = new Map(), problems = [];
    for (const f of files) {
      if (!f.ok) { problems.push({ file: f.base, source: f.source, error: f.error }); continue; }
      const id = f.manifest.id; if (!entries.has(id)) entries.set(id, { id, files: [], idx: [] });
      entries.get(id).files.push(f);
    }
    for (const r of idx) { if (r.error) problems.push({ file: 'index', source: 'index', error: r.error }); for (const e of r.entries) { if (!entries.has(e.id)) entries.set(e.id, { id: e.id, files: [], idx: [] }); entries.get(e.id).idx.push(e); } }
    const reg = {}; for (const b of BUILDS) { try { reg[b] = Object.fromEntries(packsFor(b).list().packages.map(p => [p.id, p])); } catch { reg[b] = {}; } }
    const out = [];
    for (const [id, e] of entries) {
      e.files.sort((a, b) => cmpVer(b.manifest.version, a.manifest.version) || (a.source === 'user' ? -1 : 1));
      const pkg = e.files[0], ix = e.idx[0] || null, m = pkg && pkg.manifest;
      const tags = [...new Set([...(m && Array.isArray(m.tags) ? m.tags.filter(t => typeof t === 'string' && /^[\w -]{1,30}$/.test(t)).map(t => t.toLowerCase()) : []), ...e.idx.flatMap(x => x.tags), ...(pkg ? pkg.kinds : [])])].slice(0, 14);
      const card = {
        id, name: m ? m.name : ix.name, version: m ? m.version : ix.version, author: (m && m.author) || (ix && ix.author) || '', description: (m && m.description) || (ix && ix.description) || '', tags,
        source: pkg ? pkg.source : 'listed', file: pkg ? pkg.base : (ix && ix.file) || '', size: pkg ? pkg.size : 0, sha256: pkg ? pkg.sha256 : (ix && ix.sha256) || '',
        contents: pkg ? { mods: m.mods, kinds: pkg.kinds } : { mods: ix ? ix.mods : [], kinds: [] },
        depends: m ? m.depends || [] : [], conflicts: m ? m.conflicts || [] : [], homepage: (ix && ix.homepage) || '', url: ix ? ix.url : '', origin: ix ? ix.origin : '',
        otherVersions: e.files.slice(1).map(f => ({ version: f.manifest.version, file: f.base, source: f.source })),
        checksum: pkg && ix && ix.sha256 ? (ix.sha256 === pkg.sha256 ? 'ok' : 'mismatch') : null, builds: {}, installable: !!pkg,
      };
      const indexBuilds = ix ? ix.builds : [];
      for (const b of BUILDS) {
        const inst = reg[b][id] || null;
        const bi = { installed: !!inst, installedVersion: inst ? inst.version : null, updateAvailable: !!(inst && card.version && cmpVer(card.version, inst.version) > 0), verdict: { state: 'ok', reasons: [] }, loaderInstalled: exists(modsFor(b).paths.LOADER) };
        if (pkg) { try { const rep = packsFor(b).inspect({ data: fs.readFileSync(pkg.file).toString('base64') }); bi.relation = rep.relation; bi.verdict = verdictFor(b, pkg, rep, { indexBuilds }); } catch (er) { bi.verdict = { state: 'bad', reasons: [er.message] }; } }
        else { bi.verdict = { state: 'warn', reasons: ['Listed only: the package file is not on this computer. Import it with a file path or drop it in the workshop folder.'] }; }
        card.builds[b] = bi;
      }
      out.push(card);
    }
    // installed packages that are not in any folder still deserve a card
    for (const b of BUILDS) for (const [id, p] of Object.entries(reg[b])) if (!entries.has(id) && !out.some(c => c.id === id)) {
      out.push({ id, name: p.name, version: p.version, author: p.author || '', description: 'Installed package (its file is not in the workshop folders).', tags: [], source: 'installed', file: '', size: 0, sha256: '', contents: { mods: p.mods || [], kinds: [] }, depends: p.depends || [], conflicts: [], homepage: '', url: '', origin: '', otherVersions: [], checksum: null, installable: false,
        builds: Object.fromEntries(BUILDS.map(x => [x, { installed: !!reg[x][id], installedVersion: reg[x][id] ? reg[x][id].version : null, updateAvailable: false, verdict: { state: 'ok', reasons: [] }, loaderInstalled: exists(modsFor(x).paths.LOADER) }])) });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    let list = out;
    const text = (q && q.get ? q.get('q') : '') || '', tag = (q && q.get ? q.get('tag') : '') || '';
    if (text) { const t = text.toLowerCase(); list = list.filter(c => [c.name, c.id, c.author, c.description, ...c.tags, ...c.contents.mods].join(' ').toLowerCase().includes(t)); }
    if (tag) list = list.filter(c => c.tags.includes(tag.toLowerCase()));
    return { packages: list, total: out.length, tags: [...new Set(out.flatMap(c => c.tags))].sort(), problems, settings, folders: { bundled: BUNDLED, user: USER }, builds: BUILDS.map(b => builds.summary ? builds.summary(b) : { build: b }) };
  }

  const pickFile = (id, version) => {
    const fs_ = scanDirs().filter(f => f.ok && f.manifest.id === id && (!version || f.manifest.version === version));
    fs_.sort((a, b) => cmpVer(b.manifest.version, a.manifest.version) || (a.source === 'user' ? -1 : 1));
    if (!fs_.length) throw fail('That package file is not available on this computer.');
    return fs_[0];
  };
  const flags = b => ({ acceptRisk: b.acceptRisk === true, acceptConflicts: b.acceptConflicts === true, acceptDowngrade: b.acceptDowngrade === true, overwrite: b.overwrite === true });
  function install(b) {
    const build = normBuild(b.build), f = pickFile(String(b.id || ''), b.version ? String(b.version) : '');
    const r = packsFor(build).install({ data: fs.readFileSync(f.file).toString('base64'), ...flags(b), build });
    return { ...r, build, file: f.base };
  }
  function uninstall(b) { const build = normBuild(b.build); return { ...packsFor(build).uninstall({ id: String(b.id || ''), force: b.force === true }), build }; }

  function importPackage(b) {
    let buf, shown = '';
    if (typeof b.path === 'string' && b.path) {
      const p = path.resolve(b.path.replace(/^"(.*)"$/, '$1'));
      if (!/\.forgemod$/i.test(p)) throw fail('Choose a .forgemod file.');
      let st; try { st = fs.statSync(p); } catch { throw fail('That file does not exist.'); }
      if (!st.isFile()) throw fail('That is not a file.');
      if (st.size > MAX_PACKAGE) throw fail('That package is too big.');
      buf = fs.readFileSync(p); shown = path.basename(p);
    } else if (typeof b.data === 'string') { buf = Buffer.from(b.data, 'base64'); shown = str(b.filename, 100); if (buf.length > MAX_PACKAGE) throw fail('That package is too big.'); }
    else throw fail('Give a file path or a package file.');
    const { manifest } = packsFor('32')._open({ data: buf.toString('base64') }); // validates everything
    const name = `${manifest.id}-${manifest.version}.forgemod`;
    fs.mkdirSync(USER, { recursive: true });
    const dst = path.join(USER, name);
    if (exists(dst) && !fs.readFileSync(dst).equals(buf) && b.overwrite !== true) throw fail(`A different package file ${name} is already in the workshop folder.`, { overridable: 'overwrite' });
    safe.write(dst, buf);
    pkgCache.delete(dst);
    const out = { imported: name, id: manifest.id, version: manifest.version, from: shown };
    if (b.install === true) out.installed = install({ ...b, id: manifest.id, version: manifest.version });
    return out;
  }

  // ---------------- index.json generation ----------------
  function generateIndex(dir = BUNDLED) {
    const items = [];
    let names = []; try { names = fs.readdirSync(dir).sort(); } catch { /* none */ }
    for (const n of names) {
      if (!/\.forgemod$/i.test(n)) continue;
      const f = readPackageFile(path.join(dir, n), 'bundled'); if (!f.ok) continue;
      const m = f.manifest;
      items.push({ id: m.id, name: m.name, version: m.version, author: m.author || '', description: m.description || '', tags: [...new Set([...(Array.isArray(m.tags) ? m.tags : []), ...f.kinds])], mods: m.mods, builds: Array.isArray(m.builds) && m.builds.length ? m.builds.map(String) : ['32', '64'], file: n, size: f.size, sha256: f.sha256 });
    }
    items.sort((a, b) => a.id.localeCompare(b.id) || cmpVer(b.version, a.version));
    return { schema: 1, name: 'Defender\'s Forge local packages', generated: new Date().toISOString(), packages: items };
  }
  function writeIndex() {
    const j = generateIndex();
    fs.mkdirSync(BUNDLED, { recursive: true });
    safe.write(path.join(BUNDLED, 'index.json'), JSON.stringify(j, null, 1) + '\n');
    return { written: path.join(BUNDLED, 'index.json'), packages: j.packages.length };
  }

  async function refreshRemote() {
    const s = readSettings();
    if (!s.fetchEnabled) throw fail('Online index is switched off. Tick "Allow fetching the index" first.');
    if (!/^https:\/\//i.test(s.indexUrl)) throw fail('Set an https:// index address first.');
    const text = await fetchImpl(s.indexUrl, MAX_INDEX);
    if (typeof text !== 'string' || text.length > MAX_INDEX) throw fail('The index is too large or empty.');
    let j; try { j = JSON.parse(text); } catch { throw fail('The index is not valid JSON.'); }
    const arr = Array.isArray(j) ? j : j && j.packages;
    if (!Array.isArray(arr)) throw fail('The index has no "packages" list.');
    const clean = arr.slice(0, 500).map(cleanEntry).filter(Boolean);
    fs.mkdirSync(USER, { recursive: true });
    safe.write(REMOTE, JSON.stringify({ schema: 1, fetched: new Date().toISOString(), source: s.indexUrl, packages: clean }, null, 1));
    return { entries: clean.length };
  }

  // ---------------- routes ----------------
  const obj = b => (b && typeof b === 'object' ? b : {});
  return {
    get(p, q) {
      if (p === '/api/workshop') return listPackages(q);
      if (p === '/api/workshop/compat') {
        const w = q.get('build') || 'all';
        if (w === 'all') return { builds: Object.fromEntries(BUILDS.map(b => [b, compat(b)])) };
        const b = normBuild(w); return { builds: { [b]: compat(b) } };
      }
      if (p === '/api/workshop/safe') return safeStatus();
      if (p === '/api/workshop/schema') return { __raw: true, type: 'application/json', body: JSON.stringify(INDEX_SCHEMA, null, 1) };
    },
    async post(p, body) {
      const b = obj(body);
      switch (p) {
        case '/api/workshop/install': return install(b);
        case '/api/workshop/uninstall': return uninstall(b);
        case '/api/workshop/import': return importPackage(b);
        case '/api/workshop/index/generate': return writeIndex();
        case '/api/workshop/settings': return writeSettings(b);
        case '/api/workshop/refresh-remote': return refreshRemote();
        case '/api/workshop/safe/set': needClosed(); return setSafeMode(normBuild(b.build), b.enabled);
        case '/api/workshop/safe/disable-all': needClosed(); return disableAll(normBuild(b.build));
        case '/api/workshop/safe/restore': needClosed(); return restoreSet(normBuild(b.build));
      }
    },
    // exposed for tests and the command line
    _: { compat, listPackages, generateIndex, writeIndex, safeStatus, setSafeMode, disableAll, restoreSet, importPackage, install, uninstall, readSettings, writeSettings, refreshRemote },
  };
};

const INDEX_SCHEMA = {
  description: 'Workshop index.json (schema 1). Used as packages/index.json (generated), data/workshop/index.json (hand-written) and data/workshop/remote-index.json (downloaded, opt-in). Metadata only: a listed package is never downloaded or installed automatically.',
  schema: 1, name: 'optional text', generated: 'optional ISO date',
  packages: [{ id: 'lowercase-id (required)', name: 'text', version: '1.0 or 1.2.3', author: 'text', description: 'text up to 300', tags: ['up to 12 short words'], mods: ['mod names inside'],
    builds: ['32', '64'], file: 'name.forgemod (looked for in packages\\ and data\\workshop\\)', size: 0, sha256: '64 hex chars; checked against the file when present',
    url: 'https:// address where the file can be downloaded by hand', homepage: 'https:// address' }],
};

function defaultFetch(url, max) { // only reached after the user switched fetching on
  return new Promise((resolve, reject) => {
    const req = require('https').get(url, { timeout: 10000, headers: { 'User-Agent': 'forge-workshop' } }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(fail('The index server answered ' + res.statusCode)); }
      let s = ''; res.setEncoding('utf8');
      res.on('data', c => { s += c; if (s.length > max) { req.destroy(); reject(fail('The index is too large.')); } });
      res.on('end', () => resolve(s));
    });
    req.on('timeout', () => { req.destroy(); reject(fail('The index server did not answer.')); });
    req.on('error', reject);
  });
}

module.exports.internals = { lex, scanMod, analyze, FORGE_API, KNOWN_PROVIDERS, INDEX_SCHEMA };

if (require.main === module) { // node server/ext/workshop.js --generate-index  (rewrites packages/index.json)
  const root = path.resolve(__dirname, '..', '..');
  if (process.argv.includes('--generate-index')) {
    const mk = module.exports({ root, data: path.join(root, 'data'), builds: { modsFor: () => ({ paths: { INI: '', LOADER: '', FORGE: '' } }), packsFor: () => require('../modpack')({ paths: { FORGE: path.join(root, 'data', 'x') }, list: () => ({ mods: [] }) }), summary: b => ({ build: b }) }, mods: {} });
    console.log(JSON.stringify(mk._.writeIndex()));
  } else console.log('usage: node server/ext/workshop.js --generate-index');
}
