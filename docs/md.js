'use strict';
// A small dependency-free Markdown renderer, used in Node (build-docs.js, tests) and in the browser (web/docs.html).
// Supports: headings, paragraphs, bold, italic, inline code, fenced code, links, images are NOT supported,
// bullet and numbered lists (one nesting level by indent), tables, block quotes, horizontal rules.
// Everything is HTML-escaped first; links only keep http(s), mailto, #anchors and relative paths.
(function (root) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const slug = s => String(s).toLowerCase().replace(/<[^>]*>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
  const safeHref = h => {
    h = h.replace(/[\u0000-\u001f\u007f]/g, '').trim();   // browsers ignore control characters inside a scheme ("\x01javascript:")
    if (/^(https?:|mailto:|#|\/|\.\.?\/)/i.test(h) || !/^[a-z][a-z0-9+.-]*:/i.test(h)) return h;
    return '#';
  };

  function inline(text, hook) {
    const codes = [];
    let s = text.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = esc(s);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, h) => {
      h = h.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
      const href = hook ? hook(safeHref(h)) : safeHref(h);
      const ext = /^https?:/i.test(href);
      return `<a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${t}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + esc(codes[+i]) + '</code>');
  }

  // options.linkHook(href) -> href lets the host turn "getting-started.md" into "#getting-started"
  function render(md, options) {
    const hook = options && options.linkHook;
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    const out = [], toc = [], used = {};
    let i = 0;
    const uid = t => { let b = slug(t), n = b, k = 2; while (used[n]) n = b + '-' + k++; used[n] = 1; return n; };
    const isBlockStart = l => /^(#{1,6}\s|```|>\s?|\s*([-*]|\d+\.)\s+|\s*\|.*\|\s*$|-{3,}\s*$)/.test(l);
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) { i++; continue; }
      let m;
      if ((m = /^```\s*([\w-]*)\s*$/.exec(l))) {
        const code = []; i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(`<pre class="code" data-lang="${esc(m[1])}"><code>${esc(code.join('\n'))}</code></pre>`);
      } else if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) {
        const lvl = m[1].length, id = uid(m[2].replace(/`/g, ''));
        if (lvl <= 3) toc.push({ level: lvl, id, text: m[2].replace(/`/g, '') });
        out.push(`<h${lvl} id="${id}">${inline(m[2], hook)}</h${lvl}>`); i++;
      } else if (/^-{3,}\s*$/.test(l)) { out.push('<hr>'); i++; }
      else if (/^>\s?/.test(l)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
        out.push('<blockquote>' + render(q.join('\n'), options).html + '</blockquote>');
      } else if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const cells = r => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
        const head = cells(l); i += 2;
        let html = '<div class="tablewrap"><table><thead><tr>' + head.map(c => `<th>${inline(c, hook)}</th>`).join('') + '</tr></thead><tbody>';
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) html += '<tr>' + cells(lines[i++]).map(c => `<td>${inline(c, hook)}</td>`).join('') + '</tr>';
        out.push(html + '</tbody></table></div>');
      } else if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
        const ordered = /^\s*\d+\./.test(l);
        const items = [];
        while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
          const mm = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(lines[i]); i++;
          let text = mm[2];
          while (i < lines.length && lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) text += ' ' + lines[i++].trim();
          items.push({ indent: mm[1].length, text });
        }
        let html = '', depth = [];
        const tag = ordered ? 'ol' : 'ul';
        for (const it of items) {
          while (depth.length && it.indent < depth[depth.length - 1]) { html += `</li></${tag}>`; depth.pop(); }
          if (!depth.length || it.indent > depth[depth.length - 1]) { html += `<${tag}>`; depth.push(it.indent); }
          else html += '</li>';
          html += '<li>' + inline(it.text, hook);
        }
        while (depth.length) { html += `</li></${tag}>`; depth.pop(); }
        out.push(html);
      } else {
        const p = [l]; i++;
        while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) p.push(lines[i++]);
        out.push('<p>' + inline(p.join(' '), hook) + '</p>');
      }
    }
    return { html: out.join('\n'), toc };
  }

  // plain text of a markdown source, for the search index
  function plain(md) { return String(md).replace(/```[\s\S]*?```/g, m => m.replace(/```\w*/g, ' ')).replace(/[`*#>|]/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim(); }
  function title(md, fallback) { const m = /^#\s+(.+)$/m.exec(md); return m ? m[1].replace(/`/g, '').trim() : fallback; }

  const api = { render, plain, title, esc, slug };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DocsMd = api;
})(typeof self !== 'undefined' ? self : this);
