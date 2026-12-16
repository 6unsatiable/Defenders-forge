'use strict';
// Builds the files for a GitHub release into one folder (no npm dependencies, no git commands):
//   defenders-forge-<v>-source.zip           the repository sources (no build output, no personal data)
//   defenders-forge-<v>-windows-x64.zip      single-file Windows program + docs + loader + packages   (needs dist/defenders-forge-win-x64.exe)
//   defenders-forge-<v>-linux-x64.zip        single-file Linux program (execute bit kept)             (needs dist/defenders-forge-linux-x64)
//   forge-starter-<n>.forgemod               the starter mod package on its own
//   SHA256SUMS                               "<hash>  <file>" lines, checkable with sha256sum -c
//   RELEASE-NOTES.md                         RELEASE-NOTES-<v>.md with the download table appended
//
//   node scripts/make-release.js [--out DIR] [--version X] [--verify] [--require-exe] [--quiet]
//     --out DIR        output folder (default dist/release/<version>); it is created, and old release files in it are replaced
//     --verify         read every zip back: entry names, CRC-32, sizes, forbidden files (exit 1 on a problem)
//     --require-exe    fail instead of skipping when a program in dist/ is missing
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const flag = n => args.includes('--' + n);
const log = (...a) => { if (!flag('quiet')) console.log(...a); };
const die = m => { console.error('make-release: ' + m); process.exit(1); };

const VERSION = opt('version', fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim());
if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(VERSION)) die('bad version: ' + VERSION);
const OUT = path.resolve(opt('out', path.join(ROOT, 'dist', 'release', VERSION)));
const EPOCH = process.env.SOURCE_DATE_EPOCH ? new Date(+process.env.SOURCE_DATE_EPOCH * 1000) : null;

// ---------- file selection ----------
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'data', 'forge-data']);
const SKIP_REL = [/^docs\/site(\/|$)/, /^build-exe\/work(\/|$)/, /^loader\/build\/(?!baseline(\/|$)).+/];
const SKIP_FILE = /\.(bak|tmp|orig)$|^(Thumbs\.db|\.DS_Store)$/i;
// our own generated logo texture package (no game data) is the one allowed .upk
const ALLOWED_GENERATED = /(^|\/)assets\/logo\/FG_ForgeLogo\.upk$/;
const FORBIDDEN = [/\.(upk|udk|u|xxx|pem|key|pfx)$/i, /(^|\/)\.env/i, /(^|\/)UDKGame(\/|$)/i, /(^|\/)(Engine|Binaries)\//, /[A-Za-z]:\\Users/];

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (SKIP_REL.some(x => x.test(r + '/'))) continue;
      out.push(...walk(path.join(dir, e.name), r));
    } else if (e.isFile()) {
      if (SKIP_FILE.test(e.name) || SKIP_REL.some(x => x.test(r))) continue;
      out.push({ rel: r, abs: path.join(dir, e.name) });
    }
  }
  return out;
}
const sourceFiles = () => walk(ROOT).filter(f => !/^dist\//.test(f.rel));

// ---------- zip writer ----------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
// entries: [{ name, abs | data, mode }]  -> writes the zip file; returns { count, size }
function writeZip(file, entries) {
  const fd = fs.openSync(file, 'w'); let pos = 0; const central = [];
  const put = b => { fs.writeSync(fd, b); pos += b.length; };
  try {
    for (const e of entries) {
      const data = e.data || fs.readFileSync(e.abs);
      const name = Buffer.from(e.name, 'utf8');
      if (name.length > 65535 || data.length > 0xFFFFFFFE) throw new Error('entry too large for plain zip: ' + e.name);
      const mt = EPOCH || (e.abs ? fs.statSync(e.abs).mtime : new Date());
      const { time, date } = dosTime(mt);
      const crc = crc32(data);
      let method = 0, body = data;
      if (data.length > 64) { const z = zlib.deflateRawSync(data, { level: data.length > 40e6 ? 6 : 9 }); if (z.length < data.length * 0.97) { method = 8; body = z; } }
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
      lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
      const offset = pos; put(lh); put(name); put(body);
      central.push({ name, method, time, date, crc, csize: body.length, size: data.length, offset, mode: e.mode || 0o644 });
    }
    const cdStart = pos;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(0x031E, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(c.method, 10);
      h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14); h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.size, 24);
      h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE(((0o100000 | c.mode) << 16) >>> 0, 38); h.writeUInt32LE(c.offset, 42);
      put(h); put(c.name);
    }
    const cdSize = pos - cdStart;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(cdStart, 16);
    put(end);
  } finally { fs.closeSync(fd); }
  return { count: entries.length, size: fs.statSync(file).size };
}

// ---------- zip reader (for --verify) ----------
function readZip(file) {
  const buf = fs.readFileSync(file);
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('no end-of-central-directory record');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry ' + i);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), attr = buf.readUInt32LE(p + 38) >>> 16, off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error('bad local header for ' + name);
    const ds = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(ds, ds + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    out.push({ name, size, crc, mode: attr & 0o777, data, ok: data.length === size && crc32(data) === crc });
    p += 46 + nl + xl + cl;
  }
  return out;
}
function verifyZip(file, { source = false, prefix } = {}) {
  const bad = []; const ents = readZip(file); const seen = new Set();
  if (!ents.length) bad.push('empty zip');
  for (const e of ents) {
    if (!e.ok) bad.push('CRC or size mismatch: ' + e.name);
    if (seen.has(e.name)) bad.push('duplicate entry: ' + e.name); seen.add(e.name);
    if (/(^|\/)\.\.(\/|$)|^\/|^[A-Za-z]:|\\/.test(e.name)) bad.push('unsafe path: ' + e.name);
    if (prefix && !e.name.startsWith(prefix + '/')) bad.push('outside prefix: ' + e.name);
    if (source) for (const f of FORBIDDEN) if (f.test(e.name) && !ALLOWED_GENERATED.test(e.name)) bad.push('forbidden file in source zip: ' + e.name);
    if (/\.(md|js|json|txt|lua|yml|svg|html|css|bat)$/i.test(e.name) && /[A-Za-z]:\\Users\\(?!<)/.test(e.data.toString('latin1').slice(0, 2e6)) && !/(^|\/)(research|tests|PROJECT_STATUS|CHANGELOG|docs)\b/.test(e.name) && source) bad.push('personal path inside: ' + e.name);
  }
  return { ents, bad };
}

// ---------- build ----------
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mb = n => (n / 1048576).toFixed(1) + ' MB';
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (/^(defenders-forge-.*\.zip|forge-starter-.*\.forgemod|SHA256SUMS|RELEASE-NOTES\.md)$/.test(f)) fs.rmSync(path.join(OUT, f));
const made = []; const skipped = [];
const add = (file, info) => { made.push({ file: path.basename(file), size: fs.statSync(file).size, ...info }); };

// 1. source
{
  const pre = `defenders-forge-${VERSION}`; const f = path.join(OUT, pre + '-source.zip');
  const files = sourceFiles();
  const r = writeZip(f, files.map(x => ({ name: pre + '/' + x.rel, abs: x.abs, mode: /\.(sh)$/.test(x.rel) ? 0o755 : 0o644 })));
  add(f, { what: 'Source code (everything in the repository, no build output)', count: r.count, prefix: pre, source: true });
}
// 2. programs
const docsFor = ['README.txt', 'INSTALL.md', 'LICENSE', 'CHANGELOG.md', 'VERSION'];
const extras = () => {
  const list = docsFor.filter(x => fs.existsSync(path.join(ROOT, x))).map(x => ({ rel: x, abs: path.join(ROOT, x) }));
  for (const d of ['loader/prebuilt', 'packages']) { const dir = path.join(ROOT, d); if (fs.existsSync(dir)) list.push(...walk(dir, d)); }
  return list;
};
for (const t of [
  { id: 'windows-x64', exe: 'defenders-forge-win-x64.exe', as: 'defenders-forge.exe', mode: 0o755, what: 'Windows program (no Node.js needed) with guides, loader DLLs and the starter package' },
  { id: 'linux-x64', exe: 'defenders-forge-linux-x64', as: 'defenders-forge', mode: 0o755, what: 'Linux program (built, never run on a real Linux machine) with guides and packages' },
]) {
  const exe = path.join(ROOT, 'dist', t.exe);
  if (!fs.existsSync(exe)) { if (flag('require-exe')) die('missing ' + exe + ' (run "Build Executables.bat")'); skipped.push(t.exe); log('skip   ' + t.id + ': dist/' + t.exe + ' not built'); continue; }
  const pre = `defenders-forge-${VERSION}-${t.id}`; const f = path.join(OUT, pre + '.zip');
  const entries = [{ name: pre + '/' + t.as, abs: exe, mode: t.mode }, ...extras().map(x => ({ name: pre + '/' + x.rel, abs: x.abs }))];
  const r = writeZip(f, entries);
  add(f, { what: t.what, count: r.count, prefix: pre });
}
// 3. starter package on its own
{
  const dir = path.join(ROOT, 'packages');
  const pk = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^forge-starter-.*\.forgemod$/.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() : null;
  if (pk) { const f = path.join(OUT, pk); fs.copyFileSync(path.join(dir, pk), f); add(f, { what: 'Starter mod package (all bundled mods) as one file for the Workshop page' }); }
  else skipped.push('forge-starter-*.forgemod');
}
// 4. checksums
const sums = made.map(m => ({ ...m, sha: sha(path.join(OUT, m.file)) }));
fs.writeFileSync(path.join(OUT, 'SHA256SUMS'), sums.map(m => `${m.sha}  ${m.file}`).join('\n') + '\n');
// 5. release notes
{
  const nf = path.join(ROOT, `RELEASE-NOTES-${VERSION}.md`);
  let notes;
  if (fs.existsSync(nf)) notes = fs.readFileSync(nf, 'utf8');
  else {
    const cl = fs.existsSync(path.join(ROOT, 'CHANGELOG.md')) ? fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8') : '';
    const m = cl.match(new RegExp('^## ' + VERSION.replace(/\./g, '\\.') + '[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))', 'm'));
    notes = `# Defender's Forge ${VERSION}\n\n` + (m ? m[1].trim() : 'See CHANGELOG.md.') + '\n';
  }
  const table = ['| File | What it is | Size | SHA-256 |', '|---|---|---|---|', ...sums.map(m => `| \`${m.file}\` | ${m.what} | ${mb(m.size)} | \`${m.sha.slice(0, 16)}...\` |`)].join('\n');
  const dl = `## Downloads\n\n${table}\n\nFull hashes are in \`SHA256SUMS\`. Check a download:\n\n- Windows (PowerShell): \`Get-FileHash .\\<file> -Algorithm SHA256\`\n- Linux / macOS: \`sha256sum -c SHA256SUMS --ignore-missing\`\n`;
  notes = /<!--\s*downloads\s*-->/.test(notes) ? notes.replace(/<!--\s*downloads\s*-->/, dl) : notes.replace(/\s*$/, '\n\n') + dl;
  fs.writeFileSync(path.join(OUT, 'RELEASE-NOTES.md'), notes);
}
// 6. verify
let problems = 0;
if (flag('verify')) {
  for (const m of sums) {
    if (!m.file.endsWith('.zip')) continue;
    const { ents, bad } = verifyZip(path.join(OUT, m.file), { source: !!m.source, prefix: m.prefix });
    if (m.source) {
      const names = ents.map(e => e.name);
      for (const need of ['README.md', 'LICENSE', 'VERSION', 'server/server.js']) if (!names.includes(m.prefix + '/' + need)) bad.push('source zip lacks ' + need);
      if (names.some(n => /\/dist\/|\/data\/|node_modules\//.test(n))) bad.push('build output inside source zip');
    }
    if (m.file.includes('linux') && !ents.some(e => e.name.endsWith('/defenders-forge') && (e.mode & 0o111))) bad.push('linux program lost its execute bit');
    for (const b of bad) { problems++; console.error('VERIFY FAIL ' + m.file + ': ' + b); }
    log((bad.length ? 'FAIL   ' : 'verified ') + m.file + ' (' + ents.length + ' entries)');
  }
  const lines = fs.readFileSync(path.join(OUT, 'SHA256SUMS'), 'utf8').trim().split('\n');
  for (const l of lines) { const [h, f] = l.split(/  /); if (sha(path.join(OUT, f)) !== h) { problems++; console.error('VERIFY FAIL checksum: ' + f); } }
  if (!/Downloads/.test(fs.readFileSync(path.join(OUT, 'RELEASE-NOTES.md'), 'utf8'))) { problems++; console.error('VERIFY FAIL release notes lack the download table'); }
}
log(`\nRelease ${VERSION} -> ${OUT}`);
for (const m of sums) log(`  ${m.file.padEnd(48)} ${mb(m.size).padStart(9)}  ${m.sha.slice(0, 12)}`);
log('  SHA256SUMS, RELEASE-NOTES.md');
if (skipped.length) log('Skipped (not built): ' + skipped.join(', '));
process.exit(problems ? 1 : 0);
