'use strict';
// Generates the original SVG artwork used by README.md. Run: node assets/gen.js
// All art is hand-written here (shield, crystal, anvil, towers, line icons). No game art is used or traced.
const fs = require('fs'), path = require('path');
const OUT = __dirname, ICONS = path.join(OUT, 'icons');
fs.mkdirSync(ICONS, { recursive: true });
const P = { bg: '#0c0d12', panel: '#14161e', panel2: '#1b1e29', line: '#282c3a', text: '#e8e6df', dim: '#8d91a3', gold: '#e8b455', gold2: '#c8862f', blue: '#62b0ff', green: '#6fd58a', red: '#ff6f6f' };
const w = (f, s) => fs.writeFileSync(path.join(OUT, f), s);
const SERIF = "Georgia,'Times New Roman',serif", SANS = "'Segoe UI',Helvetica,Arial,sans-serif";

const defs = `<defs>
<linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d58a"/><stop offset=".55" stop-color="#e8b455"/><stop offset="1" stop-color="#b87722"/></linearGradient>
<linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4054"/><stop offset="1" stop-color="#1b1e29"/></linearGradient>
<linearGradient id="gem" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b6dcff"/><stop offset=".5" stop-color="#62b0ff"/><stop offset="1" stop-color="#2a6bb8"/></linearGradient>
<radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#62b0ff" stop-opacity=".55"/><stop offset="1" stop-color="#62b0ff" stop-opacity="0"/></radialGradient>
</defs>`;

// Emblem: shield, anvil, crystal. Drawn in a 200x220 box centred on 0,0 origin at (100,110).
function emblem() {
  return `<g>
<circle cx="100" cy="78" r="70" fill="url(#glow)"/>
<path d="M100 8 L184 34 V108 C184 160 146 196 100 214 C54 196 16 160 16 108 V34 Z" fill="url(#gold)"/>
<path d="M100 20 L172 42 V108 C172 152 140 184 100 200 C60 184 28 152 28 108 V42 Z" fill="#12141c"/>
<path d="M100 20 L172 42 V108 C172 152 140 184 100 200 C60 184 28 152 28 108 V42 Z" fill="none" stroke="#c8862f" stroke-width="1.5" opacity=".7"/>
<path d="M100 30 l9 22 -9 28 -9 -28z" fill="url(#gem)" stroke="#d6ecff" stroke-width="1.2" stroke-linejoin="round"/>
<path d="M100 30 l9 22 -9 28z" fill="#fff" opacity=".18"/>
<path d="M58 118 h84 c0 10 -8 16 -20 18 l-6 6 v10 h18 v10 h-72 v-10 h18 v-10 l-6 -6 c-12 -2 -20 -8 -20 -18 z" fill="url(#steel)" stroke="url(#gold)" stroke-width="3" stroke-linejoin="round"/>
<path d="M58 118 h-18 c0 12 8 20 22 22 M142 118 h4" fill="none" stroke="url(#gold)" stroke-width="3" stroke-linecap="round"/>
<path d="M62 100 l30 -14 M138 100 l-30 -14" stroke="#e8b455" stroke-width="3" stroke-linecap="round" opacity=".0"/>
<g fill="#f6d58a"><circle cx="70" cy="96" r="2.2"/><circle cx="132" cy="92" r="1.8"/><circle cx="82" cy="84" r="1.4"/><circle cx="122" cy="102" r="2"/></g>
</g>`;
}
w('logo.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 220" width="200" height="220" role="img" aria-label="Defender's Forge emblem: a shield holding a blue crystal above a golden-edged anvil">${defs}${emblem()}</svg>\n`);

function towers(x, base, color, scale = 1) {
  const t = (cx, h, wd) => `<path d="M${cx - wd / 2} ${base} V${base - h} h-6 v-14 h8 v8 h6 v-8 h8 v8 h6 v-8 h8 v14 h-6 V${base} z" transform="translate(${wd / 2 - 20},0)"/>`;
  return `<g fill="${color}" transform="translate(${x},0) scale(${scale}) ">${t(60, 90, 40)}${t(150, 130, 50)}${t(250, 70, 36)}${t(340, 110, 44)}${t(440, 60, 34)}</g>`;
}
function banner(theme) {
  const L = theme === 'light';
  const bg0 = L ? '#f7f0de' : '#171925', bg1 = L ? '#e9dcc0' : '#0c0d12', ttl = L ? '#7a4a0c' : 'url(#gold)', sub = L ? '#4a4535' : '#b9b6ab', tw = L ? '#d9c9a3' : '#1b1e29', tw2 = L ? '#cdb98b' : '#14161e', rune = L ? '#b87722' : '#c8862f';
  const sparks = [[560, 60], [700, 40], [820, 90], [940, 50], [1060, 80], [1150, 40], [620, 120], [1000, 130], [880, 30], [1210, 110]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${1 + (i % 3) * .6}" fill="${L ? '#c8862f' : '#f6d58a'}" opacity="${.35 + (i % 4) * .15}"/>`).join('');
  const runes = 'M0 0 l6 8 -6 8 -6 -8z';
  let rb = ''; for (let x = 20; x < 1280; x += 40) rb += `<path d="${runes}" transform="translate(${x},12)"/><path d="${runes}" transform="translate(${x},308)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 320" width="1280" height="320" role="img" aria-label="Defender's Forge banner: golden shield emblem with a crystal and anvil, castle towers in the background">${defs}
<rect width="1280" height="320" fill="url(#bg)"/>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg0}"/><stop offset="1" stop-color="${bg1}"/></linearGradient>
<rect width="1280" height="320" fill="url(#bg)"/>
<ellipse cx="190" cy="150" rx="260" ry="200" fill="url(#glow)" opacity="${L ? .35 : .5}"/>
${towers(700, 320, tw2, 1.0)}${towers(560, 320, tw, 1.25)}
${sparks}
<g fill="${rune}" opacity=".55">${rb}</g>
<rect x="6" y="6" width="1268" height="308" rx="10" fill="none" stroke="${rune}" stroke-width="2" opacity=".8"/>
<rect x="14" y="14" width="1252" height="292" rx="6" fill="none" stroke="${rune}" stroke-width=".8" opacity=".5"/>
<g transform="translate(70,50) scale(1.07)">${emblem()}</g>
<text x="330" y="142" font-family="${SERIF}" font-size="68" font-weight="700" letter-spacing="3" fill="${ttl}">DEFENDER'S FORGE</text>
<text x="334" y="186" font-family="${SERIF}" font-size="25" font-style="italic" fill="${sub}">Edit it. Script it. Forge it. The mod tool for Dungeon Defenders.</text>
<g font-family="${SANS}" font-size="15" font-weight="600">
<rect x="334" y="214" width="150" height="30" rx="15" fill="none" stroke="${rune}"/><text x="409" y="234" text-anchor="middle" fill="${L ? '#7a4a0c' : '#e8b455'}">Editor tool</text>
<rect x="498" y="214" width="150" height="30" rx="15" fill="none" stroke="${rune}"/><text x="573" y="234" text-anchor="middle" fill="${L ? '#7a4a0c' : '#e8b455'}">Lua loader</text>
<rect x="662" y="214" width="150" height="30" rx="15" fill="none" stroke="${rune}"/><text x="737" y="234" text-anchor="middle" fill="${L ? '#7a4a0c' : '#e8b455'}">22 in-game mods</text>
</g>
<text x="334" y="276" font-family="${SANS}" font-size="13" fill="${L ? '#6b6550' : '#8d91a3'}">Unofficial fan project. Not affiliated with or endorsed by Trendy Entertainment.</text>
</svg>\n`;
}
w('banner-dark.svg', banner('dark')); w('banner-light.svg', banner('light'));

// Social preview (1280x640)
w('social-preview.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 640" width="1280" height="640" role="img" aria-label="Defender's Forge social preview">${defs}
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a1c28"/><stop offset="1" stop-color="#0c0d12"/></linearGradient>
<rect width="1280" height="640" fill="url(#bg)"/>
<ellipse cx="640" cy="250" rx="520" ry="300" fill="url(#glow)" opacity=".35"/>
${towers(40, 640, '#14161e', 2.1)}${towers(300, 640, '#1b1e29', 2.5).replace('<g ', '<g opacity=".7" ')}
<rect x="14" y="14" width="1252" height="612" rx="14" fill="none" stroke="#c8862f" stroke-width="3" opacity=".8"/>
<rect x="28" y="28" width="1224" height="584" rx="8" fill="none" stroke="#c8862f" stroke-width="1" opacity=".5"/>
<g transform="translate(540,60) scale(1)">${emblem()}</g>
<text x="640" y="400" text-anchor="middle" font-family="${SERIF}" font-size="92" font-weight="700" letter-spacing="4" fill="url(#gold)">DEFENDER'S FORGE</text>
<text x="640" y="462" text-anchor="middle" font-family="${SERIF}" font-size="34" font-style="italic" fill="#b9b6ab">A mod tool, Lua loader and 22 mods for Dungeon Defenders</text>
<text x="640" y="560" text-anchor="middle" font-family="${SANS}" font-size="22" fill="#8d91a3">Unofficial fan project  |  MIT  |  github.com/6unsatiable/Defenders-forge</text>
</svg>\n`);

// Divider
w('divider.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 24" width="800" height="24" role="img" aria-label="decorative divider">${defs}
<path d="M0 12 H350 M450 12 H800" stroke="#c8862f" stroke-width="1.5" opacity=".7"/><path d="M400 2 l12 10 -12 10 -12 -10z" fill="url(#gem)" stroke="#e8b455" stroke-width="1.5"/><circle cx="366" cy="12" r="3" fill="#e8b455"/><circle cx="434" cy="12" r="3" fill="#e8b455"/></svg>\n`);

// Icons: 24x24 line glyphs on a dark tile
const G = {
  editor: 'M14 4l6-1-1 6-9 9-3-3z M5 16l3 3 M4 20l2-2', save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
  mods: 'M4 8h5V5a2 2 0 014 0v3h5v5h-3a2 2 0 000 4h3v3H4z', missions: 'M6 21V4 M6 5h11l-2 4 2 4H6',
  workshop: 'M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8', builds: 'M14 5l5 5-3 3-5-5z M12 9L4 17l3 3 8-8',
  dashboard: 'M4 17a8 8 0 1116 0 M12 17l4-6 M7 17h1 M16 17h1', devtools: 'M3 5h18v14H3z M7 10l3 2-3 2 M12 15h5',
  history: 'M12 4a8 8 0 11-7.5 5.3 M4 4v5h5 M12 8v4l3 2', docs: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1z M12 6v14',
  wave: 'M3 15c3-6 5-6 9 0s6 6 9 0 M3 20h18', balance: 'M12 4v16 M6 20h12 M5 8h14 M5 8l-3 7h6z M19 8l-3 7h6z',
  perf: 'M4 20V4 M4 20h16 M8 15l4-5 3 3 5-7', replay: 'M5 5l12 7-12 7z M19 5v14', backups: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z M9 12l2 2 4-4',
  modindex: 'M8 6h12 M8 12h12 M8 18h12 M4 6h1 M4 12h1 M4 18h1', settings: 'M12 9a3 3 0 100 6 3 3 0 000-6z M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M18.4 5.6l-2.1 2.1 M7.7 16.3l-2.1 2.1',
  meter: 'M5 20V12 M10 20V6 M15 20V10 M20 20V4', hud: 'M3 5h18v14H3z M6 15h6 M6 9h3 M15 9h3', runmods: 'M4 4h16v16H4z M8 8h1 M15 8h1 M12 12h1 M8 16h1 M15 16h1',
  loot: 'M6 4h12l3 5-9 11L3 9z M3 9h18 M9 4l-2 5 5 11 5-11-2-5', boss: 'M12 3a7 7 0 00-4 12.7V19h8v-3.3A7 7 0 0012 3z M9 11h1 M14 11h1 M10 19v2 M14 19v2',
  chaos: 'M13 3L5 14h6l-1 7 8-11h-6z', menu: 'M4 6h16 M4 12h16 M4 18h10', host: 'M12 3a2 2 0 100 .01 M5 19a2 2 0 100 .01 M19 19a2 2 0 100 .01 M12 5v7 M12 12l-6 6 M12 12l6 6',
  safe: 'M6 11h12v9H6z M8 11V8a4 4 0 018 0v3', crash: 'M9 7a3 3 0 016 0v1H9z M7 9h10v6a5 5 0 01-10 0z M3 11h4 M17 11h4 M3 18h4 M17 18h4',
  loader: 'M7 7h10v10H7z M10 3v4 M14 3v4 M10 17v4 M14 17v4 M3 10h4 M3 14h4 M17 10h4 M17 14h4', lua: 'M20 14A8 8 0 019 4a8 8 0 1011 10z',
  tower: 'M6 21V9h2V6h2v2h4V6h2v3h2v12z M10 21v-5h4v5', package: 'M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8',
  keys: 'M3 7h18v10H3z M6 10h1 M9 10h1 M12 10h1 M15 10h1 M18 10h1 M7 14h10', bridge: 'M3 16c3-8 15-8 18 0 M3 16v3 M21 16v3 M8 12v7 M16 12v7 M12 10v9',
  cli: 'M4 5h16v14H4z M8 10l3 2-3 2 M13 15h4', test: 'M9 3h6 M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3 M8 15h8'
};
const iconSvg = (n, label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" role="img" aria-label="${label || n} icon"><rect x="1" y="1" width="46" height="46" rx="10" fill="#14161e" stroke="#c8862f" stroke-width="1.5"/><rect x="4" y="4" width="40" height="40" rx="7" fill="none" stroke="#282c3a"/><g transform="translate(12,12)" fill="none" stroke="#e8b455" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${G[n]}"/></g></svg>\n`;
for (const n of Object.keys(G)) fs.writeFileSync(path.join(ICONS, n + '.svg'), iconSvg(n));

// Window mockup helper (illustrations, all invented data)
const win = (title, body, h = 560) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${h}" width="1000" height="${h}" role="img" aria-label="Illustration of the ${title} page (mock data, not a screenshot)">${defs}
<rect width="1000" height="${h}" rx="12" fill="${P.bg}" stroke="${P.line}"/>
<rect width="1000" height="48" rx="12" fill="#1a1c26"/><rect y="30" width="1000" height="18" fill="#1a1c26"/><path d="M0 48H1000" stroke="${P.line}"/>
<g transform="translate(12,6) scale(.19)">${emblem()}</g>
<text x="52" y="30" font-family="${SERIF}" font-size="18" font-weight="700" fill="${P.gold}">Defender's Forge</text>
<g font-family="${SANS}" font-size="12" fill="${P.dim}" display="${title.startsWith('in-game') ? 'none' : 'inline'}"><text x="230" y="29">Editor</text><text x="290" y="29">My items</text><text x="368" y="29">Mods</text><text x="420" y="29">Workshop</text><text x="496" y="29">Dashboard</text><text x="578" y="29">Dev tools</text><text x="654" y="29">Docs</text></g>
${body}
<text x="990" y="${h - 10}" text-anchor="end" font-family="${SANS}" font-size="10" fill="#5b6074">illustration with invented data</text></svg>\n`;
const card = (x, y, wd, h, hl) => `<rect x="${x}" y="${y}" width="${wd}" height="${h}" rx="9" fill="${P.panel}" stroke="${hl ? P.gold2 : P.line}"/>`;
const t = (x, y, s, size = 13, fill = P.text, extra = '') => `<text x="${x}" y="${y}" ${/font-family/.test(extra) ? '' : `font-family="${SANS}" `}font-size="${size}" fill="${fill}" ${extra}>${s}</text>`;
const pill = (x, y, s, c) => `<rect x="${x}" y="${y}" width="${s.length * 7 + 18}" height="20" rx="10" fill="none" stroke="${c}"/>${t(x + 9, y + 14, s, 11, c)}`;

// Dashboard
{
  let b = t(24, 86, 'Live dashboard', 22, P.gold, `font-family="${SERIF}" font-weight="700"`) + pill(250, 68, 'DEMO DATA', P.gold);
  const gauges = [['Wave', '7 / 15', P.gold, .47], ['Mana', '82%', P.blue, .82], ['Damage / s', '1,840', P.green, .64], ['Enemies', '23', P.red, .3]];
  gauges.forEach(([n, v, c, f], i) => {
    const x = 24 + i * 240; b += card(x, 110, 224, 150); const cx = x + 112, cy = 205, r = 52, a0 = Math.PI, a1 = Math.PI + Math.PI * f;
    b += `<path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="${P.line}" stroke-width="10" stroke-linecap="round"/><path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${(cx + r * Math.cos(a1)).toFixed(1)} ${(cy + r * Math.sin(a1)).toFixed(1)}" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round"/>`;
    b += t(cx, cy - 8, v, 20, P.text, 'text-anchor="middle" font-weight="700"') + t(cx, 248, n, 12, P.dim, 'text-anchor="middle"');
  });
  b += card(24, 280, 560, 240) + t(40, 306, 'Damage over time (rolling)', 13, P.gold);
  let pts = ''; for (let i = 0; i < 40; i++) pts += `${40 + i * 13.2},${480 - (Math.sin(i / 3) * 40 + 70 + (i * 37 % 23))} `;
  b += `<polyline points="${pts}" fill="none" stroke="${P.green}" stroke-width="2.5"/><path d="M40 490H560" stroke="${P.line}"/>`;
  b += card(604, 280, 372, 240) + t(620, 306, 'Controls (whitelisted)', 13, P.gold);
  ['God mode', 'Spawn wave', 'Add mana', 'Toggle chaos'].forEach((n, i) => { b += `<rect x="${620 + (i % 2) * 170}" y="${330 + Math.floor(i / 2) * 56}" width="154" height="40" rx="7" fill="${i == 0 ? 'url(#gold)' : P.panel2}" stroke="${P.line}"/>` + t(697 + (i % 2) * 170, 355 + Math.floor(i / 2) * 56, n, 13, i == 0 ? '#241703' : P.text, 'text-anchor="middle" font-weight="600"'); });
  b += t(620, 470, 'Bridge: connected (demo)', 12, P.green);
  w('mock-dashboard.svg', win('Dashboard', b));
}
// Workshop
{
  let b = t(24, 86, 'Workshop', 22, P.gold, `font-family="${SERIF}" font-weight="700"`) + pill(175, 68, 'OFFLINE INDEX', P.dim);
  const pk = [['Forge starter', '22 mods', 'installed', P.green], ['Boss pack', '3 mods', 'update 1.2', P.gold], ['Chaos pack', '2 mods', 'available', P.blue], ['HUD themes', '4 mods', 'available', P.blue], ['Map tools', '1 mod', 'installed', P.green], ['Loot lab', '5 mods', 'available', P.blue]];
  pk.forEach(([n, m, s, c], i) => {
    const x = 24 + (i % 3) * 322, y = 110 + Math.floor(i / 3) * 190; b += card(x, y, 306, 170, i == 1);
    b += `<g transform="translate(${x + 14},${y + 14})"><rect width="44" height="44" rx="9" fill="${P.panel2}" stroke="${P.gold2}"/><g transform="translate(10,10)" fill="none" stroke="${P.gold}" stroke-width="1.8" stroke-linejoin="round"><path d="${G.package}"/></g></g>`;
    b += t(x + 70, y + 34, n, 16, P.gold, `font-family="${SERIF}" font-weight="700"`) + t(x + 70, y + 54, m, 12, P.dim);
    b += `<rect x="${x + 14}" y="${y + 80}" width="278" height="6" rx="3" fill="${P.line}"/><rect x="${x + 14}" y="${y + 80}" width="${100 + i * 20}" height="6" rx="3" fill="${c}" opacity=".7"/>`;
    b += t(x + 14, y + 112, 'Compatibility check: passed', 12, P.green) + pill(x + 14, y + 130, s, c) + `<rect x="${x + 220}" y="${y + 128}" width="72" height="26" rx="7" fill="${P.panel2}" stroke="${P.line}"/>` + t(x + 256, y + 146, 'Install', 12, P.text, 'text-anchor="middle"');
  });
  w('mock-workshop.svg', win('Workshop', b));
}
// Wave editor
{
  let b = t(24, 86, 'Wave editor', 22, P.gold, `font-family="${SERIF}" font-weight="700"`) + pill(185, 68, 'MOCK WAVES', P.gold);
  b += card(24, 108, 952, 410);
  const rows = [['Wave 1', [3, 5, 2], P.green], ['Wave 2', [4, 6, 3], P.green], ['Wave 3', [5, 6, 5], P.gold], ['Wave 4', [6, 8, 6], P.gold], ['Wave 5 (boss)', [4, 4, 10], P.red], ['Wave 6', [7, 9, 7], P.gold], ['Wave 7', [8, 10, 8], P.red]];
  rows.forEach(([n, v, c], i) => {
    const y = 134 + i * 52; b += t(44, y + 20, n, 13, P.text) + `<rect x="170" y="${y + 6}" width="780" height="26" rx="6" fill="${P.panel2}" stroke="${P.line}"/>`;
    let x = 174; v.forEach((k, j) => { const wd = k * 24; b += `<rect x="${x}" y="${y + 9}" width="${wd}" height="20" rx="4" fill="${[P.blue, P.gold, c][j]}" opacity=".75"/>`; x += wd + 6; });
  });
  w('mock-wave-editor.svg', win('Wave editor', b));
}
// In-game damage meter HUD illustration (abstract)
{
  let b = `<rect x="0" y="48" width="1000" height="512" fill="#0f1320"/><path d="M0 420 Q250 360 500 410 T1000 390 V560 H0z" fill="#161a2a"/>` + towers(120, 430, '#1d2236', 1.2) + towers(520, 430, '#1d2236', 1.0);
  b += `<rect x="690" y="90" width="280" height="170" rx="9" fill="#0c0d12" opacity=".82" stroke="${P.gold2}"/>` + t(706, 116, 'Damage meter', 14, P.gold, `font-family="${SERIF}" font-weight="700"`);
  [['Player A', .95, P.gold], ['Player B', .7, P.blue], ['Tower', .45, P.green], ['Trap', .25, P.red]].forEach(([n, f, c], i) => { const y = 132 + i * 29; b += `<rect x="706" y="${y}" width="248" height="20" rx="4" fill="${P.panel2}"/><rect x="706" y="${y}" width="${248 * f}" height="20" rx="4" fill="${c}" opacity=".7"/>` + t(712, y + 14, n, 11, P.text) + t(948, y + 14, Math.round(f * 1840) + '', 11, P.text, 'text-anchor="end"'); });
  b += `<rect x="30" y="90" width="260" height="46" rx="8" fill="#0c0d12" opacity=".82" stroke="${P.line}"/>` + t(44, 110, 'Wave 7 / 15', 13, P.gold) + t(44, 127, 'Next wave in 0:24', 11, P.dim);
  b += `<rect x="340" y="500" width="320" height="16" rx="8" fill="#0c0d12" stroke="${P.line}"/><rect x="342" y="502" width="220" height="12" rx="6" fill="${P.blue}"/>` + t(500, 494, 'Mana', 11, P.dim, 'text-anchor="middle"');
  b += `<rect x="380" y="330" width="90" height="8" rx="4" fill="#0c0d12" stroke="${P.red}"/><rect x="381" y="331" width="55" height="6" rx="3" fill="${P.red}"/>` + `<circle cx="425" cy="380" r="22" fill="#2b2f45"/>` + t(425, 320, 'enemy bar', 10, P.dim, 'text-anchor="middle"');
  w('mock-ingame-hud.svg', win('in-game HUD (damage meter, enemy bars, mana)', b));
}

// Architecture diagram
{
  const box = (x, y, wd, h, title, lines, c = P.gold2) => `<rect x="${x}" y="${y}" width="${wd}" height="${h}" rx="10" fill="${P.panel}" stroke="${c}" stroke-width="1.5"/>` + t(x + wd / 2, y + 28, title, 16, P.gold, `text-anchor="middle" font-family="${SERIF}" font-weight="700"`) + lines.map((l, i) => t(x + wd / 2, y + 52 + i * 18, l, 12, P.dim, 'text-anchor="middle"')).join('');
  const arrow = (d, label, lx, ly) => `<path d="${d}" fill="none" stroke="${P.gold}" stroke-width="1.6" marker-end="url(#ah)"/>` + (label ? t(lx, ly, label, 11, P.text, 'text-anchor="middle"') : '');
  w('architecture.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 440" width="1000" height="440" role="img" aria-label="Architecture: the browser editor talks to a local Node server which reads and writes game files and saves; the game loads a dinput8 loader that runs Lua mods and answers a test bridge">${defs}
<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${P.gold}"/></marker></defs>
<rect width="1000" height="440" rx="12" fill="${P.bg}" stroke="${P.line}"/>
${t(30, 36, 'Your PC', 13, P.dim)}
${box(30, 60, 250, 120, 'Browser editor', ['web/*.html pages', 'items, saves, mods, missions,', 'workshop, dashboard, docs'])}
${box(375, 60, 250, 120, 'Local Node server', ['server/ + server/ext/', 'localhost only, backups first,', 'refuses writes while game runs'])}
${box(720, 60, 250, 120, 'Game files and saves', ['templates (.upk), ini, saves', 'ForgeMods/ folder', 'backups in data/'], P.line)}
${arrow('M280 120H372', 'HTTP', 326, 110)}${arrow('M625 120H717', 'read / write', 671, 110)}
<rect x="30" y="240" width="940" height="170" rx="12" fill="#10121a" stroke="${P.line}" stroke-dasharray="5 4"/>${t(46, 262, 'Dungeon Defenders process (your own legitimate copy)', 13, P.dim)}
${box(60, 280, 250, 110, 'dinput8.dll loader', ['32 and 64-bit, one source', 'hooks, structs, settings,', 'safe mode, crash reports'])}
${box(375, 280, 250, 110, 'Lua 5.4 sandbox', ['22 mods in ForgeMods/mods', 'no files, no programs,', '0.1 s budget per hook'])}
${box(690, 280, 250, 110, 'Test bridge (opt-in)', ['Bridge=1 in forge.ini', 'whitelisted dashboard controls', 'live numbers to the tool'], P.blue)}
${arrow('M310 335H372', 'runs', 341, 325)}${arrow('M625 335H687', 'state', 656, 325)}
${arrow('M800 280 V212 H580 V190', null)}${t(700, 206, 'live numbers (HTTP poll)', 11, P.text, 'text-anchor="middle"')}
${arrow('M440 190 V278', null)}${t(300, 232, 'writes Lua mods, hot reload', 11, P.text, 'text-anchor="start"')}
</svg>\n`);
}
console.log('assets generated');
