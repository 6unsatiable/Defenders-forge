'use strict';
// Documentation for the editor: GET /api/docs (page list), /api/docs/<page> (markdown), /api/docs/search (search index; not "index", that is the home page's slug),
// /api/docs/md.js (the markdown renderer shared with the static site), /api/docs/cookbook/<name>.lua (example mod source).
// Read-only: nothing here writes. Page and file names are matched against the real directory listing, never joined from input.
const fs = require('fs');
const path = require('path');

module.exports = (ctx) => {
  const dir = path.join(ctx.root, 'docs');
  const SLUG = /^[a-z0-9-]{1,60}$/;
  const MAXPAGE = 1024 * 1024;

  const available = () => fs.existsSync(path.join(dir, 'index.md'));
  const lib = () => { try { return require(path.join(dir, 'build-docs.js')); } catch { return null; } };
  const md = () => { try { return require(path.join(dir, 'md.js')); } catch { return null; } };

  function slugs() {
    if (!available()) return [];
    const b = lib();
    if (b) return b.pageList();
    return fs.readdirSync(dir).filter(f => /^[a-z0-9-]+\.md$/.test(f)).map(f => f.slice(0, -3)).sort();
  }
  function cookbookNames() {
    const cd = path.join(dir, 'cookbook');
    return fs.existsSync(cd) ? fs.readdirSync(cd).filter(f => /^[a-z0-9-]+\.lua$/.test(f)).sort() : [];
  }
  // the API page is rebuilt from the loader source when it is there, so it is never out of date
  function pageText(slug) {
    if (slug === 'api-reference') {
      try {
        const api = require(path.join(dir, 'apilib.js'));
        if (fs.existsSync(api.PROXY)) return api.markdown(api.load());
      } catch { /* fall back to the stored page */ }
    }
    const f = path.join(dir, slug + '.md');
    if (fs.statSync(f).size > MAXPAGE) throw new Error('page too large');
    return fs.readFileSync(f, 'utf8');
  }
  const titleOf = (slug, text) => (md() ? md().title(text, slug) : slug);
  const groupOf = slug => { const b = lib(); const g = b && b.GROUPS.find(x => x[1].includes(slug)); return g ? g[0] : 'More'; };

  return {
    get(p) {
      if (p === '/api/docs/md.js') {
        const f = path.join(dir, 'md.js');
        return fs.existsSync(f) ? { __raw: true, body: fs.readFileSync(f), type: 'text/javascript' } : { __raw: true, body: '', type: 'text/javascript' };
      }
      if (p === '/api/docs') {
        const pages = slugs().map(s => { try { return { slug: s, title: titleOf(s, pageText(s)), group: groupOf(s) }; } catch { return null; } }).filter(Boolean);
        return { available: available(), pages, cookbook: cookbookNames().map(f => f.slice(0, -4)) };
      }
      if (p === '/api/docs/search') {
        return { pages: slugs().map(s => { try { const t = pageText(s); return { slug: s, title: titleOf(s, t), text: md() ? md().plain(t) : t }; } catch { return null; } }).filter(Boolean) };
      }
      let m = /^\/api\/docs\/cookbook\/([a-z0-9-]+)\.lua$/.exec(p);
      if (m) {
        const f = cookbookNames().find(n => n === m[1] + '.lua');
        return f ? { __raw: true, body: fs.readFileSync(path.join(dir, 'cookbook', f)), type: 'text/plain; charset=utf-8' } : { error: 'No such example' };
      }
      m = /^\/api\/docs\/([^/]+)$/.exec(p);
      if (m) {
        if (!SLUG.test(m[1]) || !slugs().includes(m[1])) return { error: 'No such page' };
        const text = pageText(m[1]);
        return { slug: m[1], title: titleOf(m[1], text), markdown: text };
      }
      return undefined;
    },
  };
};
