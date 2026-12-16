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
  ok(h.includes('<pre class="code" data-lang="lua"><code><span class="tk-k">local</span> a &lt;const&gt; = <span class="tk-s">&quot;&lt;b&gt;&quot;</span></code></pre>'), 'fenced code is highlighted and escaped');
  ok(h.includes('<blockquote>') && h.includes('rel="noopener noreferrer"'), 'quote and external link');
  ok(md.render('# A\n\n# A').html.includes('id="a-2"'), 'unique heading ids');
  ok(md.title('x\n# Hello `w`\n', 'f') === 'Hello w' && md.title('none', 'f') === 'f', 'title');
}

// ---- highlighter and callouts ----
{
  const hl = md.highlight('lua', '-- c <b>\nlocal s = "</code><script>" -- x\nforge.hook("A.b", function(call) return 1 end)');
  ok(!/<script/i.test(hl) && hl.includes('&lt;script&gt;'), 'highlighter escapes HTML inside strings and comments');
  ok(hl.includes('<span class="tk-c">-- c &lt;b&gt;</span>') && hl.includes('tk-b">forge') && hl.includes('tk-f">hook'), 'lua comments, builtins and calls');
  ok(md.highlight('lua', 'x').replace(/<[^>]*>/g, '') === 'x' && md.highlight('nope', 'a<b') === 'a&lt;b', 'unknown language is only escaped');
  ok(md.highlight('json', '{"a": [1, true]}').includes('tk-p">&quot;a&quot;'), 'json keys');
  ok(md.highlight('powershell', '$env:PORT = 8790 # c').includes('tk-v">$env:PORT'), 'powershell variables');
  ok(md.highlight('ini', '[Forge]\nStructs=1').includes('tk-k">[Forge]'), 'ini sections');
  // the highlighter never changes the text: removing the tags gives the original back
  for (const [l, src] of [['lua', 'local a = {1, 2.5, "x\\"y"} --[[ long\ncomment ]] return a'], ['json', '{"k": "v", "n": -1.5e3, "t": null}'], ['bat', '@echo off\nREM hi\nset X=%CD%']])
    ok(md.highlight(l, src).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') === src, 'round trip ' + l);
  const c = md.render('> **Tip.** one\n> two\n\n> **Warning:** careful\n\n> plain quote').html;
  ok(c.includes('<div class="callout tip"') && c.includes('callout warning') && c.includes('<blockquote><p>plain quote'), 'callouts and plain quotes');
  ok(md.slug("Structs=1 and forge.ini") === 'structs1-and-forgeini', 'heading ids follow the GitHub rule');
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
const FORGE = new Set([...(have ? api.forge.map(e => e.name) : Object.keys(apilib.DESCRIPTIONS.forge)), 'settings', 'fs', 'perf', 'guard', 'mods']);   // forge.settings is a Lua table made by the loader's prelude
const METHODS = new Set(['object', 'call', 'struct', 'list'].flatMap(g => Object.keys(apilib.DESCRIPTIONS[g])));
// string/table methods that are called with ":" in Lua
const LUA_METHODS = new Set(['match', 'gsub', 'gmatch', 'find', 'format', 'rep', 'sub', 'lower', 'upper', 'len', 'byte', 'reverse']);
const KNOWN_HOOKS = new Set([
  'DunDefGameReplicationInfo.BeganCombatPhase', 'DunDefGameReplicationInfo.EndedCombatPhase', 'DunDefGameReplicationInfo.PostBeginPlay',
  'DunDefPlayer.SetMyCustomColors', 'DunDefViewportClient.PostRender', 'Console.InputKey', 'DunDefPlayer.TakeDamage',
  'DunDefPlayerController.ControlEmulatorPlayer4', 'DunDefPlayer_Summoner.TakeDamage', 'Main.SetFinalWaveNumber',
  'Main.WaveSpawnerCreateEnemy', 'PlayMovie', 'QuitToMainMenu', 'WipeKickedPlayers',
  // also used by the bundled mods in the game (tests/docs-examples-tests.js holds the longer list the cookbook examples are checked against)
  'DunDefEnemy.TakeDamage', 'DunDefEnemy.PostBeginPlay', 'DunDefEnemy.Died', 'Main.ShowGameOver', 'DunDefTower.PostBeginPlay', 'DunDefTower.DoUpgrade', 'DunDefDroppedEquipment.PostBeginPlay',
  'DunDefPlayer.Died', 'DunDefGameReplicationInfo.DoLevelVictory', 'DunDefPlayer.UpdateStats', 'DunDefHUD.PostRender', 'PlayerController.ServerSay']);
const KNOWN_CALLS = new Set(['ConsoleCommand', 'DrawTextShadowed', 'DrawTile', 'GetNudgedScaleTo768', 'SetDrawColor', 'SetPos', 'Server_Activate',
  'LoadLevel', 'LoadMission', 'ServerCreateDroppedEquipment', 'SetActiveHero', 'GetHeroManager', 'NotifyManaChanged',
  'ServerWantToSkipBuildPhase', 'Spawn', 'IsLocalPlayerController', 'HealDamage', 'GetHealth', 'GetCostToUpgradeTower', 'TextSize', 'GetNameIndex_QualityDescriptor', 'ClientTravel', 'GetMapName']);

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
  cancel = function() end, log = function() end, settings = { declare = function() end, get = function(_, _, d) return d or 1 end, set = function() end, nudge = function() end, reset = function() end, onchange = function() end, declared = function() return {} end, definition = function() end, format = function() return '' end },
  fs = {}, perf = {}, guard = {}, mods = function() return {} end, time = function() return 0 end, store = function() end,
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
  ok(!/\b(os\.execute|io\.|require|dofile|loadfile)|(^|[^.\w])load\(/.test(code), id + ' uses only the sandboxed libraries');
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


// ---- every code block in every page ----
{
  const pages = builder.pageList().filter(s => s !== 'api-reference' && s !== 'cookbook');   // those two are generated from checked sources
  let lua = 0, json = 0;
  const tmp = path.join(work, 'blocks'); fs.mkdirSync(tmp, { recursive: true });
  for (const slug of pages) {
    const src = fs.readFileSync(path.join(ROOT, 'docs', slug + '.md'), 'utf8').replace(/\r\n/g, '\n');
    const blocks = [...src.matchAll(/^```([\w-]*)\n([\s\S]*?)^```/gm)];
    ok((src.match(/^```/gm) || []).length % 2 === 0, slug + '.md has balanced code fences');
    blocks.forEach((b, i) => {
      const id = slug + '.md block ' + (i + 1) + ' (' + (b[1] || 'plain') + ')';
      if (b[1] === 'lua') {
        lua++;
        const f = path.join(tmp, slug + '-' + i + '.lua'); fs.writeFileSync(f, b[2]);
        if (luac) { const r = spawnSync(luac, ['-p', f], { encoding: 'utf8' }); ok(r.status === 0, id + ' parses: ' + (r.stderr || '').trim()); }
        else ok(balance(b[2]), id + ' block balance');
        const code = b[2].replace(/--[^\n]*/g, '');
        for (const x of code.matchAll(/\bforge\.(\w+)/g)) ok(FORGE.has(x[1]), id + ': forge.' + x[1] + ' does not exist');
        for (const x of code.matchAll(/\bForge(Net|Menu)\.(\w+)/g)) ok(apilib.HELPERS['Forge' + x[1]].names[x[2]], id + ': Forge' + x[1] + '.' + x[2] + ' does not exist');
        ok(!/\b(os\.execute|io\.open|dofile|loadfile|require)\b/.test(code), id + ' uses only the sandboxed libraries');
      } else if (b[1] === 'json') {
        json++;
        const t = b[2].replace(/\/\/[^\n]*/g, '');
        if (!/CURVE|\.\.\./.test(t)) { let good = true; try { JSON.parse(t); } catch { good = false; } ok(good, id + ' is valid JSON'); }
      }
    });
  }
  ok(lua >= 15, 'the pages contain Lua examples that were checked (' + lua + ')');
  // the tutorial shows exactly the cookbook files it says it does
  const body = f => fs.readFileSync(path.join(ROOT, 'docs', 'cookbook', f), 'utf8').replace(/\r\n/g, '\n').replace(/^(--[^\n]*\n)+/, '').trim();
  const t1 = fs.readFileSync(path.join(ROOT, 'docs', 'tutorial-first-mod.md'), 'utf8').replace(/\r\n/g, '\n');
  ok(t1.includes(body('tough-hero.lua')), 'tutorial-first-mod shows tough-hero.lua exactly');
  ok(t1.includes(body('hello-command.lua')), 'tutorial-first-mod shows hello-command.lua exactly');
  const t4 = fs.readFileSync(path.join(ROOT, 'docs', 'tutorial-items-art.md'), 'utf8').replace(/\r\n/g, '\n');
  ok(t4.includes(body('my-item.lua')), 'tutorial-items-art shows my-item.lua exactly');
  const rm = fs.readFileSync(path.join(ROOT, 'docs', 'ref-menu.md'), 'utf8');
  ok(/cookbook\.md#a-page-in-the-forge-menu/.test(rm) && mods.some(m => m.title === 'A page in the Forge menu'), 'ref-menu points at the menu cookbook entry');
  // every page is in a sidebar group, and the groups name no missing page
  const listed = builder.GROUPS.flatMap(g => g[1]);
  for (const s of builder.pageList()) ok(listed.includes(s), s + ' is in a sidebar group');
  for (const s of listed) ok(fs.existsSync(path.join(ROOT, 'docs', s + '.md')), 'group page exists: ' + s);
  for (const s of ['tutorial-first-mod', 'tutorial-first-map', 'tutorial-host-with-friend', 'tutorial-items-art', 'faq', 'ref-settings', 'ref-menu', 'ref-events', 'guide-waves', 'guide-perks-runmods'])
    ok(listed.includes(s), 'new page is listed: ' + s);
  // the disclaimer stays
  ok(/not affiliated with or endorsed by Trendy/i.test(fs.readFileSync(path.join(ROOT, 'docs', 'index.md'), 'utf8')), 'index.md keeps the unofficial-project disclaimer');
  // the statement "multiplayer not tested" must not come back
  for (const s of builder.pageList()) { const t = fs.readFileSync(path.join(ROOT, 'docs', s + '.md'), 'utf8'); ok(!/was not tested with a real host and client|Real host\/join has not been tested/.test(t), s + '.md has no stale multiplayer claim'); }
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


// ---- site features ----
{
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const page = fs.readFileSync(path.join(out, 'tutorial-first-mod.html'), 'utf8');
  ok(/class="skip"/.test(home) && /aria-label="Documentation"/.test(home) && /<noscript>/.test(home), 'skip link, labelled navigation, noscript note');
  ok(/class="crumbs"/.test(page) && /aria-current="page"/.test(page) && /rel="next"/.test(page) && /rel="prev"/.test(page), 'breadcrumb and previous / next');
  ok(/class="codebox"/.test(page) && /class="copy"/.test(page) && /tk-k/.test(page), 'code blocks have a bar, a copy button and highlighting');
  ok(/class="anchor"/.test(page) && /aside class="toc"[^>]*><h4>On this page/.test(page), 'heading links and the on-page outline');
  ok(/class="callout note"/.test(page), 'callouts are rendered');
  ok(/<details open><summary>Tutorials/.test(page), 'the current section is open in the sidebar');
  ok(!/<script>[^<]*alert/.test(page) && !/\son\w+=/i.test(page.replace(/<pre[\s\S]*?<\/pre>/g, '')), 'no inline event handlers');
  const css = fs.readFileSync(path.join(out, 'site.css'), 'utf8');
  ok(/@media print/.test(css) && /@media\(max-width:860px\)/.test(css) && /prefers-reduced-motion/.test(css) && /:focus-visible/.test(css), 'print, responsive, reduced-motion and focus styles');
  ok(fs.existsSync(path.join(out, '404.html')), '404 page');
  const si = JSON.parse(fs.readFileSync(path.join(out, 'search-index.js'), 'utf8').replace(/^window\.DOCS_INDEX=/, '').replace(/;$/, ''));
  ok(si.every(p => p.group && Array.isArray(p.heads)) && si.some(p => p.heads.length > 3), 'search index has groups and headings');
  // every html page: ids unique, every local link and anchor resolves
  const htmls = fs.readdirSync(out).filter(f => f.endsWith('.html'));
  const idsOf = {}; for (const f of htmls) { const t = fs.readFileSync(path.join(out, f), 'utf8'); const ids = [...t.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); idsOf[f] = new Set(ids); ok(ids.length === idsOf[f].size, f + ' has unique ids: ' + ids.filter((x, i) => ids.indexOf(x) !== i)); }
  for (const f of htmls) {
    const t = fs.readFileSync(path.join(out, f), 'utf8');
    for (const m of t.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      const h = m[1]; if (/^(https?:|mailto:)/.test(h)) continue;
      const [file, hash] = h.split('#'); const target = file || f;
      if (!fs.existsSync(path.join(out, target))) { ok(false, f + ' links to missing file ' + h); continue; }
      if (hash && target.endsWith('.html')) ok(idsOf[target] && idsOf[target].has(decodeURIComponent(hash)), f + ' links to missing anchor ' + h);
    }
  }
  // the in-tool docs page
  const dh = fs.readFileSync(path.join(ROOT, 'web', 'docs.html'), 'utf8');
  for (const m of dh.matchAll(/(?:src|href)="(?!\/api|http|#)([^"]+)"/g)) ok(fs.existsSync(path.join(ROOT, 'web', m[1].replace(/^\//, ''))), 'docs.html references an existing file: ' + m[1]);
  ok(/class="skipLink"/.test(dh) && /aria-label="Search the documentation"/.test(dh) && /docs-extra\.js/.test(dh), 'docs.html: skip link, labelled search, polish script');
  const dc = fs.readFileSync(path.join(ROOT, 'web', 'docs.css'), 'utf8');
  ok(/\.callout\.tip/.test(dc) && /\.tk-k/.test(dc) && /@media print/.test(dc) && /prefers-reduced-motion/.test(dc), 'docs.css: callouts, syntax colours, print, reduced motion');
  // node can load the polish script as syntax (it needs a DOM to run)
  const sx = spawnSync(process.execPath, ['--check', path.join(ROOT, 'web', 'docs-extra.js')], { encoding: 'utf8' }); ok(sx.status === 0, 'docs-extra.js syntax: ' + sx.stderr);
  const sy = spawnSync(process.execPath, ['--check', path.join(ROOT, 'docs', 'theme', 'site.js')], { encoding: 'utf8' }); ok(sy.status === 0, 'site.js syntax: ' + sy.stderr);
}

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
