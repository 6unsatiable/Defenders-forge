'use strict';
// Builds a static, GitHub-Pages-ready package index from packages/ (and optionally more folders) and the docs.
//   node scripts/build-index.js [--out docs/site-index] [--title "..."] [--base-url https://user.github.io/repo/site-index/]
//        [--extra <dir> ...] [--no-files] [--no-docs] [--date 2026-01-01T00:00:00Z]
// Output (all plain files, no build step needed on the host): index.html, packages/<id>.html, packages.json (workshop index schema 1),
// mods.json, files/*.forgemod (unless --no-files), site.css, site.js, .nojekyll, .generated.json (what this script wrote, so a rebuild removes stale files).
// Offline: reads only this repository. Used by the tool's Mod index page too (server/ext/modindex.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const modpack = require('../server/modpack').internals;

const ROOT = path.resolve(__dirname, '..');
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_PACKAGE = 3 * 1024 * 1024;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const httpsUrl = u => (typeof u === 'string' && /^https:\/\/[^\s"'<>]{1,400}$/i.test(u) ? u : '');

const DEFAULTS = { title: "Defender's Forge package index", baseUrl: '', includeFiles: true, includeDocs: true };

function describeMod(src) {
  // the first block of leading "--" comment lines is the description
  const lines = src.replace(/\r\n/g, '\n').split('\n'), out = [];
  for (const l of lines) { const m = /^--+\s?(.*)$/.exec(l.trim()); if (m) { if (m[1] && !/^[-=]+$/.test(m[1])) out.push(m[1].trim()); } else if (l.trim() === '' && !out.length) continue; else break; }
  return out.join(' ').slice(0, 240);
}

// -> { packages:[{...entry, files, mods:[{name, lines, hooks, commands, description}] }], problems:[] }
function collect(root, extraDirs = []) {
  const dirs = [path.join(root, 'packages'), ...extraDirs];
  const byId = new Map(), problems = [];
  for (const dir of dirs) {
    let names = []; try { names = fs.readdirSync(dir).sort(); } catch { continue; }
    for (const n of names) {
      if (!/\.forgemod$/i.test(n)) continue;
      const file = path.join(dir, n);
      try {
        const st = fs.statSync(file); if (!st.isFile()) continue;
        if (st.size > MAX_PACKAGE) throw new Error('larger than 3 MB');
        const buf = fs.readFileSync(file), entries = modpack.zipRead(buf), by = new Map(entries.map(e => [e.name, e.data]));
        if (!by.has('mod.json')) throw new Error('no mod.json');
        const m = JSON.parse(by.get('mod.json').toString('utf8'));
        if (m.format !== 1 || !ID_RE.test(m.id || '') || !VER_RE.test(m.version || '') || typeof m.name !== 'string' || !m.name || !Array.isArray(m.mods) || !m.mods.every(x => NAME_RE.test(x))) throw new Error('invalid mod.json');
        const mods = m.mods.map(name => {
          const d = by.get('mods/' + name + '.lua'); if (!d) throw new Error('lists ' + name + ' but does not contain it');
          const src = d.toString('utf8');
          return { name, lines: src.split('\n').length, hooks: modpack.hookTargets(src), commands: modpack.commandNames(src), description: describeMod(src) };
        });
        const tags = Array.isArray(m.tags) ? m.tags.filter(t => typeof t === 'string' && /^[\w -]{1,30}$/.test(t)).slice(0, 12) : [];
        const e = { id: m.id, name: m.name.slice(0, 80), version: m.version, author: String(m.author || '').slice(0, 80), description: String(m.description || '').slice(0, 300), tags, mods,
          depends: Array.isArray(m.depends) ? m.depends.filter(x => ID_RE.test(x)) : [], builds: Array.isArray(m.builds) ? m.builds.map(String).filter(b => b === '32' || b === '64') : [],
          file: n, size: buf.length, sha256: sha256(buf), source: file };
        const prev = byId.get(e.id);
        if (!prev || modpack.cmpVer(e.version, prev.version) > 0) byId.set(e.id, e); // newest version of a package wins
      } catch (er) { problems.push({ file: n, error: er.message }); }
    }
  }
  // metadata-only entries from the hand-written index (they have no file here)
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, 'packages', 'index.json'), 'utf8'));
    for (const x of Array.isArray(j.packages) ? j.packages : []) {
      const p = byId.get(x && x.id);
      if (p) { p.homepage = httpsUrl(x.homepage); if (!p.builds.length && Array.isArray(x.builds)) p.builds = x.builds.map(String).filter(b => b === '32' || b === '64'); if (x.tags && !p.tags.length) p.tags = x.tags.filter(t => typeof t === 'string' && /^[\w -]{1,30}$/.test(t)).slice(0, 12); }
    }
  } catch { /* no index.json yet */ }
  const packages = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const p of packages) { p.homepage = p.homepage || ''; }
  return { packages, problems };
}

function collectDocs(root) {
  const dir = path.join(root, 'docs'), out = [];
  let names = []; try { names = fs.readdirSync(dir).sort(); } catch { return out; }
  for (const n of names) {
    if (!/^[a-z0-9-]+\.md$/.test(n)) continue;
    const text = fs.readFileSync(path.join(dir, n), 'utf8');
    const t = /^#\s+(.+)$/m.exec(text), name = n.replace(/\.md$/, '');
    const html = fs.existsSync(path.join(dir, 'site', name + '.html'));
    out.push({ name, title: t ? t[1].replace(/[`*_]/g, '').slice(0, 100) : name, href: html ? '../site/' + name + '.html' : '../' + n });
  }
  return out;
}

const CSS = `:root{--bg:#0c0d12;--panel:#14161e;--line:#282c3a;--text:#e8e6df;--dim:#8d91a3;--gold:#e8b455;--blue:#62b0ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 "Segoe UI",system-ui,sans-serif}
a{color:var(--gold)}header,main,footer{max-width:1040px;margin:0 auto;padding:18px 20px}
header h1{font:700 28px Georgia,serif;color:var(--gold);margin:0 0 4px}header p,footer{color:var(--dim)}
input[type=search]{width:100%;max-width:420px;background:#0e1016;border:1px solid var(--line);border-radius:7px;padding:8px 10px;color:var(--text);font:inherit}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin:16px 0}
.card{border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:14px 16px}
.card h2{font:700 18px Georgia,serif;margin:0 0 4px}.card h2 a{text-decoration:none}.card small,.dim{color:var(--dim)}
.tag{display:inline-block;border:1px solid var(--line);border-radius:99px;padding:0 9px;font-size:12px;color:var(--dim);margin:2px 4px 2px 0}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
code{background:#0e1016;border:1px solid var(--line);border-radius:5px;padding:0 5px;font-size:13px}
.hash{font:12px Consolas,monospace;overflow-wrap:anywhere}[hidden]{display:none!important}
@media(max-width:600px){header,main,footer{padding:12px}}`;
const JS = `(function(){var q=document.getElementById('q');if(!q)return;var cards=document.querySelectorAll('.card');var n=document.getElementById('none');
q.addEventListener('input',function(){var t=q.value.toLowerCase(),shown=0;cards.forEach(function(c){var ok=!t||(c.getAttribute('data-text')||'').indexOf(t)>=0;c.hidden=!ok;if(ok)shown++;});if(n)n.hidden=shown>0;});})();`;

function page(title, body, rel, desc) {
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'">
<title>${esc(title)}</title><meta name="description" content="${esc(desc || title)}"><link rel="stylesheet" href="${rel}site.css"></head>
<body>${body}<script src="${rel}site.js"></script></body></html>\n`;
}

function build(opts = {}) {
  const root = opts.root || ROOT, out = path.resolve(opts.out || path.join(root, 'docs', 'site-index'));
  const o = { ...DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([k, v]) => k in DEFAULTS && v !== undefined)) };
  if (o.baseUrl && !httpsUrl(o.baseUrl)) throw new Error('The base address must start with https:// (or be empty).');
  const base = o.baseUrl ? o.baseUrl.replace(/\/*$/, '/') : '';
  const version = (() => { try { return fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim(); } catch { return ''; } })();
  const date = opts.date || process.env.SOURCE_DATE_EPOCH && new Date(+process.env.SOURCE_DATE_EPOCH * 1000).toISOString() || new Date().toISOString();
  const { packages, problems } = collect(root, opts.extra || []);
  const docs = o.includeDocs ? collectDocs(root) : [];
  const written = [];
  const put = (rel, data) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); written.push(rel.replace(/\\/g, '/')); };

  // remove what the previous run wrote (only files listed there, only inside out)
  const prev = (() => { try { return JSON.parse(fs.readFileSync(path.join(out, '.generated.json'), 'utf8')).files || []; } catch { return []; } })();
  for (const rel of prev) { const f = path.resolve(out, rel); if (f.startsWith(out + path.sep) && !/\.\./.test(rel)) { try { fs.unlinkSync(f); } catch { /* already gone */ } try { fs.rmdirSync(path.dirname(f)); } catch { /* not empty: someone else's files are there */ } } }
  fs.mkdirSync(out, { recursive: true });

  const fileUrl = p => (o.includeFiles ? (base ? base : '') + 'files/' + encodeURIComponent(p.file) : '');
  const entries = packages.map(p => ({ id: p.id, name: p.name, version: p.version, author: p.author, description: p.description, tags: p.tags, mods: p.mods.map(m => m.name), builds: p.builds,
    file: p.file, size: p.size, sha256: p.sha256, ...(o.includeFiles && base ? { url: fileUrl(p) } : {}), ...(p.homepage ? { homepage: p.homepage } : {}) }));
  put('packages.json', JSON.stringify({ schema: 1, name: o.title, generated: date, packages: entries }, null, 1) + '\n');
  put('mods.json', JSON.stringify({ schema: 1, generated: date, mods: packages.flatMap(p => p.mods.map(m => ({ name: m.name, package: p.id, version: p.version, hooks: m.hooks, commands: m.commands, description: m.description }))) }, null, 1) + '\n');
  if (o.includeFiles) for (const p of packages) put('files/' + p.file, fs.readFileSync(p.source));

  const cards = packages.map(p => `<article class="card" data-text="${esc([p.name, p.id, p.author, p.description, ...p.tags, ...p.mods.map(m => m.name)].join(' ').toLowerCase())}">
<h2><a href="packages/${esc(p.id)}.html">${esc(p.name)}</a> <small>${esc(p.version)}</small></h2>
<div class="dim">${p.author ? 'by ' + esc(p.author) + ' · ' : ''}${p.mods.length} mod${p.mods.length === 1 ? '' : 's'}${p.builds.length ? ' · ' + p.builds.map(b => esc(b) + '-bit').join(' / ') : ''}</div>
<p>${esc(p.description)}</p><div>${p.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div></article>`).join('\n');
  const docList = docs.length ? `<h2>Documentation</h2><ul>${docs.map(d => `<li><a href="${esc(d.href)}">${esc(d.title)}</a></li>`).join('')}</ul>` : '';
  put('index.html', page(o.title, `<header><h1>${esc(o.title)}</h1><p>${packages.length} package${packages.length === 1 ? '' : 's'}. Install a package by importing its <code>.forgemod</code> file in the mod tool (Workshop page); nothing here installs itself.</p>
<input id="q" type="search" placeholder="Search packages, mods, tags…" aria-label="Search"></header>
<main><div class="grid">${cards}</div><p id="none" class="dim" hidden>No package matches that search.</p>${docList}
<p class="dim"><a href="packages.json">packages.json</a> (index for the Workshop page) · <a href="mods.json">mods.json</a></p></main>
<footer>Generated ${esc(date.slice(0, 10))}${version ? ' by Defender\'s Forge ' + esc(version) : ''}. Always check the sha256 of a downloaded file against the one on its page.</footer>`, '', 'Package index for Defender\'s Forge mods'));

  for (const p of packages) {
    const rows = p.mods.map(m => `<tr><td><code>${esc(m.name)}</code></td><td>${esc(m.description)}</td><td>${m.commands.length ? m.commands.map(c => `<code>${esc(c)}</code>`).join(' ') : '<span class="dim">none</span>'}</td><td>${m.hooks.length}</td></tr>`).join('');
    put('packages/' + p.id + '.html', page(p.name + ' ' + p.version, `<header><p><a href="../index.html">← all packages</a></p><h1>${esc(p.name)} <small class="dim">${esc(p.version)}</small></h1>
<p>${esc(p.description)}</p></header><main>
<table><tr><th>Id</th><td><code>${esc(p.id)}</code></td></tr><tr><th>Author</th><td>${esc(p.author) || '<span class="dim">not given</span>'}</td></tr>
<tr><th>Game builds</th><td>${p.builds.length ? p.builds.map(b => esc(b) + '-bit').join(', ') : 'both (not restricted)'}</td></tr>
<tr><th>Needs</th><td>${p.depends.length ? p.depends.map(d => `<code>${esc(d)}</code>`).join(' ') : '<span class="dim">nothing</span>'}</td></tr>
<tr><th>Size</th><td>${(p.size / 1024).toFixed(1)} KB</td></tr><tr><th>sha256</th><td class="hash">${esc(p.sha256)}</td></tr>
${p.homepage ? `<tr><th>Homepage</th><td><a href="${esc(p.homepage)}">${esc(p.homepage)}</a></td></tr>` : ''}
${o.includeFiles ? `<tr><th>Download</th><td><a href="../files/${esc(encodeURIComponent(p.file))}">${esc(p.file)}</a></td></tr>` : ''}</table>
<h2>Mods inside</h2><table><tr><th>Mod</th><th>What it says it does</th><th>Console commands</th><th>Hooks</th></tr>${rows}</table></main>
<footer>Mods are Lua scripts that run in the game. Read what a package does before installing it.</footer>`, '../', p.description));
  }
  put('site.css', CSS + '\n'); put('site.js', JS + '\n'); put('.nojekyll', '');
  put('.generated.json', JSON.stringify({ generated: date, files: written.filter(f => f !== '.generated.json') }, null, 1) + '\n');
  return { out, packages: packages.length, files: written.length, problems, generated: date, includeFiles: o.includeFiles };
}

module.exports = { build, collect, collectDocs, describeMod, esc, DEFAULTS };

if (require.main === module) {
  const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  if (a.includes('--help') || a.includes('-h')) { console.log('usage: node scripts/build-index.js [--out dir] [--title text] [--base-url https://...] [--extra dir]... [--no-files] [--no-docs] [--date iso]'); process.exit(0); }
  const extra = a.flatMap((x, i) => (x === '--extra' ? [a[i + 1]] : []));
  try {
    const r = build({ out: val('--out'), title: val('--title'), baseUrl: val('--base-url'), extra, includeFiles: !a.includes('--no-files'), includeDocs: !a.includes('--no-docs'), date: val('--date') });
    console.log(`Wrote ${r.files} files for ${r.packages} package(s) to ${r.out}`);
    for (const p of r.problems) console.log(`  skipped ${p.file}: ${p.error}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
