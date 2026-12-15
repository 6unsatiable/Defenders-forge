'use strict';
// node tests/modindex-tests.js <empty work dir outside the game>
// Offline tests for scripts/build-index.js (static site) and server/ext/modindex.js (remote index and tool update check, both opt-in).
// The network is replaced by injected functions; any real https use in a test fails it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
let netUsed = 0;
require('https').get = () => { netUsed++; throw new Error('network used in a test'); };
require('http').get = () => { netUsed++; throw new Error('network used in a test'); };

const { zipWrite } = require('../server/modpack').internals;
const site = require('../scripts/build-index');
const createModIndex = require('../server/ext/modindex.js');
const I = createModIndex.internals;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const throws = (f, re, m) => { try { f(); failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };
const rejects = async (p, re, m) => { try { await p; failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };

function makePackage(dir, { id = 'test-pack', name = 'Test Pack', version = '1.0', mods = { alpha: '-- Alpha: does a thing.\nforge.command("alpha", function() end)\n' }, extra = {} } = {}) {
  const manifest = { format: 1, id, name, version, author: 'Tester', description: 'A package <b>for</b> tests', loader: 1, mods: Object.keys(mods), ...extra };
  const files = [{ name: 'mod.json', data: Buffer.from(JSON.stringify(manifest)) }, ...Object.entries(mods).map(([n, s]) => ({ name: 'mods/' + n + '.lua', data: Buffer.from(s) }))];
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}-${version}.forgemod`);
  fs.writeFileSync(file, zipWrite(files));
  return file;
}
const walk = (d, base = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name), base) : [path.relative(base, path.join(d, e.name)).replace(/\\/g, '/')]);

(async () => {
  // ---------------------------------------------------------------- static site
  {
    const root = path.join(work, 'repo'); fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'VERSION'), '9.9.9\n');
    fs.writeFileSync(path.join(root, 'docs', 'guide.md'), '# The `Guide` page\n\ntext');
    fs.writeFileSync(path.join(root, 'docs', 'NOT_LISTED.md'), '# no');
    const pkgFile = makePackage(path.join(root, 'packages'), { id: 'evil-pack', name: 'Evil <script>alert(1)</script> "pack"', version: '2.1',
      mods: { alpha: '-- Alpha <img src=x onerror=alert(1)>\nforge.command("Go", function() end)\nforge.hook("DunDefPlayer.TakeDamage", function() end)\n', beta: 'print(1)\n' } });
    makePackage(path.join(root, 'packages'), { id: 'evil-pack', name: 'Evil older', version: '1.0', mods: { alpha: 'print(0)' } });
    fs.writeFileSync(path.join(root, 'packages', 'broken.forgemod'), Buffer.from('not a zip'));
    fs.writeFileSync(path.join(root, 'packages', 'index.json'), JSON.stringify({ schema: 1, packages: [{ id: 'evil-pack', homepage: 'https://example.invalid/home', tags: ['hud', 'bad tag!!'], builds: ['64'] }, { id: 'listed-only', name: 'Listed' }] }));
    const out = path.join(root, 'docs', 'site-index');
    const r = site.build({ root, out, date: '2026-01-02T03:04:05.000Z' });
    ok(r.packages === 1 && r.problems.length === 1 && /broken/.test(r.problems[0].file), 'newest version of each package, bad file reported not fatal');
    const files = walk(out).sort();
    ok(['index.html', 'packages.json', 'mods.json', 'site.css', 'site.js', '.nojekyll', 'packages/evil-pack.html', 'files/evil-pack-2.1.forgemod', '.generated.json'].every(f => files.includes(f)), 'all expected files: ' + files.join(','));
    ok(!files.includes('files/evil-pack-1.0.forgemod'), 'older version not copied');
    const idx = JSON.parse(fs.readFileSync(path.join(out, 'packages.json'), 'utf8'));
    ok(idx.schema === 1 && idx.generated === '2026-01-02T03:04:05.000Z' && idx.packages.length === 1, 'packages.json uses the workshop schema and the given date');
    const e = idx.packages[0];
    ok(e.id === 'evil-pack' && e.version === '2.1' && e.mods.join() === 'alpha,beta' && e.sha256 === sha(fs.readFileSync(pkgFile)) && e.size === fs.statSync(pkgFile).size, 'entry has id, version, mods, size and the sha256 of the real file');
    ok(e.homepage === 'https://example.invalid/home' && e.builds.join() === '64' && e.tags.join() === 'hud', 'homepage, builds and clean tags merged from index.json');
    ok(!('url' in e), 'no absolute url without a base address');
    ok(sha(fs.readFileSync(path.join(out, 'files', 'evil-pack-2.1.forgemod'))) === e.sha256, 'copied file matches its hash');
    const mods = JSON.parse(fs.readFileSync(path.join(out, 'mods.json'), 'utf8')).mods;
    ok(mods.find(m => m.name === 'alpha').commands.join() === 'go' && mods.find(m => m.name === 'alpha').hooks.join() === 'DunDefPlayer.TakeDamage', 'commands and hooks listed');
    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8') + fs.readFileSync(path.join(out, 'packages', 'evil-pack.html'), 'utf8');
    ok(!/<script>alert|<img src=x|onerror=alert\(1\)>/.test(html), 'package text is escaped everywhere');
    ok(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/.test(html), 'escaped text still readable');
    ok(/Content-Security-Policy/.test(html) && !/<script[^>]*>[^<]/.test(html) && !/style=/.test(html), 'pages carry a CSP and use no inline script or style');
    ok(!/https?:\/\/(?!example\.invalid)/.test(html), 'no external resources or links are added by the generator');
    ok(/The `?Guide`? page|The Guide page/.test(fs.readFileSync(path.join(out, 'index.html'), 'utf8')) && !/NOT_LISTED/.test(fs.readFileSync(path.join(out, 'index.html'), 'utf8')), 'documentation list uses page titles and only lowercase-named pages');
    ok(/Generated 2026-01-02 by Defender's Forge 9.9.9/.test(fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/&#39;/g, "'")), 'footer shows date and tool version');

    // rebuild: stale files go, foreign files stay
    fs.writeFileSync(path.join(out, 'mine.txt'), 'keep me');
    fs.rmSync(path.join(root, 'packages', 'evil-pack-2.1.forgemod'));
    fs.rmSync(path.join(root, 'packages', 'evil-pack-1.0.forgemod'));
    makePackage(path.join(root, 'packages'), { id: 'other', name: 'Other', version: '0.2' });
    const r2 = site.build({ root, out, date: '2026-01-02T03:04:05.000Z', baseUrl: 'https://example.invalid/site/' });
    const files2 = walk(out);
    ok(!files2.includes('packages/evil-pack.html') && !files2.includes('files/evil-pack-2.1.forgemod') && files2.includes('packages/other.html'), 'rebuild removes files it wrote earlier that no longer apply');
    ok(files2.includes('mine.txt') && fs.readFileSync(path.join(out, 'mine.txt'), 'utf8') === 'keep me', 'rebuild never touches files it did not write');
    ok(JSON.parse(fs.readFileSync(path.join(out, 'packages.json'), 'utf8')).packages[0].url === 'https://example.invalid/site/files/other-0.2.forgemod', 'base address makes download links absolute');
    // determinism
    const a = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    site.build({ root, out, date: '2026-01-02T03:04:05.000Z', baseUrl: 'https://example.invalid/site/' });
    ok(fs.readFileSync(path.join(out, 'index.html'), 'utf8') === a, 'same input and date give identical output');
    // options
    const out2 = path.join(work, 'out2');
    site.build({ root, out: out2, includeFiles: false, includeDocs: false, title: 'My <title>' });
    ok(!walk(out2).some(f => f.startsWith('files/')) && !/Documentation/.test(fs.readFileSync(path.join(out2, 'index.html'), 'utf8')), 'files and docs can be left out');
    ok(/My &lt;title&gt;/.test(fs.readFileSync(path.join(out2, 'index.html'), 'utf8')), 'title is escaped');
    throws(() => site.build({ root, out: out2, baseUrl: 'http://insecure.invalid/' }), /https/, 'a non-https base address is refused');
    throws(() => site.build({ root, out: out2, baseUrl: 'javascript:alert(1)' }), /https/, 'a script address is refused');
    ok(r2.out === out && r2.files >= 8, 'result reports the output folder');
    // the real repository's packages build too
    const real = path.join(work, 'real-site'), here = path.resolve(__dirname, '..');
    const rr = site.build({ root: here, out: real, includeFiles: false });
    ok(rr.packages >= 1 && rr.problems.length === 0, 'the real packages/ folder builds without problems');
  }

  // ---------------------------------------------------------------- extension: settings and offline behaviour
  const root = path.join(work, 'tool'), data = path.join(root, 'data');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true }); fs.mkdirSync(path.join(root, 'packages'), { recursive: true }); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(root, 'VERSION'), '0.3.0\n');
  makePackage(path.join(root, 'packages'));
  let running = false; const fetched = [], downloaded = [];
  const responses = {}, blobs = {};
  const ctx = {
    root, data, gameRunning: () => running,
    modindexFetch: async (url, max) => { fetched.push(url); if (!(url in responses)) throw new Error('no such address'); const v = responses[url]; if (typeof v === 'function') return v(); return v; },
    modindexDownload: async (url, dest, max) => { downloaded.push(url); if (!(url in blobs)) throw new Error('no such file'); fs.writeFileSync(dest, blobs[url]); return { sha256: sha(blobs[url]), size: blobs[url].length }; },
  };
  let ext = createModIndex(ctx);
  const get = p => ext.get(p), post = (p, b) => ext.post(p, b);

  {
    ok(I.FIELDS.every(f => f.key && f.label && f.help && f.group && 'def' in f), 'every setting has key, label, help, group and default');
    const s = (await get('/api/modindex/settings')).values;
    ok(s.fetchEnabled === false && s.updateEnabled === false && s.indexUrl === '' && s.releasesUrl === '', 'online features are OFF by default and have no address');
    await rejects(post('/api/modindex/refresh-remote', {}), /switched off/, 'remote index refresh refused while off');
    await rejects(post('/api/modindex/update/check', {}), /switched off/, 'update check refused while off');
    await rejects(post('/api/modindex/update/download', { name: 'x.zip' }), /switched off/, 'download refused while off');
    ok(fetched.length === 0 && downloaded.length === 0 && netUsed === 0, 'nothing was fetched while everything was off');
    const o = await get('/api/modindex');
    ok(o.packages.length === 1 && o.packages[0].id === 'test-pack' && o.version === '0.3.0' && o.remote === null, 'overview lists local packages only');
    ok(o.packages[0].mods[0].commands.join() === 'alpha' && !('source' in o.packages[0]), 'overview does not leak local file paths');

    await rejects(post('/api/modindex/settings', { values: { indexUrl: 'http://example.invalid/i.json' } }), /https/, 'http address refused');
    await rejects(post('/api/modindex/settings', { values: { releasesUrl: 'https://has space.invalid/x' } }), /https/, 'address with a space refused');
    await rejects(post('/api/modindex/settings', { values: { releasesUrl: 'file:///etc/passwd' } }), /https/, 'file address refused');
    await rejects(post('/api/modindex/settings', { values: { keepDownloads: 0 } }), /whole number/, 'range checked');
    await rejects(post('/api/modindex/settings', { values: { fetchEnabled: 'yes' } }), /on or off/, 'bool checked');
    await rejects(post('/api/modindex/settings', { values: { siteTitle: '   ' } }), /characters/, 'empty title refused');
    await rejects(post('/api/modindex/settings', { values: { nonsense: 1 } }), /Unknown setting/, 'unknown setting refused');
    ok((await get('/api/modindex/settings')).values.indexUrl === '', 'a refused change changes nothing');
    await post('/api/modindex/settings', { values: { fetchEnabled: true, indexUrl: 'https://example.invalid/index.json', siteTitle: 'Mine' } });
    ext = createModIndex(ctx);
    const v = (await ext.get('/api/modindex/settings')).values;
    ok(v.fetchEnabled && v.indexUrl === 'https://example.invalid/index.json' && v.siteTitle === 'Mine', 'settings persist');
    await post('/api/modindex/settings', { reset: 'siteTitle' });
    ok((await get('/api/modindex/settings')).values.siteTitle === I.DEFAULTS.siteTitle && (await get('/api/modindex/settings')).values.fetchEnabled, 'reset of one setting');
  }

  // ---------------------------------------------------------------- remote index (opt-in)
  {
    responses['https://example.invalid/index.json'] = JSON.stringify({ schema: 1, packages: [
      { id: 'remote-one', name: 'Remote One', version: '2.0', url: 'https://example.invalid/r.forgemod', tags: ['hud'], sha256: 'A'.repeat(64), mods: ['m1', '../evil'] },
      { id: 'Bad Id', name: 'x' }, { id: 'no-url', url: 'http://insecure.invalid/x', homepage: 'javascript:alert(1)', description: 'd'.repeat(900) }, 'junk', null] });
    const r = await post('/api/modindex/refresh-remote', {});
    ok(fetched.length === 1 && r.count === 2 && r.skipped === 3, 'one request; valid entries kept, the rest counted as skipped');
    const o = await get('/api/modindex');
    const [one, two] = o.remote.entries;
    ok(one.sha256 === 'a'.repeat(64) && one.mods.join() === 'm1' && two.url === '' && two.homepage === '' && two.description.length === 300, 'remote entries are cleaned (hash lower-cased, unsafe names and addresses dropped, text cut)');
    ok(downloaded.length === 0, 'the index fetch never downloads package files');
    responses['https://example.invalid/index.json'] = 'not json';
    await rejects(post('/api/modindex/refresh-remote', {}), /not valid JSON/, 'invalid JSON');
    responses['https://example.invalid/index.json'] = '{"nothing":1}';
    await rejects(post('/api/modindex/refresh-remote', {}), /no "packages"/, 'no list');
    ok((await get('/api/modindex')).remote.entries.length === 2, 'a failed refresh keeps the earlier cached index');
    running = true;
    await rejects(post('/api/modindex/refresh-remote', {}), /Close Dungeon Defenders/, 'refused while the game runs');
    running = false;
    await post('/api/modindex/settings', { values: { indexUrl: '' } });
    await rejects(post('/api/modindex/refresh-remote', {}), /Enter the address/, 'no address');
  }

  // ---------------------------------------------------------------- static site through the extension
  {
    const g = await post('/api/modindex/generate', {});
    ok(g.packages === 1 && g.out === path.join(root, 'docs', 'site-index') && g.site.exists, 'generate writes docs/site-index under the tool root');
    ok(fs.existsSync(path.join(root, 'docs', 'site-index', 'index.html')) && !fs.existsSync(path.join(work, 'site-index')), 'and nowhere else');
    ok((await get('/api/modindex')).site.files >= 8, 'site status counts the files');
    running = true;
    await rejects(post('/api/modindex/generate', {}), /Close Dungeon Defenders/, 'generate refused while the game runs');
    running = false;
    await post('/api/modindex/settings', { values: { baseUrl: 'https://example.invalid/si/', includeFiles: false } });
    await post('/api/modindex/generate', {});
    ok(!fs.existsSync(path.join(root, 'docs', 'site-index', 'files')) && JSON.parse(fs.readFileSync(path.join(root, 'docs', 'site-index', 'packages.json'), 'utf8')).packages[0].file === 'test-pack-1.0.forgemod', 'site options from the settings are used (files left out)');
  }

  // ---------------------------------------------------------------- release parsing (pure)
  {
    ok(I.versionOf('v1.2.3') === '1.2.3' && I.versionOf('Release 2') === '' && I.versionOf('0.4') === '0.4' && I.versionOf('v0.4.0-beta') === '0.4.0', 'versionOf');
    const rel = { tag_name: 'v0.4.0', name: 'Four', html_url: 'https://github.com/o/r/releases/tag/v0.4.0', published_at: '2026-12-20T10:00:00Z', body: 'Notes', assets: [
      { name: 'forge.zip', size: 10, browser_download_url: 'https://github.com/o/r/releases/download/v0.4.0/forge.zip', digest: 'sha256:' + 'b'.repeat(64) },
      { name: '../evil', size: 1, browser_download_url: 'https://x.invalid/e' }, { name: 'http.zip', size: 1, browser_download_url: 'http://x.invalid/e' }, { name: 'nodigest.zip', size: 1, browser_download_url: 'https://x.invalid/n.zip', digest: 'md5:zz' }] };
    const p = I.parseRelease(rel, false);
    ok(p.version === '0.4.0' && p.assets.map(a => a.name).join() === 'forge.zip,nodigest.zip', 'unsafe or non-https assets are dropped');
    ok(p.assets[0].digest === 'b'.repeat(64) && p.assets[1].digest === '', 'only a real sha256 digest is kept');
    ok(I.parseRelease([{ tag_name: 'v9', draft: true }, { tag_name: 'v8', prerelease: true }, { tag_name: 'v7' }], false).version === '7', 'a list skips drafts and pre-releases');
    ok(I.parseRelease([{ tag_name: 'v9', draft: true }, { tag_name: 'v8', prerelease: true }, { tag_name: 'v7' }], true).version === '8', 'unless pre-releases are counted');
    throws(() => I.parseRelease({ tag_name: 'nightly' }, false), /no version number/, 'tag without a number');
    throws(() => I.parseRelease([], false), /did not return a release/, 'empty list');
    throws(() => I.parseRelease('x', false), /did not return a release/, 'not an object');
    const a = { name: 'forge.zip', digest: '' };
    ok(I.hashFromSums(`${'c'.repeat(64)}  forge.zip\n${'d'.repeat(64)} *other.zip\n`, 'forge.zip') === 'c'.repeat(64), 'sha256sum line');
    ok(I.hashFromSums(`${'d'.repeat(64)} *other.zip\n`, 'forge.zip') === '' && I.hashFromSums('c'.repeat(64) + '\n', 'forge.zip') === 'c'.repeat(64) && I.hashFromSums('garbage', 'forge.zip') === '', 'sums parsing is exact');
    ok(I.expectedSource({ assets: [], notes: '' }, a).kind === 'none', 'no published hash is recognised as none');
    ok(I.expectedSource({ assets: [], notes: `sha256 ${'e'.repeat(64)} forge.zip` }, a).hash === 'e'.repeat(64), 'hash in the notes next to the file name');
    ok(I.expectedSource({ assets: [{ name: 'forge.zip.sha256' }], notes: '' }, a).kind === 'file' && I.expectedSource({ assets: [{ name: 'SHA256SUMS.txt' }], notes: '' }, a).kind === 'file', 'checksum files recognised');
    ok(I.expectedSource({ assets: [], notes: 'x' }, { name: 'forge.zip', digest: 'f'.repeat(64) }).kind === 'digest', 'API digest wins');
  }

  // ---------------------------------------------------------------- tool update check, download, verify
  {
    const URL = 'https://api.github.com/repos/o/r/releases/latest';
    const file = Buffer.from('pretend release archive');
    const good = sha(file);
    const mkRelease = (tag, assets, body = '') => JSON.stringify({ tag_name: tag, name: 'R ' + tag, html_url: 'https://github.com/o/r/releases/tag/' + tag, published_at: '2026-12-30T00:00:00Z', body, assets });
    const asset = (name, extra = {}) => ({ name, size: file.length, browser_download_url: 'https://github.com/o/r/releases/download/x/' + name, ...extra });
    await post('/api/modindex/settings', { values: { updateEnabled: true, releasesUrl: URL } });
    ext = createModIndex(ctx);
    ok((await ext.get('/api/modindex/update')).last === null && (await ext.get('/api/modindex/update')).version === '0.3.0', 'no check happens by itself');

    fetched.length = 0;
    responses[URL] = mkRelease('v0.4.0', [asset('forge.zip', { digest: 'sha256:' + good })]);
    let last = await post('/api/modindex/update/check', {});
    ok(fetched.length === 1 && fetched[0] === URL && last.newer === true && last.release.version === '0.4.0', 'newer release detected with one request');
    ok((await ext.get('/api/modindex/update')).last.release.version === '0.4.0', 'the result is remembered');
    responses[URL] = mkRelease('v0.3.0', []); last = await post('/api/modindex/update/check', {});
    ok(last.newer === false, 'same version is not newer');
    responses[URL] = mkRelease('v0.2.9', []); ok((await post('/api/modindex/update/check', {})).newer === false, 'older version is not newer');
    responses[URL] = mkRelease('v0.10.0', []); ok((await post('/api/modindex/update/check', {})).newer === true, 'versions compare as numbers (0.10 > 0.3)');
    responses[URL] = 'garbage'; await rejects(post('/api/modindex/update/check', {}), /JSON/, 'not JSON');
    responses[URL] = () => { throw new Error('The server answered 403 (rate limit?).'); }; await rejects(post('/api/modindex/update/check', {}), /403/, 'server errors reach the user');

    // download: verified by digest
    responses[URL] = mkRelease('v0.4.0', [asset('forge.zip', { digest: 'sha256:' + good }), asset('bad.zip', { digest: 'sha256:' + '0'.repeat(64) }), asset('plain.zip'), asset('sums.zip'), asset('SHA256SUMS')]);
    await post('/api/modindex/update/check', {});
    blobs['https://github.com/o/r/releases/download/x/forge.zip'] = file;
    blobs['https://github.com/o/r/releases/download/x/bad.zip'] = file;
    blobs['https://github.com/o/r/releases/download/x/plain.zip'] = file;
    blobs['https://github.com/o/r/releases/download/x/sums.zip'] = file;
    responses['https://github.com/o/r/releases/download/x/SHA256SUMS'] = `${good}  sums.zip\n`;
    let d = await post('/api/modindex/update/download', { name: 'forge.zip' });
    ok(d.status === 'verified' && d.source === 'digest' && fs.readFileSync(path.join(data, 'updates', 'forge.zip')).equals(file), 'download verified against the published digest');
    ok(!fs.existsSync(path.join(data, 'updates', 'forge.zip.part')), 'no partial file left');
    await rejects(post('/api/modindex/update/download', { name: 'bad.zip' }), /does NOT match/, 'a wrong hash is refused');
    ok(!fs.existsSync(path.join(data, 'updates', 'bad.zip')) && !fs.existsSync(path.join(data, 'updates', 'bad.zip.part')), 'and the file is deleted');
    d = await post('/api/modindex/update/download', { name: 'plain.zip' });
    ok(d.status === 'unverified' && /NOT verified/.test(d.message), 'no published hash: kept but clearly marked not verified');
    d = await post('/api/modindex/update/download', { name: 'sums.zip' });
    ok(d.status === 'verified' && d.source === 'file', 'verified through a checksum file in the release');
    await rejects(post('/api/modindex/update/download', { name: 'not-in-release.zip' }), /not part of the release/, 'only assets of the checked release');
    await rejects(post('/api/modindex/update/download', { name: '../../evil' }), /not part of the release/, 'path tricks never reach the file system');
    ok(fs.readdirSync(path.join(data, 'updates')).every(n => /^[\w.-]+$/.test(n)), 'downloads stay inside the updates folder');
    ok(!downloaded.some(u => /evil/.test(u)), 'nothing unexpected was downloaded');

    // verify with a typed hash
    let v = await post('/api/modindex/update/verify', { name: 'plain.zip', sha256: good });
    ok(v.status === 'verified' && v.match === true, 'a typed correct hash verifies');
    v = await post('/api/modindex/update/verify', { name: 'plain.zip', sha256: '1'.repeat(64) });
    ok(v.status === 'mismatch' && v.match === false, 'a typed wrong hash reports a mismatch');
    await rejects(post('/api/modindex/update/verify', { name: 'plain.zip', sha256: 'xyz' }), /64 hexadecimal/, 'bad hash text');
    await rejects(post('/api/modindex/update/verify', { name: '../x' }), /Bad file name/, 'verify validates the file name');
    await rejects(post('/api/modindex/update/verify', { name: 'missing.zip' }), /not in the updates folder/, 'verify of a missing file');
    fs.writeFileSync(path.join(data, 'updates', 'forge.zip'), 'tampered');
    v = await post('/api/modindex/update/verify', { name: 'forge.zip' });
    ok(v.status === 'mismatch', 're-verifying a file changed after download is caught');
    ok((await get('/api/modindex/update')).downloads.find(x => x.name === 'forge.zip').status === 'mismatch', 'the list shows the mismatch');

    // never installs
    ok(!walk(root).some(f => /^(server|web)\//.test(f)), 'a download never lands in the tool folders');

    // forget
    running = true;
    await rejects(post('/api/modindex/update/forget', { name: 'forge.zip' }), /Close Dungeon Defenders/, 'forget refused while the game runs');
    await rejects(post('/api/modindex/update/download', { name: 'forge.zip' }), /Close Dungeon Defenders/, 'download refused while the game runs');
    running = false;
    await post('/api/modindex/update/forget', { name: 'forge.zip' });
    ok(!fs.existsSync(path.join(data, 'updates', 'forge.zip')), 'forget removes the file');
    await rejects(post('/api/modindex/update/forget', { name: '../../package.json' }), /Bad file name/, 'forget cannot leave the folder');

    // keep N downloads
    await post('/api/modindex/settings', { values: { keepDownloads: 1 } });
    responses[URL] = mkRelease('v0.5.0', [asset('a.zip', { digest: 'sha256:' + good }), asset('b.zip', { digest: 'sha256:' + good })]);
    await post('/api/modindex/update/check', {});
    blobs['https://github.com/o/r/releases/download/x/a.zip'] = file; blobs['https://github.com/o/r/releases/download/x/b.zip'] = file;
    await post('/api/modindex/update/download', { name: 'a.zip' });
    await new Promise(r => setTimeout(r, 15));
    await post('/api/modindex/update/download', { name: 'b.zip' });
    const left = fs.readdirSync(path.join(data, 'updates'));
    ok(left.includes('b.zip') && !left.includes('a.zip'), 'old verified downloads are pruned beyond the keep limit');

    // switch off again: everything stops
    await post('/api/modindex/settings', { values: { updateEnabled: false } });
    const n = fetched.length;
    await rejects(post('/api/modindex/update/check', {}), /switched off/, 'check refused again once switched off');
    ok(fetched.length === n, 'and no request is made');
  }

  ok(netUsed === 0, 'the real network was never used');
  console.log(`${pass} passed, ${failn} failed`);
  process.exit(failn ? 1 : 0);
})().catch(e => { console.log('FAIL (crash)', e.stack); process.exit(1); });
