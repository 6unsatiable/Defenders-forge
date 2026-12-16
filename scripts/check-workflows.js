'use strict';
// Strict, dependency-free sanity check of .github/workflows/*.yml (we cannot run Actions locally).
//   node scripts/check-workflows.js [dir-or-file ...]     default: .github/workflows
//   node scripts/check-workflows.js --self-test           checks the checker against known-bad samples
// It is NOT a full YAML parser. It checks the subset these files use (block mappings, lists, block scalars | and >):
//   no tabs, even indentation, balanced ${{ }}, top-level name / on / permissions / jobs, every job has runs-on (or uses)
//   and a timeout-minutes, "needs" names exist, every "uses:" is a local path or actions/<name>@vN (no third-party actions,
//   no branch refs), no pull_request_target, no untrusted github.event text pasted into run: scripts.
const fs = require('fs'), path = require('path');

const UNTRUSTED = /\$\{\{\s*(github\.event\.(issue|pull_request|comment|review|review_comment|head_commit|commits|pages|discussion)[\w.\[\]*'-]*|github\.head_ref|github\.event\.workflow_run\.(head_branch|head_commit)[\w.]*)\s*\}\}/;

function check(text, name = 'workflow') {
  const problems = []; const bad = (n, m) => problems.push(`${name}:${n}: ${m}`);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (/\r/.test(text.replace(/\r\n/g, ''))) bad(1, 'stray carriage return');
  const jobs = new Map(); // name -> { line, keys:Set, needs:[] }
  const top = new Set(); let section = null, job = null, inRun = false;
  let block = null; // { indent } while inside a | or > scalar
  let usesCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1, raw = lines[i];
    if (/\t/.test(raw.match(/^\s*/)[0])) { bad(n, 'tab in indentation'); continue; }
    const blank = !raw.trim();
    const ind = raw.match(/^ */)[0].length;
    if (block) {
      if (blank || ind > block.indent) {
        if (block.run && UNTRUSTED.test(raw)) bad(n, 'untrusted github.event text inside a run script (pass it through env: instead)');
        const open = (raw.match(/\$\{\{/g) || []).length, close = (raw.match(/\}\}/g) || []).length;
        if (open > close) bad(n, 'unbalanced ${{ in script');
        continue;
      }
      block = null;
    }
    if (blank || /^\s*#/.test(raw)) continue;
    if (ind % 2) bad(n, 'odd indentation (' + ind + ' spaces)');
    const line = raw.trim();
    const open = (line.match(/\$\{\{/g) || []).length, close = (line.match(/\}\}/g) || []).length;
    if (open !== close) bad(n, 'unbalanced ${{ }}');
    if (/\s+$/.test(raw)) bad(n, 'trailing whitespace');
    const km = /^(?:- )?([A-Za-z_][\w-]*|'[^']*'|"[^"]*"):(?:\s+(.*))?$/.exec(line);
    const val = km ? (km[2] || '') : '';
    if (km && /^[|>][+-]?\d*\s*(#.*)?$/.test(val)) block = { indent: ind, run: km[1] === 'run' };
    if (ind === 0) {
      if (!km) { bad(n, 'top level must be "key:"'); continue; }
      const k = km[1].replace(/^['"]|['"]$/g, ''); if (top.has(k)) bad(n, 'duplicate top-level key ' + k); top.add(k); section = k; job = null; continue;
    }
    if (section === 'on' || section === 'true') {
      if (/pull_request_target|workflow_run/.test(line)) bad(n, 'pull_request_target / workflow_run run with secrets on untrusted code; not allowed here');
    }
    if (section === 'jobs') {
      if (ind === 2 && km && !line.startsWith('-')) {
        if (jobs.has(km[1])) bad(n, 'duplicate job ' + km[1]);
        job = { line: n, keys: new Set(), needs: [] }; jobs.set(km[1], job); continue;
      }
      if (!job) { bad(n, 'content under jobs: before a job name'); continue; }
      if (ind === 4 && km) {
        job.keys.add(km[1]);
        if (km[1] === 'needs') { const v = val.replace(/[\[\]]/g, ''); if (v) job.needs.push(...v.split(',').map(s => s.trim()).filter(Boolean)); else job.needsList = true; }
        if (km[1] === 'permissions') job.hasPerms = true;
      } else if (job.needsList && ind === 6 && line.startsWith('- ')) job.needs.push(line.slice(2).trim());
      else if (ind === 4) bad(n, 'job body line is not "key:"');
    }
    const um = /^(?:-\s+)?uses:\s*(\S+)/.exec(line);
    if (um) {
      usesCount++;
      const u = um[1].replace(/^['"]|['"]$/g, '');
      if (!u.startsWith('./')) {
        const m = /^(actions)\/([\w.-]+)(\/[\w./-]+)?@(.+)$/.exec(u);
        if (!m) bad(n, `"${u}": only official actions/* are allowed, written owner/name@vN`);
        else if (!/^v\d+(\.\d+){0,2}$/.test(m[4])) bad(n, `"${u}": pin the tag (vN), not a branch or other ref`);
      }
    }
  }
  for (const k of ['name', 'on', 'permissions', 'jobs']) if (!top.has(k) && !(k === 'on' && top.has('true'))) bad(1, 'missing top-level "' + k + ':"');
  if (!jobs.size) bad(1, 'no jobs');
  for (const [jn, j] of jobs) {
    if (!j.keys.has('runs-on') && !j.keys.has('uses')) bad(j.line, `job ${jn}: no runs-on`);
    if (!j.keys.has('steps') && !j.keys.has('uses')) bad(j.line, `job ${jn}: no steps`);
    if (!j.keys.has('timeout-minutes')) bad(j.line, `job ${jn}: no timeout-minutes`);
    for (const d of j.needs) if (!jobs.has(d)) bad(j.line, `job ${jn}: needs unknown job "${d}"`);
  }
  if (/permissions:\s*\n\s+[\w-]+:\s*write-all|permissions:\s*write-all/.test(text)) bad(1, 'write-all permissions');
  return problems;
}

function files(args) {
  const list = [];
  for (const a of args) {
    const p = path.resolve(a);
    if (!fs.existsSync(p)) { list.push({ missing: p }); continue; }
    if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p).sort()) { if (/\.ya?ml$/.test(f)) list.push({ file: path.join(p, f) }); }
    else list.push({ file: p });
  }
  return list;
}

function selfTest() {
  const good = `name: T\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@v4\n      - run: |\n          echo hi\n  b:\n    needs: [a]\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo \${{ github.sha }}\n`;
  const cases = [
    ['good sample passes', good, 0],
    ['third-party action', good.replace('actions/checkout@v4', 'evil/thing@v1'), 1],
    ['branch ref', good.replace('actions/checkout@v4', 'actions/checkout@main'), 1],
    ['unpinned', good.replace('actions/checkout@v4', 'actions/checkout'), 1],
    ['tab', good.replace('    steps:', '\tsteps:'), 1],
    ['odd indent', good.replace('      - uses', '     - uses'), 1],
    ['missing permissions', good.replace('permissions:\n  contents: read\n', ''), 1],
    ['unknown needs', good.replace('needs: [a]', 'needs: [zzz]'), 1],
    ['no timeout', good.replace(/    timeout-minutes: 5\n/, ''), 1],
    ['unbalanced expression', good.replace('${{ github.sha }}', '${{ github.sha }'), 1],
    ['injection', good.replace('echo hi', 'echo ${{ github.event.issue.title }}'), 1],
    ['pull_request_target', good.replace('push:', 'pull_request_target:'), 1],
    ['no runs-on', good.replace('    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - uses', '    timeout-minutes: 5\n    steps:\n      - uses'), 1],
  ];
  let fails = 0;
  for (const [what, text, want] of cases) {
    const p = check(text, 'sample'); const okk = want ? p.length > 0 : p.length === 0;
    console.log((okk ? 'ok   ' : 'FAIL ') + what + (okk ? '' : ' -> ' + JSON.stringify(p))); if (!okk) fails++;
  }
  console.log(fails ? fails + ' self-test(s) failed' : 'self-test ok (' + cases.length + ' cases)');
  return fails ? 1 : 0;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) process.exit(selfTest());
  const targets = files(args.length ? args : [path.join(__dirname, '..', '.github', 'workflows')]);
  let problems = 0, count = 0;
  for (const t of targets) {
    if (t.missing) { console.error('not found: ' + t.missing); problems++; continue; }
    count++; const p = check(fs.readFileSync(t.file, 'utf8'), path.relative(process.cwd(), t.file) || t.file);
    for (const m of p) console.error(m); problems += p.length;
    if (!p.length) console.log('ok  ' + path.basename(t.file));
  }
  if (!count) { console.error('no workflow files found'); problems++; }
  process.exit(problems ? 1 : 0);
}
module.exports = { check };
