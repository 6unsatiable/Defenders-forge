'use strict';
// Command line for batch files:  node server/sync-saves.js [--auto|--32to64|--64to32] [--merge|--newest] [--force] [--status] [--quiet]
//   --auto (default)  newer save wins direction; --32to64 / --64to32 pick the direction yourself
//   --merge (default) per hero the more advanced one, item boxes united; if a merge is not possible it falls back to
//                     "newest", but only when that would lose nothing. --newest copies the newer save as it is.
//   --force           accept losing progress on the overwritten side (a backup is always taken first)
// Exit code: 0 done or nothing to do, 2 refused (game running, would lose progress, unclear which is newer...), 1 error.
const path = require('path');
const createSync = require('./savesync');

const args = process.argv.slice(2);
const has = f => args.includes(f);
const quiet = has('--quiet');
const ROOT = path.resolve(__dirname, '..');
const GAME = process.env.DD_GAME || path.resolve(ROOT, '..');
const DATA = process.env.DD_DATA || path.join(ROOT, 'data');
const say = m => { if (!quiet) console.log(m); };

const sync = createSync({
  game: GAME, backups: path.join(DATA, 'save-backups'), flag: path.join(DATA, 'auto-sync.on'),
  gameRunning: require('./gamerunning'),
});
const direction = has('--32to64') ? '32to64' : has('--64to32') ? '64to32' : 'auto';

function describe(r) {
  if (r.action === 'none') return r.reason;
  const how = r.action === 'merge'
    ? `merged (base ${r.summary.base}-bit; ${r.summary.heroes.filter(h => h.was).map(h => `${h.name} taken from ${h.takenFrom}-bit`).join(', ') || 'no hero changed'}; ${r.summary.itemsAdded} item(s) added)`
    : `copied ${r.from}-bit -> ${r.from === '32' ? '64' : '32'}-bit`;
  return `Saves ${how}. ${r.dryRun ? 'Would write' : 'Wrote'} ${r.files.length} file(s)${r.backup ? '; backup ' + r.backup : ''}.`;
}

try {
  if (has('--status')) { console.log(JSON.stringify(sync.status(), null, 1)); process.exit(0); }
  const base = { direction, acceptLoss: has('--force') };
  let r;
  if (has('--newest')) r = sync.run({ ...base, mode: 'newest' });
  else {
    try { r = sync.run({ ...base, mode: 'merge' }); }
    catch (e) {
      if (!e.merge) throw e;
      say('Merge not possible (' + e.message.replace(/^Merge is not possible: /, '') + ') - trying "newest".');
      r = sync.run({ ...base, mode: 'newest' });
    }
  }
  say(describe(r));
  process.exit(0);
} catch (e) {
  if (e.refusal) {
    console.error('Save sync refused: ' + e.message + (e.issues ? '\n  ' + e.issues.join('\n  ') : ''));
    process.exit(2);
  }
  console.error('Save sync failed: ' + e.message);
  process.exit(1);
}
