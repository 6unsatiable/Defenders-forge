'use strict';
// node tests/docs-tests.js <work dir outside the game>
// Checks the documentation: markdown renderer, API extraction from loader/proxy.cpp, the cookbook mods (syntax with the
// project's Lua 5.4 when a luac/lua binary exists, otherwise a simple block-balance check; every forge.* name used must
// exist), the static site build, the editor's docs extension and the repo files (.github, .gitignore).
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
const ROOT = path.resolve(__dirname, '..');
const md = require('../docs/md'), apilib = require('../docs/apilib'), builder = require('../docs/build-docs');
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };

// ---- markdown renderer ----
{
  const h = md.render('# T\n\n<script>alert(1)</script> **b** *i* `c<d`\n\n[x](javascript:alert(1)) [y](page.md#a) [z](https://example.com)\n\n- a\n- b\n\n1. one\n2. two\n\n| h1 | h2 |\n|---|---|\n| 1 | 2 |\n\n```lua\nlocal a <const> = "<b>"\n```\n\n> quote', { linkHook: x => x }).html;
  ok(!/<script/i.test(h) && h.includes('&lt;script&gt;'), 'html is escaped');
  ok(!/href="javascript:/i.test(h), 'javascript: links are neutralised');
  ok(h.includes('<strong>b</strong>') && h.includes('<em>i</em>') && h.includes('<code>c&lt;d</code>'), 'inline formatting');
  ok(h.includes('<ul><li>a</li><li>b</li></ul>') && h.includes('<ol><li>one</li><li>two</li></ol>'), 'lists');
  ok(h.includes('<table>') && h.includes('<th>h1</th>') && h.includes('<td>2</td>'), 'tables');
  ok(h.includes('<pre class="code" data-lang="lua"><code>local a &lt;const&gt; = &quot;&lt;b&gt;&quot;</code></pre>'), 'fenced code is escaped');
  ok(h.includes('<blockquote>') && h.includes('rel="noopener noreferrer"'), 'quote and external link');
  ok(md.render('# A\n\n# A').html.includes('id="a-2"'), 'unique heading ids');
  ok(md.title('x\n# Hello `w`\n', 'f') === 'Hello w' && md.title('none', 'f') === 'f', 'title');
}

// ---- API extraction ----
const have = fs.existsSync(apilib.PROXY);
const api = have ? apilib.load() : null;
const FORGE_EXPECT = ['log', 'hook', 'after', 'command', 'tick', 'all', 'find', 'call', 'callx', 'timer', 'every', 'cancel', 'time', 'store', 'recall'];
if (have) {
  const names = api.forge.map(e => e.name);
  ok(FORGE_EXPECT.every(n => names.includes(n)), 'core forge.* functions are extracted: ' + FORGE_EXPECT.filter(n => !names.includes(n)));
  for (const g of ['forge', 'object', 'call', 'struct', 'list'])
    for (const e of api[g]) ok(apilib.DESCRIPTIONS[g][e.name], `${g}.${e.name} is registered in proxy.cpp but undescribed (docs/apilib.js)`);
  for (const g of Object.keys(apilib.DESCRIPTIONS)) for (const n of Object.keys(apilib.DESCRIPTIONS[g]))
    ok(api[g].some(e => e.name === n), `${g}.${n} is described but no longer registered`);
  ok(api.settings.some(s => s.key === 'Structs'), 'forge.ini settings extracted');
  const page = apilib.markdown(api);
  ok(page.includes('`forge.hook("Class.Function", fn)`') && page.includes('## Helpers from the bundled mods'), 'api page content');
}
const FORGE = new Set(have ? api.forge.map(e => e.name) : Object.keys(apilib.DESCRIPTIONS.forge));
const METHODS = new Set(['object', 'call', 'struct', 'list'].flatMap(g => Object.keys(apilib.DESCRIPTIONS[g])));
// string/table methods that are called with ":" in Lua
const LUA_METHODS = new Set(['match', 'gsub', 'gmatch', 'find', 'format', 'rep', 'sub', 'lower', 'upper', 'len', 'byte', 'reverse']);
const KNOWN_HOOKS = new Set([
  'DunDefGameReplicationInfo.BeganCombatPhase', 'DunDefGameReplicationInfo.EndedCombatPhase', 'DunDefGameReplicationInfo.PostBeginPlay',
  'DunDefPlayer.SetMyCustomColors', 'DunDefViewportClient.PostRender', 'Console.InputKey', 'DunDefPlayer.TakeDamage',
  'DunDefPlayerController.ControlEmulatorPlayer4', 'DunDefPlayer_Summoner.TakeDamage', 'Main.SetFinalWaveNumber',
  'Main.WaveSpawnerCreateEnemy', 'PlayMovie', 'QuitToMainMenu', 'WipeKickedPlayers']);
const KNOWN_CALLS = new Set(['ConsoleCommand', 'DrawTextShadowed', 'DrawTile', 'GetNudgedScaleTo768', 'SetDrawColor', 'SetPos', 'Server_Activate',
  'LoadLevel', 'LoadMission', 'ServerCreateDroppedEquipment', 'SetActiveHero', 'GetHeroManager', 'NotifyManaChanged',
  'ServerWantToSkipBuildPhase', 'Spawn', 'IsLocalPlayerController']);

// ---- cookbook ----
function findBin(cands) {
  for (const c of cands.filter(Boolean)) {
    const r = spawnSync(c, ['-v'], { encoding: 'utf8' });
    if (r.status === 0 && /Lua 5\.4/.test((r.stdout || '') + (r.stderr || ''))) return c;
  }
  return null;
}
const T = (process.env.LUA_BIN || require('os').homedir() + '\\tools\\lua-5.4.9\\bin') + '\\';
const luac = findBin([process.env.LUAC, T + 'luac.exe', 'luac5.4', 'luac']);
const luaRun = findBin([process.env.LUA, T + 'lua.exe', 'lua5.4', 'lua']);
console.log(luac || luaRun ? 'Lua 5.4: ' + [luac && 'luac ' + luac, luaRun && 'lua ' + luaRun].filter(Boolean).join(', ') : 'no Lua 5.4 binary: using the block-balance check');
function balance(src) {   // crude fallback: strips strings and comments, then pairs block openers with "end"
  const s = src.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, ' ').replace(/--[^\n]*/g, ' ').replace(/"(\\.|[^"\\\n])*"|'(\\.|[^'\\\n])*'/g, '""');
  const w = s.match(/\b(function|if|do|for|while|repeat|end|until|then|elseif|else)\b|[()\[\]{}]/g) || [];
  let blocks = 0, paren = 0, curl = 0, loopDo = 0;
  for (const t of w) {
    if (t === 'function' || t === 'if' || t === 'repeat') blocks++;
    else if (t === 'for' || t === 'while') { blocks++; loopDo++; }
    else if (t === 'do') { if (loopDo > 0) loopDo--; else blocks++; }
    else if (t === 'end' || t === 'until') blocks--;
    else if (t === '(') paren++; else if (t === ')') paren--; else if (t === '{') curl++; else if (t === '}') curl--;
    if (blocks < 0 || paren < 0 || curl < 0) return false;
  }
  return blocks === 0 && paren === 0 && curl === 0;
}
const mods = builder.readCookbook();
ok(mods.length >= 12, 'cookbook has at least 12 mods (' + mods.length + ')');
const harness = path.join(work, 'harness.lua');
fs.writeFileSync(harness, `local file = ...
local reg = {}
local function rec(kind) return function(a, b) reg[#reg + 1] = kind .. ":" .. tostring(type(a) == "string" and a or "") ; return #reg end end
forge = setmetatable({ hook = rec("hook"), after = rec("after"), command = rec("command"), tick = rec("tick"), timer = rec("timer"), every = rec("every"),
  cancel = function() end, log = function() end, time = function() return 0 end, store = function() end,
  recall = function(_, d) return d end, all = function() return {} end, find = function() return nil end, call = function() end, callx = function() end }, { __index = function(_, k) error("unknown forge." .. k) end })
local f, err = loadfile(file); if not f then print("LOADERR " .. err) os.exit(1) end
local ok, e = pcall(f); if not ok then print("RUNERR " .. tostring(e)) os.exit(1) end
print("OK " .. #reg)
`);
for (const m of mods) {
  const id = m.name + '.lua';
  ok(m.title && m.level && m.what && m.uses, id + ' has Title/Level/What it does/Uses header');
  ok(/^(beginner|intermediate|advanced)$/.test(m.level), id + ' level is beginner, intermediate or advanced');
  // syntax
  const file = path.join(ROOT, 'docs', 'cookbook', m.file);
  if (luac) { const r = spawnSync(luac, ['-p', file], { encoding: 'utf8' }); ok(r.status === 0, id + ' syntax: ' + (r.stderr || '').trim()); }
  else if (luaRun) { const r = spawnSync(luaRun, ['-e', 'assert(loadfile(arg[1]))', file], { encoding: 'utf8' }); ok(r.status === 0, id + ' syntax: ' + (r.stderr || '').trim()); }
  else ok(balance(m.src), id + ' block balance');
  // loads and registers with a stub forge (needs a lua.exe; luac cannot run code)
  if (luaRun) { const r = spawnSync(luaRun, [harness, file], { encoding: 'utf8' }); ok(r.status === 0 && /^OK \d+/.test(r.stdout), id + ' runs with a stub forge: ' + (r.stdout + r.stderr).trim()); }
  // names
  const code = m.src.replace(/--[^\n]*/g, '');
  for (const x of code.matchAll(/\bforge\.(\w+)/g)) ok(FORGE.has(x[1]), `${id}: forge.${x[1]} does not exist`);
  for (const x of code.matchAll(/:(\w+)\s*[("{]/g)) ok(METHODS.has(x[1]) || LUA_METHODS.has(x[1]), `${id}: method :${x[1]} is not a known object, call or string method`);
  for (const x of code.matchAll(/\bForge(Net|Menu)\.(\w+)/g)) ok(apilib.HELPERS['Forge' + x[1]].names[x[2]], `${id}: Forge${x[1]}.${x[2]} does not exist`);
  for (const x of code.matchAll(/forge\.(?:hook|after)\(\s*"([^"]+)"/g)) ok(KNOWN_HOOKS.has(x[1]), `${id}: hook ${x[1]} is not one proven in the game (add it to KNOWN_HOOKS only after testing)`);
  for (const x of code.matchAll(/forge\.callx?\(\s*[\w.]+\s*,\s*"(\w+)"/g)) ok(KNOWN_CALLS.has(x[1]), `${id}: forge.call of ${x[1]} is not a function used by the tested mods`);
  ok(!/\b(os\.execute|io\.|require|dofile|loadfile|load\()/.test(code), id + ' uses only the sandboxed libraries');
  // mod names used in the cookbook must also match the real helper source when it is installed
}
// the helper tables match the bundled mods when those are installed
for (const [h, info] of Object.entries(apilib.HELPERS)) {
  for (const base of [path.join(ROOT, '..', 'Binaries', 'Win32', 'ForgeMods', 'mods')]) {
    const f = path.join(base, info.file);
    if (!fs.existsSync(f)) continue;
    const src = fs.readFileSync(f, 'utf8');
    for (const n of Object.keys(info.names)) ok(new RegExp(`function ${h}\\.${n}\\b|${h}\\.${n}\\s*=`).test(src), `${h}.${n} defined in ${info.file}`);
  }
}

// ---- site build ----
const out = path.join(work, 'site');
const r = builder.build({ out, generate: false });
ok(r.problems.length === 0, 'no broken page links or undescribed API: ' + r.problems.join('; '));
for (const s of ['index', 'getting-started', 'lua-api', 'api-reference', 'cookbook']) ok(fs.existsSync(path.join(out, s + '.html')), s + '.html built');
ok(fs.existsSync(path.join(out, 'search-index.js')) && fs.existsSync(path.join(out, 'site.js')), 'search files built');
const idx = fs.readFileSync(path.join(out, 'search-index.js'), 'utf8');
ok(idx.startsWith('window.DOCS_INDEX=') && idx.includes('forge.hook'), 'search index has page text');
ok(fs.readdirSync(path.join(out, 'cookbook')).length === mods.length, 'cookbook files copied to the site');
ok(/<input id="q"/.test(fs.readFileSync(path.join(out, 'index.html'), 'utf8')), 'search box in pages');
// generated pages in docs/ are up to date with their sources
const cb = fs.readFileSync(path.join(ROOT, 'docs', 'cookbook.md'), 'utf8').replace(/\r\n/g, '\n');
ok(cb === builder.cookbookMarkdown(mods), 'docs/cookbook.md is current (run node docs/build-docs.js)');
if (have) ok(fs.readFileSync(path.join(ROOT, 'docs', 'api-reference.md'), 'utf8').replace(/\r\n/g, '\n') === apilib.markdown(api), 'docs/api-reference.md is current (run node docs/build-docs.js)');
// every page that exists is linked from the build order
for (const f of fs.readdirSync(path.join(ROOT, 'docs')).filter(f => f.endsWith('.md'))) ok(builder.pageList().includes(f.slice(0, -3)), f + ' is in the page list');

// ---- editor extension ----
{
  const ext = require('../server/ext/docs.js')({ root: ROOT });
  const list = ext.get('/api/docs');
  ok(list.available && list.pages.length >= 10 && list.cookbook.length === mods.length, 'ext: page list');
  ok(list.pages.every(p => p.title && p.group), 'ext: pages have title and group');
  const d = ext.get('/api/docs/lua-api');
  ok(d.slug === 'lua-api' && d.markdown.includes('forge.hook'), 'ext: page markdown');
  ok(ext.get('/api/docs/api-reference').markdown.includes('forge.hook'), 'ext: api page');
  for (const bad of ['/api/docs/..', '/api/docs/..%2Fserver', '/api/docs/nope', '/api/docs/INDEX', '/api/docs/a.b', '/api/docs/cookbook/..%2f..%2fx.lua', '/api/docs/cookbook/zzz.lua']) {
    const x = ext.get(bad); ok(!x || x.error, 'ext: refuses ' + bad);
  }
  const raw = ext.get('/api/docs/cookbook/hello-command.lua');
  ok(raw.__raw && /forge\.command/.test(raw.body.toString()), 'ext: cookbook source');
  ok(ext.get('/api/docs/md.js').__raw && ext.get('/api/docs/md.js').body.length > 1000, 'ext: renderer script');
  ok(ext.get('/api/docs/search').pages.every(p => p.text.length > 20), 'ext: search index');
  ok(ext.get('/api/docs/index').markdown && ext.get('/api/docs/index').slug === 'index', 'ext: the home page "index" is served as a page, not the search index');
  ok(ext.get('/api/other') === undefined && ext.post === undefined, 'ext: passes other routes, has no write routes');
  const empty = require('../server/ext/docs.js')({ root: work });
  ok(empty.get('/api/docs').available === false && empty.get('/api/docs').pages.length === 0, 'ext: no docs folder is handled');
}

// ---- repo files ----
const rd = f => fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '';
const ci = rd('.github/workflows/ci.yml');
ok(/windows-latest/.test(ci) && /ubuntu-latest/.test(ci) && /tests\/all\.js/.test(ci), 'ci.yml runs tests/all.js on windows and ubuntu');
for (const f of ['bug.yml', 'feature.yml', 'mod-submission.yml']) ok(/^name:/m.test(rd('.github/ISSUE_TEMPLATE/' + f)) && /body:/.test(rd('.github/ISSUE_TEMPLATE/' + f)), 'issue template ' + f);
ok(rd('.github/pull_request_template.md').length > 50, 'PR template');
const gi = rd('.gitignore');
for (const pat of ['dist', 'data', 'node_modules', '*.bak', 'forge-data']) ok(gi.split(/\r?\n/).some(l => l.replace(/^\//, '').replace(/\/$/, '') === pat), '.gitignore has ' + pat);
ok(!gi.split(/\r?\n/).some(l => /^\/?packages\/?$/.test(l.trim())), '.gitignore keeps packages');
ok(/licen[sc]e/i.test(rd('CONTRIBUTING.md')), 'CONTRIBUTING.md lists license options');

console.log(`${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
