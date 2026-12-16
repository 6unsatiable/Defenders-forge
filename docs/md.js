'use strict';
// A small dependency-free Markdown renderer, used in Node (build-docs.js, tests) and in the browser (web/docs.html).
// Supports: headings, paragraphs, bold, italic, inline code, fenced code, links, images are NOT supported,
// bullet and numbered lists (one nesting level by indent), tables, block quotes, horizontal rules.
// Everything is HTML-escaped first; links only keep http(s), mailto, #anchors and relative paths.
(function (root) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // heading ids follow GitHub's rule (so the same #links work on github.com): lower case, punctuation dropped, spaces become dashes
  const slug = s => String(s).toLowerCase().replace(/<[^>]*>/g, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/ /g, '-').replace(/^-+|-+$/g, '') || 'section';
  const safeHref = h => {
    h = h.replace(/[\u0000-\u001f\u007f]/g, '').trim();   // browsers ignore control characters inside a scheme ("\x01javascript:")
    if (/^(https?:|mailto:|#|\/|\.\.?\/)/i.test(h) || !/^[a-z][a-z0-9+.-]*:/i.test(h)) return h;
    return '#';
  };

  // ---- tiny syntax highlighter (Lua, JSON, PowerShell, INI, batch). Output is escaped HTML with <span class="tk-x"> tokens. ----
  // Rules are tried in order at each position; they must not contain capturing groups. Unknown languages are only escaped.
  const KW = 'and|break|do|else|elseif|end|for|function|goto|if|in|local|not|or|repeat|return|then|until|while';
  const BUILTIN = 'forge|ForgeNet|ForgeMenu|ForgeKeys|ForgeMult|ForgeCache|ForgeJoin|print|pcall|error|assert|ipairs|pairs|next|select|tostring|tonumber|type|setmetatable|getmetatable|string|table|math';
  const STR = /"(?:\\.|[^"\\\n])*"/.source, STR1 = /'(?:\\.|[^'\\\n])*'/.source;
  const LANGS = {
    lua: [['c', /--\[\[[\s\S]*?\]\]|--[^\n]*/], ['s', new RegExp(STR + '|' + STR1 + '|\\[\\[[\\s\\S]*?\\]\\]')],
      ['n', /\b(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/], ['k', new RegExp('\\b(?:' + KW + ')\\b')], ['l', /\b(?:nil|true|false)\b/],
      ['b', new RegExp('\\b(?:' + BUILTIN + ')\\b')], ['f', /\b[A-Za-z_]\w*(?=\s*[("'{])/]],
    json: [['c', /\/\/[^\n]*/], ['p', new RegExp(STR + '(?=\\s*:)')], ['s', new RegExp(STR)], ['n', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/], ['l', /\b(?:true|false|null)\b/]],
    powershell: [['c', /#[^\n]*/], ['s', /"(?:`.|[^"`\n])*"|'[^'\n]*'/], ['v', /\$[\w:]+/], ['k', /\b(?:if|else|elseif|foreach|for|while|function|param|return|switch|try|catch|finally|in)\b/i],
      ['f', /\b[A-Z][a-z]+-[A-Z]\w+\b/], ['p', /(?<=\s)--?[A-Za-z][\w-]*/], ['n', /\b\d+(?:\.\d+)?\b/]],
    ini: [['c', /^[;#][^\n]*/m], ['k', /^\[[^\]\n]+\]/m], ['p', /^[A-Za-z_][\w. -]*(?==)/m], ['n', /(?<==)\s*-?\d+(?:\.\d+)?[ \t]*$/m]],
    bat: [['c', /^\s*(?:@?rem\b|::)[^\n]*/im], ['k', /\b(?:echo|set|if|else|exit|goto|call|cd|start|pause|for|setlocal|endlocal)\b/i], ['v', /%[\w~:]+%?/], ['s', /"[^"\n]*"/]],
  };
  const ALIAS = { ps1: 'powershell', pwsh: 'powershell', ps: 'powershell', shell: 'powershell', jsonc: 'json', cmd: 'bat', batch: 'bat', cfg: 'ini' };
  const compiled = {};
  function highlight(lang, code) {
    lang = ALIAS[lang] || lang;
    const rules = LANGS[lang];
    if (!rules) return esc(code);
    const re = compiled[lang] || (compiled[lang] = new RegExp(rules.map(r => '(' + r[1].source + ')').join('|'), 'gm'));
    re.lastIndex = 0;
    let out = '', last = 0, m;
    while ((m = re.exec(code))) {
      if (!m[0]) { re.lastIndex++; continue; }
      let k = 1; while (k <= rules.length && m[k] === undefined) k++;
      out += esc(code.slice(last, m.index)) + '<span class="tk-' + rules[k - 1][0] + '">' + esc(m[0]) + '</span>';
      last = m.index + m[0].length;
    }
    return out + esc(code.slice(last));
  }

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
        out.push(`<pre class="code" data-lang="${esc(m[1])}"><code>${highlight(m[1].toLowerCase(), code.join('\n'))}</code></pre>`);
      } else if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) {
        const lvl = m[1].length, id = uid(m[2].replace(/`/g, ''));
        if (lvl <= 3) toc.push({ level: lvl, id, text: m[2].replace(/`/g, '') });
        out.push(`<h${lvl} id="${id}">${inline(m[2], hook)}</h${lvl}>`); i++;
      } else if (/^-{3,}\s*$/.test(l)) { out.push('<hr>'); i++; }
      else if (/^>\s?/.test(l)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
        const cm = /^\*\*(Tip|Note|Warning|Important)[:.]?\*\*:?\s*/i.exec(q[0] || '');
        if (cm) {   // "> **Tip.** text" becomes a callout box
          const kind = cm[1].toLowerCase() === 'important' ? 'warning' : cm[1].toLowerCase();
          q[0] = q[0].slice(cm[0].length);
          out.push('<div class="callout ' + kind + '" role="note"><div class="callout-title">' + cm[1][0].toUpperCase() + cm[1].slice(1).toLowerCase() + '</div>' + render(q.join('\n'), options).html + '</div>');
        } else out.push('<blockquote>' + render(q.join('\n'), options).html + '</blockquote>');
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
  function title(md, fallback) { const m = /^#\s+(.+)$/m.exec(md); return m ? m[1].replace(/[`*]/g, '').trim() : fallback; }

  const api = { render, plain, title, esc, slug, highlight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DocsMd = api;
})(typeof self !== 'undefined' ? self : this);
