'use strict';
/*
 * Central Settings page (extension module, page: web/settings.html).
 *
 * Every mod declares its options at run time in Lua (forge.settings.declare), so the tool cannot ask the game for them while it is off.
 * This module therefore READS EACH MOD'S LUA SOURCE and extracts the forge.settings.declare tables itself, with a small tokenizer and
 * constant evaluator (nothing is ever executed). Values come from ForgeMods\settings.ini; keys that are stored there but not declared
 * in any mod source are listed too (type guessed from the stored value). A mod that is added later shows up by itself.
 *
 *   GET  /api/settings?build=32|64                  schema + current values + game / bridge state + profiles
 *   GET  /api/settings/export?build=&mod=&all=1     JSON file (changed values only; all=1 adds the default-valued declared ones)
 *   POST /api/settings/set      {build, changes:[{mod,key,value}]}   value null = back to the default
 *   POST /api/settings/reset    {build, mod?, key?}                   one option, one mod, or (no mod) everything
 *   POST /api/settings/import   {build, data, mode:'merge'|'replace', dryRun}
 *   POST /api/settings/profile  {build, action:'save'|'apply'|'delete', name, builtin?, dryRun}
 *
 * Writing
 *  - game not running: settings.ini is edited in place (comments kept), after a copy into data\settings-backups;
 *  - game running: ONLY through the test bridge (Bridge=1 in forge.ini, game window in front). The Lua text sent is built here from
 *    checked pieces (names matched against a safe pattern and the known schema, values re-typed and escaped); nothing from the browser
 *    is ever pasted in as code. The loader's own forge.settings.set does the clamping and writes the file. Without a bridge the
 *    request is refused, so the game and this tool never write the file at the same time;
 *  - the server only answers localhost pages (server.js checks Host and Origin).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { iniGet } = require('../mods').internals;

const fail = (m, extra) => Object.assign(new Error(m), extra);
const UNK = Symbol('unknown');   // a value the static reader cannot know (call result, runtime variable)
const NAME_RE = /^[A-Za-z0-9_-]{1,60}$/, KEY_RE = /^[A-Za-z0-9_.-]{1,60}$/;
const MAX_OPS = 600;

// ============================================================ Lua reading (tokens, constants, tables)
class LuaTable { constructor() { this.arr = []; this.map = new Map(); this.dynamic = false; } }

function tokenize(src) {
  const out = [];
  let i = 0, line = 1;
  const n = src.length;
  const longBracket = at => { const m = /^\[(=*)\[/.exec(src.slice(at, at + 40)); return m ? m[1].length : -1; };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      const lb = src[i + 2] === '[' ? longBracket(i + 2) : -1;
      if (lb >= 0) {
        const close = ']' + '='.repeat(lb) + ']';
        const e = src.indexOf(close, i + 4 + lb);
        const stop = e < 0 ? n : e + close.length;
        for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
        i = stop;
      } else { while (i < n && src[i] !== '\n') i++; }
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < n && src[j] !== c) {
        if (src[j] === '\n') break;
        if (src[j] === '\\') {
          const d = src[j + 1];
          if (d === 'n') { s += '\n'; j += 2; } else if (d === 't') { s += '\t'; j += 2; } else if (d === 'r') { s += '\r'; j += 2; }
          else if (d === 'a' || d === 'b' || d === 'f' || d === 'v') { j += 2; }
          else if (d === 'x') { s += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16) || 0); j += 4; }
          else if (d === 'z') { j += 2; while (j < n && /\s/.test(src[j])) { if (src[j] === '\n') line++; j++; } }
          else if (d >= '0' && d <= '9') { const m = /^\d{1,3}/.exec(src.slice(j + 1, j + 4))[0]; s += String.fromCharCode(+m & 255); j += 1 + m.length; }
          else if (d === 'u' && src[j + 2] === '{') { const e = src.indexOf('}', j); if (e < 0 || e - j > 12) { j += 2; continue; } const cp = parseInt(src.slice(j + 3, e), 16); s += cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : ''; j = e + 1; }
          else if (d === '\n') { s += '\n'; line++; j += 2; }
          else { s += d; j += 2; }
        } else s += src[j++];
      }
      out.push({ t: 'str', v: s, line });
      i = j + 1; continue;
    }
    if (c === '[') {
      const lb = longBracket(i);
      if (lb >= 0) {
        const close = ']' + '='.repeat(lb) + ']';
        const e = src.indexOf(close, i + 2 + lb);
        const stop = e < 0 ? n : e;
        let body = src.slice(i + 2 + lb, stop);
        if (body[0] === '\r') body = body.slice(1);
        if (body[0] === '\n') body = body.slice(1);
        out.push({ t: 'str', v: body, line });
        for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
        i = e < 0 ? n : e + close.length; continue;
      }
    }
    let m;
    if ((m = /^(0[xX][0-9a-fA-F]+(?:\.[0-9a-fA-F]*)?(?:[pP][+-]?\d+)?|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 60)))) {
      const v = /^0[xX]/.test(m[1]) && !/[.pP]/.test(m[1]) ? parseInt(m[1], 16) : Number(m[1]);
      out.push({ t: 'num', v: Number.isFinite(v) ? v : 0, line }); i += m[1].length; continue;
    }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 80)))) { out.push({ t: 'name', v: m[0], line }); i += m[0].length; continue; }
    const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
    if (three === '...') { out.push({ t: 'op', v: three, line }); i += 3; continue; }
    if (['..', '==', '~=', '<=', '>=', '//', '::', '<<', '>>'].includes(two)) { out.push({ t: 'op', v: two, line }); i += 2; continue; }
    out.push({ t: 'op', v: c, line }); i++;
  }
  out.push({ t: 'eof', v: '', line });
  return out;
}

const BIN = { or: [1, 1], and: [2, 2], '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3], '|': [4, 4], '~': [5, 5], '&': [6, 6],
  '<<': [7, 7], '>>': [7, 7], '..': [9, 8], '+': [10, 10], '-': [10, 10], '*': [11, 11], '/': [11, 11], '//': [11, 11], '%': [11, 11], '^': [14, 13] };
const truthy = v => v !== null && v !== false;
const luaStr = v => typeof v === 'string' ? v : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(+v.toPrecision(14))) : UNK;

class Reader {
  constructor(tokens, consts) { this.t = tokens; this.p = 0; this.consts = consts; this.budget = 4000000; }   // total work cap: hostile / broken sources cannot stall the server
  get cur() { return this.t[this.p]; }
  spend(n = 1) { if ((this.budget -= n) < 0) throw new Error('the source is too tangled to read'); }
  is(v, type) { const c = this.t[this.p]; return c.v === v && (type ? c.t === type : c.t === 'op' || c.t === 'name'); }
  next() { this.spend(); return this.t[this.p++]; }
  expect(v) { if (!this.is(v)) throw new Error(`expected ${v} near line ${this.cur.line}`); this.p++; }
  skipFunction() {   // after the word "function": jump over the whole body
    let depth = 1;
    while (this.cur.t !== 'eof' && depth > 0) {
      this.spend();
      const c = this.next();
      if (c.t !== 'name') continue;
      if (c.v === 'function' || c.v === 'if' || c.v === 'do' || c.v === 'repeat') depth++;
      else if (c.v === 'end' || c.v === 'until') depth--;
    }
    return UNK;
  }
  expr(minPrec = 0) {
    let left;
    const c = this.cur;
    if (c.t === 'name' && c.v === 'not') { this.p++; const v = this.expr(12); left = v === UNK ? UNK : !truthy(v); }
    else if (c.t === 'op' && c.v === '-') { this.p++; const v = this.expr(12); left = typeof v === 'number' ? -v : UNK; }
    else if (c.t === 'op' && c.v === '#') { this.p++; const v = this.expr(12); left = typeof v === 'string' ? v.length : v instanceof LuaTable && !v.dynamic ? v.arr.length : UNK; }
    else if (c.t === 'op' && c.v === '~') { this.p++; this.expr(12); left = UNK; }
    else left = this.primary();
    for (;;) {
      const o = this.cur;
      if (!(o.t === 'op' || o.t === 'name')) break;
      const prec = BIN[o.v];
      if (!prec || !(o.t === 'op' ? o.v !== 'and' && o.v !== 'or' : o.v === 'and' || o.v === 'or')) break;
      if (prec[0] <= minPrec) break;
      this.p++;
      const right = this.expr(prec[1]);
      left = fold(o.v, left, right);
    }
    return left;
  }
  primary() {
    const c = this.next();
    let v;
    if (c.t === 'num') v = c.v;
    else if (c.t === 'str') v = c.v;
    else if (c.t === 'op' && c.v === '{') v = this.table();
    else if (c.t === 'op' && c.v === '(') { v = this.expr(); this.expect(')'); }
    else if (c.t === 'op' && c.v === '...') v = UNK;
    else if (c.t === 'name') {
      if (c.v === 'nil') v = null; else if (c.v === 'true') v = true; else if (c.v === 'false') v = false;
      else if (c.v === 'function') return this.skipFunction();
      else v = this.consts.has(c.v) ? this.consts.get(c.v) : UNK;
    } else throw new Error(`unexpected ${c.v || c.t} near line ${c.line}`);
    for (;;) {     // suffixes: .name  [expr]  :method(args)  (args)  "str"  {table}
      const s = this.cur;
      if (s.t === 'op' && s.v === '.' && this.t[this.p + 1].t === 'name') { this.p += 2; v = v instanceof LuaTable && !v.dynamic && v.map.has(this.t[this.p - 1].v) ? v.map.get(this.t[this.p - 1].v) : UNK; }
      else if (s.t === 'op' && s.v === '[') { this.p++; const k = this.expr(); this.expect(']'); v = v instanceof LuaTable && !v.dynamic && typeof k === 'string' && v.map.has(k) ? v.map.get(k) : UNK; }
      else if (s.t === 'op' && s.v === ':' && this.t[this.p + 1].t === 'name') { this.p += 2; this.args(); v = UNK; }
      else if (s.t === 'op' && s.v === '(' || s.t === 'str' || s.t === 'op' && s.v === '{') { this.args(); v = UNK; }
      else break;
    }
    return v;
  }
  args() {
    const c = this.cur;
    if (c.t === 'str') { this.p++; return; }
    if (c.t === 'op' && c.v === '{') { this.p++; this.table(); return; }
    this.expect('(');
    if (!this.is(')')) { for (;;) { this.expr(); if (this.is(',')) { this.p++; continue; } break; } }
    this.expect(')');
  }
  table() {   // after "{"
    const tb = new LuaTable();
    for (;;) {
      if (this.is('}')) { this.p++; break; }
      const c = this.cur;
      if (c.t === 'eof') throw new Error('unterminated table');
      if (c.t === 'name' && this.t[this.p + 1].t === 'op' && this.t[this.p + 1].v === '=' ) { this.p += 2; tb.map.set(c.v, this.expr()); }
      else if (c.t === 'op' && c.v === '[') {
        this.p++; const k = this.expr(); this.expect(']'); this.expect('=');
        const v = this.expr();
        if (typeof k === 'string') tb.map.set(k, v); else if (typeof k === 'number') tb.arr[k - 1] = v; else tb.dynamic = true;
      } else tb.arr.push(this.expr());
      if (this.is(',') || this.is(';')) this.p++;
      else if (!this.is('}')) throw new Error(`expected , or } near line ${this.cur.line}`);
    }
    return tb;
  }
}
function fold(op, a, b) {
  if (op === 'and') return a === UNK ? UNK : !truthy(a) ? a : b;
  if (op === 'or') return a === UNK ? UNK : truthy(a) ? a : b;
  if (a === UNK || b === UNK) return UNK;
  if (op === '..') { const x = luaStr(a), y = luaStr(b); return x === UNK || y === UNK ? UNK : x + y; }
  if (typeof a !== 'number' || typeof b !== 'number') return UNK;
  switch (op) {
    case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b === 0 ? UNK : a / b;
    case '//': return b === 0 ? UNK : Math.floor(a / b); case '%': return b === 0 ? UNK : a - Math.floor(a / b) * b; case '^': return a ** b;
    default: return UNK;
  }
}

// Finds every forge.settings.declare(mod, defs [, opts]) call in a Lua source. Returns { calls:[{mod, defs, opts, line}], warnings:[] }.
function extractDeclares(src) {
  const tokens = tokenize(src);
  const consts = new Map();
  const R = new Reader(tokens, consts);
  const aliases = new Set(['forge.settings']), fnAliases = new Set();
  const isForgeSettings = i => !!tokens[i + 2] && tokens[i].v === 'forge' && tokens[i + 1].v === '.' && tokens[i + 2].v === 'settings';
  // pass 1: local constants (in order) and aliases of forge.settings / forge.settings.declare
  for (let i = 0; i < tokens.length - 3; i++) {
    const t = tokens[i];
    if (t.t === 'name' && t.v === 'local' && tokens[i + 1].t === 'name' && tokens[i + 2].t === 'op' && tokens[i + 2].v === '=') {
      const nm = tokens[i + 1].v;
      if (isForgeSettings(i + 3)) {
        if (tokens[i + 6] && tokens[i + 6].v === '.' && tokens[i + 7] && tokens[i + 7].v === 'declare') fnAliases.add(nm); else aliases.add(nm);
        continue;
      }
      if (consts.has(nm) || tokens[i + 3].v === 'function') continue;
      const save = R.p;
      R.p = i + 3;
      try { const v = R.expr(); if (v !== UNK) consts.set(nm, v); } catch { /* not a constant */ }
      R.p = save;
    }
  }
  // pass 2: the declare calls
  const calls = [], warnings = [];
  for (let i = 0; i < tokens.length - 3; i++) {
    let start = -1;
    if (tokens[i].t === 'name' && tokens[i + 1].v === '.' && tokens[i + 2].v === 'declare' && tokens[i + 3].v === '(' &&
        (aliases.has(tokens[i].v) && tokens[i].v !== 'forge')) start = i + 4;
    else if (isForgeSettings(i) && tokens[i + 3].v === '.' && tokens[i + 4].v === 'declare' && tokens[i + 5].v === '(') start = i + 6;
    else if (tokens[i].t === 'name' && fnAliases.has(tokens[i].v) && tokens[i + 1].v === '(' && !(tokens[i - 1] && (tokens[i - 1].v === '.' || tokens[i - 1].v === 'function'))) start = i + 2;
    if (start < 0) continue;
    const line = tokens[i].line;
    R.p = start;
    try {
      const mod = R.expr(); R.expect(',');
      const defs = R.expr();
      let opts = null;
      if (R.is(',')) { R.p++; opts = R.expr(); }
      if (typeof mod !== 'string') { warnings.push(`line ${line}: the mod name is not a literal; skipped`); continue; }
      if (!(defs instanceof LuaTable)) { warnings.push(`line ${line}: the settings of "${mod}" are not a table literal; skipped`); continue; }
      calls.push({ mod, defs, opts, line });
    } catch (e) { warnings.push(`line ${line}: could not read the declaration (${e.message})`); }
  }
  return { calls, warnings };
}

// ============================================================ declaration -> setting (same rules as the loader's S.declare)
const TYPES = { bool: 'bool', boolean: 'bool', int: 'int', integer: 'int', number: 'number', float: 'number', string: 'string', text: 'string', choice: 'choice', enum: 'choice' };
function niceStep(lo, hi) {
  const raw = (hi - lo) / 20;
  if (raw <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  return p * (m >= 5 ? 5 : m >= 2 ? 2 : 1);
}
const COLOR_RE = /^#[0-9a-fA-F]{6}$|^(?:\d{1,3}),(?:\d{1,3}),(?:\d{1,3})$/;
const keyName = s => /^[A-Za-z0-9_]{1,24}$/.test(s);

// value as the setting's type allows it: { ok, value } or { ok:false, why }
function norm(def, v) {
  const bad = why => ({ ok: false, why });
  switch (def.type) {
    case 'bool':
      if (typeof v === 'boolean') return { ok: true, value: v };
      if (v === 1 || v === 'true') return { ok: true, value: true };
      if (v === 0 || v === 'false') return { ok: true, value: false };
      return bad('needs true or false');
    case 'int': case 'number': {
      if (typeof v === 'string') v = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(v) || /^\s*0[xX][0-9a-fA-F]+\s*$/.test(v) ? Number(v) : NaN;
      if (typeof v !== 'number' || !Number.isFinite(v)) return bad('needs a number');
      if (def.min !== undefined && v < def.min) v = def.min;
      if (def.max !== undefined && v > def.max) v = def.max;
      return { ok: true, value: def.type === 'int' ? Math.floor(v + 0.5) : v };
    }
    case 'string': {
      if (typeof v === 'number' || typeof v === 'boolean') v = String(v);
      if (typeof v !== 'string') return bad('needs text');
      if (v.length > 200) v = v.slice(0, 200);
      if (def.ui === 'color' && !COLOR_RE.test(v)) return bad('needs a colour (#rrggbb or r,g,b)');
      if (def.ui === 'key' && v !== '' && !keyName(v)) return bad('needs a key name such as F5 or Insert');
      return { ok: true, value: v };
    }
    case 'choice': {
      v = String(v);
      return def.options.includes(v) ? { ok: true, value: v } : bad('is not one of the options');
    }
    default: return bad('unknown type');
  }
}

function pickUi(def, d) {
  const hint = ['ui', 'format', 'kind', 'widget'].map(k => d.map.get(k)).find(v => typeof v === 'string');
  const h = hint ? hint.toLowerCase() : '';
  if (def.type === 'string') {
    if (/^colou?r$/.test(h)) return 'color';
    if (/^(key|keybind|hotkey|keybinding|binding)$/.test(h)) return 'key';
    if (/^(text|textarea|multiline)$/.test(h)) return 'text';
    if (!h) {
      if (/colou?r/i.test(def.key) && COLOR_RE.test(def.default)) return 'color';
      if (/(key|keybind|keybinding|bind|binding)$/i.test(def.key) && keyName(def.default)) return 'key';
    }
    return 'text';
  }
  if (h === 'slider' && (def.type === 'int' || def.type === 'number') && def.min !== undefined && def.max !== undefined) return 'slider';
  if (h === 'number' && (def.type === 'int' || def.type === 'number')) return 'number';
  if (h === 'radio' && def.type === 'choice') return 'radio';
  if (def.type === 'int' || def.type === 'number') return def.min !== undefined && def.max !== undefined ? 'slider' : 'number';
  if (def.type === 'bool') return 'toggle';
  return def.type === 'choice' ? (def.options.length <= 4 && h !== 'dropdown' && h !== 'select' ? 'radio' : 'dropdown') : 'text';
}

function buildDef(key, d, seq, file) {
  if (!(d instanceof LuaTable)) d = Object.assign(new LuaTable(), { map: new Map([['default', d]]) });
  const get = k => d.map.get(k);
  const str = k => { const v = get(k); return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined; };
  const def = { key, label: str('label') !== undefined ? str('label') : key, desc: str('desc'), order: typeof get('order') === 'number' ? get('order') : undefined, seq, file };
  const grp = str('group') || str('section') || str('category');
  if (grp) def.group = grp;
  let t = get('type') !== undefined && get('type') !== null ? TYPES[String(get('type')).toLowerCase()] : undefined;
  const dv = get('default');
  if (!t) {
    if (get('type') !== undefined && get('type') !== null && get('type') !== UNK) throw new Error(`${key}: unknown type`);
    if (typeof dv === 'boolean') t = 'bool';
    else if (typeof dv === 'number') t = Number.isInteger(dv) ? 'int' : 'number';
    else if (typeof dv === 'string') t = get('options') instanceof LuaTable ? 'choice' : 'string';
    else throw new Error(`${key}: needs a type or a literal default`);
  }
  def.type = t;
  if (t === 'choice') {
    const o = get('options');
    if (!(o instanceof LuaTable) || !o.arr.length || o.arr.some(x => x === UNK || x === null || typeof x === 'object')) throw new Error(`${key}: the options are not a literal list`);
    def.options = o.arr.map(x => luaStr(x) === UNK ? String(x) : luaStr(x));
  }
  if (t === 'int' || t === 'number') {
    const num = k => (typeof get(k) === 'number' ? get(k) : undefined);
    def.min = num('min'); def.max = num('max'); def.step = num('step');
    if (!(def.step > 0)) def.step = t === 'int' ? 1 : (def.min !== undefined && def.max !== undefined ? niceStep(def.min, def.max) : 0.1);
  }
  let dflt = dv === UNK ? undefined : dv;
  if (dflt === undefined || dflt === null) {
    if (dv === UNK) def.defaultUnknown = true;
    dflt = t === 'bool' ? false : t === 'string' ? '' : t === 'choice' ? def.options[0] : (def.min !== undefined ? def.min : 0);
  }
  const r = norm(def, dflt);
  if (!r.ok) throw new Error(`${key}: the default ${r.why}`);
  def.default = r.value;
  def.ui = pickUi(def, d);
  return def;
}

// one source file -> { mods: [{mod,label,settings:[def]}], warnings }
function readSource(src, file) {
  const { calls, warnings } = extractDeclares(src);
  const mods = [];
  for (const c of calls) {
    const list = [];
    const add = (key, d, seq) => {
      if (!KEY_RE.test(key)) { warnings.push(`${file}: bad setting name "${key}"`); return; }
      try { list.push(buildDef(key, d, seq, file)); } catch (e) { warnings.push(`${file}: ${e.message}`); }
    };
    c.defs.arr.forEach((d, i) => { if (d instanceof LuaTable && typeof d.map.get('key') === 'string') add(d.map.get('key'), d, i + 1); });
    for (const [k, d] of c.defs.map) add(k, d, undefined);
    if (c.defs.dynamic) warnings.push(`${file}: some settings of "${c.mod}" are built at run time and cannot be listed here`);
    list.sort((a, b) => ((a.order ?? Infinity) - (b.order ?? Infinity)) || ((a.seq ?? Infinity) - (b.seq ?? Infinity)) || (a.key < b.key ? -1 : 1) || 0);
    const label = c.opts instanceof LuaTable && typeof c.opts.map.get('label') === 'string' ? c.opts.map.get('label') : c.mod;
    mods.push({ mod: c.mod, label, settings: list, file });
  }
  return { mods, warnings };
}

// ============================================================ settings.ini (same format as the loader)
function parseIni(text) {
  const out = new Map();   // mod -> Map(key -> raw)
  if (text.startsWith('\xEF\xBB\xBF')) text = text.slice(3);
  let section = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === ';' || line[0] === '#') continue;
    if (line[0] === '[') { const c = line.indexOf(']'); section = c < 0 ? '' : line.slice(1, c).trim(); continue; }
    const eq = line.indexOf('=');
    if (eq < 0 || !section) continue;
    const k = line.slice(0, eq).trim();
    if (!k) continue;
    if (!out.has(section)) out.set(section, new Map());
    out.get(section).set(k, line.slice(eq + 1).trim());
  }
  return out;
}
function decodeRaw(raw) {
  if (raw.length >= 2 && raw[0] === '"' && raw[raw.length - 1] === '"') {
    let out = '';
    for (let i = 1; i < raw.length - 1; i++) {
      if (raw[i] === '\\' && i + 2 < raw.length) {
        if (/\d/.test(raw[i + 1]) && /\d/.test(raw[i + 2] || '') && /\d/.test(raw[i + 3] || '') && i + 3 < raw.length) { out += String.fromCharCode(+raw.slice(i + 1, i + 4)); i += 3; }
        else { out += raw[i + 1]; i++; }
      } else out += raw[i];
    }
    return out;
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(raw) || /^[-+]?0[xX][0-9a-fA-F]+$/.test(raw)) return Number(raw);
  return raw;
}
function encodeRaw(def, v) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (def && def.type === 'int' || !def && Number.isInteger(v) && !Object.is(v, -0)) return String(Math.round(v));
    let s = String(+v.toPrecision(15));
    if (Number(s) !== v) s = String(+v.toPrecision(17));
    if (!/[.eEn]/.test(s)) s += '.0';
    return s;
  }
  let o = '"';
  for (const ch of Buffer.from(String(v), 'utf8')) {
    if (ch === 34 || ch === 92) o += '\\' + String.fromCharCode(ch);
    else if (ch < 32 || ch === 127) o += '\\' + String(ch).padStart(3, '0');
    else o += String.fromCharCode(ch);
  }
  return o + '"';
}
// Lua text for one checked value (bridge script). Strings become decimal escapes byte by byte, so nothing can break out of the literal.
function luaLiteral(v) {
  if (v === null) return 'nil';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw fail('A setting cannot be NaN or infinite.'); return String(v); }
  if (typeof v !== 'string') throw fail('A setting can hold true / false, a number or text.');
  let o = '"';
  for (const ch of Buffer.from(v, 'utf8')) o += ch >= 32 && ch < 127 && ch !== 34 && ch !== 92 ? String.fromCharCode(ch) : '\\' + String(ch).padStart(3, '0');
  return o + '"';
}
// line-preserving edit of settings.ini: ops = [{mod,key,raw|null}]
function editIni(text, ops) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let bom = '';
  if (text.startsWith('\xEF\xBB\xBF')) { bom = '\xEF\xBB\xBF'; text = text.slice(3); }
  let lines = text.length ? text.split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const sectionOf = () => {   // [{name, start, end}] (end exclusive)
    const secs = [];
    lines.forEach((l, i) => { const t = l.trim(); if (t[0] === '[') { const c = t.indexOf(']'); secs.push({ name: c < 0 ? '' : t.slice(1, c).trim(), start: i, end: lines.length }); } });
    secs.forEach((s, i) => { if (secs[i + 1]) s.end = secs[i + 1].start; });
    return secs;
  };
  for (const op of ops) {
    const secs = sectionOf().filter(s => s.name === op.mod);
    const hits = [];
    for (const s of secs) for (let i = s.start + 1; i < s.end; i++) {
      const t = lines[i].trim();
      if (!t || t[0] === ';' || t[0] === '#') continue;
      const eq = t.indexOf('=');
      if (eq > 0 && t.slice(0, eq).trim() === op.key) hits.push(i);
    }
    if (op.raw === null) { for (const i of hits.reverse()) lines.splice(i, 1); continue; }
    const text1 = `${op.key}=${op.raw}`;
    if (hits.length) {
      const last = hits.pop();
      lines[last] = text1;
      for (const i of hits.reverse()) lines.splice(i, 1);
    } else if (secs.length) {
      const s = secs[secs.length - 1];
      let at = s.end;
      while (at > s.start + 1 && lines[at - 1].trim() === '') at--;
      lines.splice(at, 0, text1);
    } else {
      if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
      lines.push(`[${op.mod}]`, text1);
    }
  }
  // drop section headers left with nothing under them (and the blank line that separated them)
  for (;;) {
    const empty = sectionOf().reverse().find(s => { for (let i = s.start + 1; i < s.end; i++) { const t = lines[i].trim(); if (t && t[0] !== ';' && t[0] !== '#') return false; } return true; });
    if (!empty) break;
    let from = empty.start;
    if (empty.end >= lines.length) while (from > 0 && lines[from - 1].trim() === '') from--;   // last section: also the blank lines before it
    lines.splice(from, empty.end - from);
  }
  return bom + lines.join(eol) + (lines.length ? eol : '');
}

const INI_HEADER = '; Forge mod settings. Written by the game and by the tool\'s Settings page; hand edits are picked up within a second.\r\n; Values: true / false, numbers (1 or 1.5), "text" in quotes.\r\n';
const sameVal = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)) : a === b);

// ============================================================ built-in presets (only keys that exist are applied)
const PRESETS = {
  casual: { name: 'Casual', desc: 'God mode on, no chaos or boss events, big drops', values: { godmode: { enabled: true }, chaos: { enabled: false }, bossevents: { enabled: false }, loot: { rarity: 'epic', count: 2 } } },
  hardcore: { name: 'Hardcore', desc: 'No god mode, chaos waves and boss events on', values: { godmode: { enabled: false }, chaos: { enabled: true, health_high: 3 }, bossevents: { enabled: true, every: 3, final_boss: true } } },
  coop: { name: 'Co-op host', desc: 'Host-friendly: no god mode, chaos and boss events on, normal drops', values: { godmode: { enabled: false }, chaos: { enabled: true }, bossevents: { enabled: true, every: 5 }, loot: { rarity: 'rare', count: 1 } } },
};
const slugOf = n => String(n).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

// ============================================================ the module
module.exports = function create(ctx) {
  const norm32 = b => ctx.builds.normBuild(b);
  const M = b => ctx.builds.modsFor(norm32(b));
  const profDir = () => path.join(ctx.data, 'setting-profiles');
  const backDir = () => path.join(ctx.data, 'settings-backups');
  const iniFile = b => path.join(M(b).paths.FORGE, 'settings.ini');
  const bridgeDir = b => path.join(M(b).paths.FORGE, 'bridge');
  const srcCache = new Map();
  const stamps = [];

  function bridgeOn(b) {
    try { return !!iniGet(fs.readFileSync(M(b).paths.INI, 'utf8'), 'Forge', 'Bridge'); } catch { return false; }
  }
  function readIniText(b) { try { return fs.readFileSync(iniFile(b), 'latin1'); } catch { return ''; } }

  // schema of one build: mods from the Lua sources, plus stored keys nobody declares
  function schema(b) {
    const m = M(b), warnings = [], byMod = new Map();
    let files = [];
    try { files = fs.readdirSync(m.paths.MODS).filter(n => /\.lua$/i.test(n)).sort(); } catch { /* no mods folder */ }
    for (const f of files) {
      const full = path.join(m.paths.MODS, f);
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.size > 2 * 1024 * 1024) { warnings.push(`${f}: too large to read`); continue; }
      const key = full + '|' + st.mtimeMs + '|' + st.size;
      let r = srcCache.get(full);
      if (!r || r.key !== key) {
        try { r = { key, ...readSource(fs.readFileSync(full, 'utf8'), f) }; } catch (e) { r = { key, mods: [], warnings: [`${f}: ${e.message}`] }; }
        srcCache.set(full, r);
      }
      warnings.push(...r.warnings);
      for (const mod of r.mods) {
        const have = byMod.get(mod.mod);
        if (!have) byMod.set(mod.mod, { mod: mod.mod, label: mod.label, file: f, settings: new Map(mod.settings.map(s => [s.key, s])) });
        else { for (const s of mod.settings) have.settings.set(s.key, s); if (mod.label !== mod.mod) have.label = mod.label; }   // a later declare replaces (same as the loader)
      }
    }
    const ini = parseIni(readIniText(b));
    for (const [mod, kv] of ini) {
      if (!NAME_RE.test(mod)) continue;
      let e = byMod.get(mod);
      if (!e) { e = { mod, label: mod, file: null, settings: new Map(), inferred: true }; byMod.set(mod, e); }
      for (const [k, raw] of kv) {
        if (e.settings.has(k) || !KEY_RE.test(k)) continue;
        const v = decodeRaw(raw);
        const type = typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? (Number.isInteger(v) && !/[.eE]/.test(raw) ? 'int' : 'number') : 'string';
        e.settings.set(k, { key: k, label: k, type, ui: type === 'bool' ? 'toggle' : type === 'string' ? 'text' : 'number', default: type === 'bool' ? false : type === 'string' ? '' : 0, inferred: true, noDefault: true, step: type === 'int' ? 1 : 0.1 });
      }
    }
    return { mods: byMod, ini, warnings };
  }

  function present(b) {
    b = norm32(b);
    const sc = schema(b);
    const mods = [];
    for (const e of sc.mods.values()) {
      const stored = sc.ini.get(e.mod) || new Map();
      const list = [...e.settings.values()].map(def => {
        const raw = stored.get(def.key);
        const o = { key: def.key, label: def.label, desc: def.desc, type: def.type, ui: def.ui, group: def.group, default: def.default, min: def.min, max: def.max, step: def.step, options: def.options };
        if (def.inferred) o.inferred = true;
        if (def.defaultUnknown) o.defaultUnknown = true;
        o.stored = raw !== undefined;
        if (raw !== undefined) {
          const dec = decodeRaw(raw), r = norm(def, dec);
          if (r.ok) { o.value = r.value; o.modified = def.noDefault ? true : !sameVal(r.value, def.default); } else { o.value = def.default; o.invalid = `stored value ${raw} ${r.why}`; o.modified = false; }
        } else { o.value = def.default; o.modified = false; }
        return o;
      });
      mods.push({ mod: e.mod, label: e.label, file: e.file, inferred: !!e.inferred, settings: list, modified: list.filter(s => s.modified).length });
    }
    mods.sort((a, b2) => a.label.toLowerCase() < b2.label.toLowerCase() ? -1 : 1);
    return { sc, mods };
  }

  function state(build) {
    const b = norm32(build);
    const { sc, mods } = present(b);
    let st = null; try { st = fs.statSync(iniFile(b)); } catch { /* none yet */ }
    const running = !!ctx.gameRunning(), bridge = bridgeOn(b);
    const canWrite = !running || bridge;
    return {
      build: b, gameRunning: running, bridge, loaderInstalled: fs.existsSync(M(b).paths.LOADER), canWrite,
      writeMode: running ? (bridge ? 'live' : 'blocked') : 'file',
      note: running && !bridge ? 'The game is running and the test bridge is off (Bridge=0), so settings cannot be changed from here. Close the game, or switch the bridge on in Dev tools and restart the game.' : undefined,
      iniExists: !!st, rev: crypto.createHash('sha1').update(String(st ? st.mtimeMs + ':' + st.size : 'none') + b + (running ? 'r' : '') + (bridge ? 'b' : '') + mods.map(m2 => m2.mod + m2.settings.length).join()).digest('hex').slice(0, 12),
      mods, warnings: sc.warnings, profiles: listProfiles(b), builtin: Object.entries(PRESETS).map(([id, p]) => ({ id, name: p.name, desc: p.desc })),
      counts: { mods: mods.length, settings: mods.reduce((n, m2) => n + m2.settings.length, 0), modified: mods.reduce((n, m2) => n + m2.modified, 0) },
    };
  }

  // ---- turning requested changes into checked operations
  // changes: [{mod,key,value}] (value null = default). Returns { ops:[{mod,key,def,value|null,raw|null,previous}], rejected:[{mod,key,why}], same:n }
  function plan(b, changes, { onlyKnown = true } = {}) {
    if (!Array.isArray(changes)) throw fail('changes must be a list.');
    if (changes.length > MAX_OPS) throw fail(`At most ${MAX_OPS} changes at once.`);
    const sc = schema(b), ops = [], rejected = [];
    let same = 0;
    const seen = new Set();
    for (const c of changes) {
      const mod = c && c.mod, key = c && c.key;
      if (typeof mod !== 'string' || typeof key !== 'string' || !NAME_RE.test(mod) || !KEY_RE.test(key)) { rejected.push({ mod: String(mod), key: String(key), why: 'not a valid setting name' }); continue; }
      const e = sc.mods.get(mod), def = e && e.settings.get(key);
      if (!def) { rejected.push({ mod, key, why: e ? 'this mod has no such setting' : 'no such mod or setting' }); continue; }
      const id = mod + '\u0000' + key;
      if (seen.has(id)) { rejected.push({ mod, key, why: 'listed twice' }); continue; }
      seen.add(id);
      const prev = sc.ini.get(mod) && sc.ini.get(mod).get(key);
      const previous = prev === undefined ? null : decodeRaw(prev);
      if (c.value === null || c.value === undefined) {
        if (prev === undefined) { same++; continue; }
        ops.push({ mod, key, def, value: null, raw: null, previous }); continue;
      }
      let r;
      if (def.inferred) r = typeof c.value === 'boolean' || typeof c.value === 'number' && Number.isFinite(c.value) || typeof c.value === 'string' && c.value.length <= 2000 ? { ok: true, value: c.value } : { ok: false, why: 'needs true / false, a number or text' };
      else r = norm(def, c.value);
      if (!r.ok) { rejected.push({ mod, key, why: r.why }); continue; }
      const raw = encodeRaw(def.inferred ? null : def, r.value);
      if (prev !== undefined && prev === raw) { same++; continue; }
      if (prev === undefined && !def.noDefault && sameVal(r.value, def.default)) {   // storing the default: keep the file as is unless asked to pin it
        if (!c.pin) { same++; continue; }
      }
      ops.push({ mod, key, def, value: r.value, raw, previous });
    }
    return { ops, rejected, same };
  }

  function backup(b) {
    const f = iniFile(b);
    if (!fs.existsSync(f)) return null;
    fs.mkdirSync(backDir(), { recursive: true });
    const name = `settings-${b}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(2).toString('hex')}.ini`;
    fs.copyFileSync(f, path.join(backDir(), name));
    const all = fs.readdirSync(backDir()).filter(n => /^settings-\d+-.*\.ini$/.test(n)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - 40))) { try { fs.unlinkSync(path.join(backDir(), old)); } catch { /* ignore */ } }
    return name;
  }

  async function runBridge(b, code) {
    const dir = bridgeDir(b);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, 'set-' + crypto.randomBytes(6).toString('hex'));
    fs.writeFileSync(base + '.part', code);
    fs.renameSync(base + '.part', base + '.lua');
    const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      if (fs.existsSync(base + '.out')) {
        await new Promise(r => setTimeout(r, 30));
        const out = fs.readFileSync(base + '.out', 'utf8').replace(/\n$/, '');
        try { fs.unlinkSync(base + '.out'); } catch { /* ignore */ }
        return out;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    let cancelled = false;
    try { fs.unlinkSync(base + '.lua'); cancelled = true; } catch { /* already picked up */ }
    throw fail('No answer from the game' + (cancelled ? ' (nothing was changed)' : ' (it may still apply the change)') + '. It only runs bridge scripts while its window is in the foreground.');
  }
  function sweep(b) {
    let names = [];
    try { names = fs.readdirSync(bridgeDir(b)); } catch { return; }
    for (const n of names) if (/^set-[a-f0-9]{12}\.(out|part|tmp|lua)$/.test(n)) {
      try { const f = path.join(bridgeDir(b), n); if (Date.now() - fs.statSync(f).mtimeMs > 20000) fs.unlinkSync(f); } catch { /* ignore */ }
    }
  }

  // writes the planned operations: through the game when it runs, into settings.ini otherwise
  async function commit(b, ops) {
    if (!ops.length) return { via: 'none', backup: null };
    if (ctx.gameRunning()) {
      if (!bridgeOn(b)) throw fail('The game is running and the test bridge is off (Bridge=0), so the settings file is not touched. Close the game and try again, or switch the bridge on (Dev tools) and restart the game.');
      const now = Date.now();
      while (stamps.length && now - stamps[0] > 1000) stamps.shift();
      if (stamps.length >= 8) throw fail('Too many changes at once; wait a second.');
      stamps.push(now);
      const results = [];
      for (let i = 0; i < ops.length; i += 100) {
        const chunk = ops.slice(i, i + 100);
        const code = 'local out = {}\nlocal function s(m, k, v) local ok, e = pcall(forge.settings.set, m, k, v); out[#out + 1] = ok and "ok" or ("ERR " .. tostring(e)) end\n' +
          chunk.map(o => `s(${luaLiteral(o.mod)}, ${luaLiteral(o.key)}, ${luaLiteral(o.value)})`).join('\n') + '\nreturn table.concat(out, "|")';
        const out = await runBridge(b, code);
        results.push(...out.split('|'));
      }
      sweep(b);
      const errs = results.filter(r => r !== 'ok');
      if (errs.length) throw fail('The game refused ' + errs.length + ' change(s): ' + errs.slice(0, 3).join('; '));
      return { via: 'live', backup: null };
    }
    const f = iniFile(b);
    const name = backup(b);
    let text = '';
    try { text = fs.readFileSync(f, 'latin1'); } catch { text = INI_HEADER; }
    const next = editIni(text, ops.map(o => ({ mod: o.mod, key: o.key, raw: o.raw })));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', Buffer.from(next, 'latin1'));
    fs.renameSync(f + '.tmp', f);
    return { via: 'file', backup: name };
  }

  async function apply(b, changes, extra = {}) {
    const p = plan(b, changes);
    if (extra.strict && p.rejected.length) throw fail('Rejected: ' + p.rejected.slice(0, 3).map(r => `${r.mod}.${r.key} ${r.why}`).join('; '), { issues: p.rejected });
    const c = await commit(b, p.ops);
    return { ...c, applied: p.ops.map(o => ({ mod: o.mod, key: o.key, value: o.value, previous: o.previous })), rejected: p.rejected, unchanged: p.same };
  }

  // ---- export / import
  function collect(b, { mod, all } = {}) {
    const { mods } = present(b), values = Object.create(null);   // no prototype: a mod called __proto__ / constructor must not reach Object.prototype
    for (const m of mods) {
      if (mod && m.mod !== mod) continue;
      for (const s of m.settings) if (all ? (s.stored || !s.inferred) : s.stored) (values[m.mod] ||= Object.create(null))[s.key] = s.value;
    }
    return values;
  }
  function exportDoc(b, opts) {
    return { format: 'forge-settings', version: 1, created: new Date().toISOString(), build: b, mods: present(b).mods.map(m => m.mod), values: collect(b, opts) };
  }
  function docChanges(b, doc, mode, onlyMods) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.values || typeof doc.values !== 'object' || Array.isArray(doc.values)) throw fail('This is not a Forge settings file (no "values").');
    const changes = [];
    const { mods } = present(b);
    const wanted = new Set();
    for (const [mod, kv] of Object.entries(doc.values)) {
      if (!kv || typeof kv !== 'object' || Array.isArray(kv)) continue;
      for (const [key, value] of Object.entries(kv)) {
        if (typeof value === 'object' && value !== null) continue;
        wanted.add(mod + '\u0000' + key);
        changes.push({ mod, key, value });
      }
    }
    if (mode === 'replace') {   // everything stored in the covered mods and not in the file goes back to default
      const covered = new Set(Array.isArray(doc.mods) ? doc.mods.filter(x => typeof x === 'string') : Object.keys(doc.values));
      for (const m of mods) if (covered.has(m.mod) && (!onlyMods || onlyMods.has(m.mod))) for (const s of m.settings) if (s.stored && !wanted.has(m.mod + '\u0000' + s.key)) changes.push({ mod: m.mod, key: s.key, value: null });
    }
    return changes;
  }
  async function importDoc(body) {
    const b = norm32(body.build);
    const mode = body.mode === 'replace' ? 'replace' : 'merge';
    const changes = docChanges(b, body.data, mode);
    const p = plan(b, changes);
    const preview = p.ops.map(o => ({ mod: o.mod, key: o.key, from: o.previous, to: o.value }));
    if (body.dryRun) return { dryRun: true, mode, changes: preview, rejected: p.rejected, unchanged: p.same };
    const c = await commit(b, p.ops);
    return { dryRun: false, mode, via: c.via, backup: c.backup, applied: p.ops.map(o => ({ mod: o.mod, key: o.key, value: o.value, previous: o.previous })), rejected: p.rejected, unchanged: p.same };
  }

  // ---- profiles
  function profFile(slug) { return path.join(profDir(), slug + '.json'); }
  function activeFile() { return path.join(profDir(), '_active.json'); }
  function readActive() { try { return JSON.parse(fs.readFileSync(activeFile(), 'utf8')) || {}; } catch { return {}; } }
  function listProfiles(b) {
    const out = [];
    let names = [];
    try { names = fs.readdirSync(profDir()); } catch { /* none yet */ }
    const active = readActive()[b];
    for (const n of names.sort()) {
      if (!/^[a-z0-9][a-z0-9._-]*\.json$/.test(n)) continue;
      try {
        const d = JSON.parse(fs.readFileSync(path.join(profDir(), n), 'utf8'));
        if (d && d.format === 'forge-settings-profile') out.push({ id: n.slice(0, -5), name: d.name, created: d.created, mods: Object.keys(d.values || {}).length, options: Object.values(d.values || {}).reduce((x, kv) => x + Object.keys(kv).length, 0), active: active === n.slice(0, -5) });
      } catch { /* skip a broken file */ }
    }
    return out;
  }
  async function profile(body) {
    const b = norm32(body.build);
    const action = body.action;
    if (action === 'save') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 40 || !/^[\w .+()-]+$/.test(name)) throw fail('Give the profile a name: letters, digits, spaces, - _ . ( ) +, up to 40 characters.');
      const slug = slugOf(name);
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(slug) || /[._-]$/.test(slug) && slug.endsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/.test(slug)) throw fail('That name cannot be used as a profile name; start it with a letter or digit.');
      if (fs.existsSync(profFile(slug)) && !body.overwrite) throw fail(`A profile called "${name}" exists already.`, { overridable: 'overwrite' });
      const doc = { format: 'forge-settings-profile', version: 1, name, created: new Date().toISOString(), build: b, mods: present(b).mods.map(m => m.mod), values: collect(b) };
      fs.mkdirSync(profDir(), { recursive: true });
      fs.writeFileSync(profFile(slug) + '.tmp', JSON.stringify(doc, null, 2));
      fs.renameSync(profFile(slug) + '.tmp', profFile(slug));
      const act = readActive(); act[b] = slug; fs.writeFileSync(activeFile(), JSON.stringify(act));
      return { saved: slug, name, options: Object.values(doc.values).reduce((x, kv) => x + Object.keys(kv).length, 0) };
    }
    const id = typeof body.id === 'string' ? body.id : '';
    if (action === 'delete') {
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || !fs.existsSync(profFile(id))) throw fail('No such profile.');
      fs.unlinkSync(profFile(id));
      const act = readActive(); for (const k of Object.keys(act)) if (act[k] === id) delete act[k];
      fs.writeFileSync(activeFile(), JSON.stringify(act));
      return { deleted: id };
    }
    if (action === 'apply') {
      let doc, mode = 'replace', label;
      if (body.builtin) {
        const p = PRESETS[body.builtin];
        if (!Object.prototype.hasOwnProperty.call(PRESETS, body.builtin)) throw fail('No such preset.');
        doc = { values: p.values }; mode = 'merge'; label = p.name;
      } else {
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || !fs.existsSync(profFile(id))) throw fail('No such profile.');
        try { doc = JSON.parse(fs.readFileSync(profFile(id), 'utf8')); } catch { throw fail('That profile file is damaged.'); }
        label = doc.name;
      }
      const changes = docChanges(b, doc, mode);
      const p = plan(b, changes);
      // presets mention mods that may not be installed: those are skipped quietly, real mistakes are reported
      const preview = p.ops.map(o => ({ mod: o.mod, key: o.key, from: o.previous, to: o.value }));
      if (body.dryRun) return { dryRun: true, name: label, changes: preview, rejected: body.builtin ? [] : p.rejected, unchanged: p.same };
      const c = await commit(b, p.ops);
      if (!body.builtin) { const act = readActive(); act[b] = id; fs.mkdirSync(profDir(), { recursive: true }); fs.writeFileSync(activeFile(), JSON.stringify(act)); }
      return { dryRun: false, name: label, via: c.via, backup: c.backup, applied: p.ops.map(o => ({ mod: o.mod, key: o.key, value: o.value, previous: o.previous })), rejected: body.builtin ? [] : p.rejected, unchanged: p.same };
    }
    throw fail('Unknown profile action.');
  }

  async function reset(body) {
    const b = norm32(body.build);
    const { mods } = present(b);
    const changes = [];
    if (body.key !== undefined && typeof body.mod !== 'string') throw fail('A key needs a mod.');
    for (const m of mods) {
      if (body.mod !== undefined && m.mod !== body.mod) continue;
      for (const s of m.settings) if (s.stored && (body.key === undefined || s.key === body.key)) changes.push({ mod: m.mod, key: s.key, value: null });
    }
    if (body.mod !== undefined && !mods.some(m => m.mod === body.mod)) throw fail('No such mod.');
    if (body.dryRun) return { dryRun: true, count: changes.length };
    return apply(b, changes);
  }

  return {
    get(p, q) {
      if (p === '/api/settings') return state(q.get('build'));
      if (p === '/api/settings/export') {
        const b = norm32(q.get('build'));
        const mod = q.get('mod') || undefined;
        if (mod && !NAME_RE.test(mod)) throw fail('Bad mod name.');
        return exportDoc(b, { mod, all: q.get('all') === '1' });
      }
    },
    post(p, body) {
      body = body && typeof body === 'object' ? body : {};
      if (p === '/api/settings/set') return apply(norm32(body.build), body.changes, { strict: !!body.strict });
      if (p === '/api/settings/reset') return reset(body);
      if (p === '/api/settings/import') return importDoc(body);
      if (p === '/api/settings/profile') return profile(body);
    },
  };
};
module.exports.internals = { tokenize, extractDeclares, readSource, parseIni, decodeRaw, encodeRaw, editIni, luaLiteral, norm, PRESETS, UNK, LuaTable };
