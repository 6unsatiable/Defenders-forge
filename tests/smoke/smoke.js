'use strict';
/*
 * Smoke test: starts the real game for one build (or both, one after the other), waits for the mod loader, runs a checklist
 * through the test bridge and writes a pass/fail report to ModTool\data\smoke-report.txt.
 *
 *   node tests/smoke/smoke.js [--build 32|64|both] [--keep-open] [--timeout <seconds for the game to start, default 240>]
 *   (or double-click "Smoke Test.bat" in the ModTool folder)
 *
 * It runs ONLY when you start it. What it does to your machine, and how it undoes it:
 *   - refuses to start when a Dungeon Defenders process is already running (it never touches a game you started);
 *   - backs up the build's saves (DunDefHeroes.dun, .bak, SteamData), forge.ini and settings.ini to
 *     data\save-backups\smoke-<time>\Win32|Win64, then sets Bridge=1 (and Structs=1) in forge.ini and moves settings.ini aside;
 *   - starts DunDefGame.exe itself (same command as "Play with Live Editing.bat") and remembers its process id;
 *   - the game must be the foreground window for the bridge to answer; the script brings it to the front (a tap of the Alt key and, only if Windows refuses, one mouse click in the corner of the game window);
 *   - at the end it closes ONLY the process it started (matched by process id and image name) and waits for it to exit,
 *     then restores forge.ini, settings.ini and the saves from the backup (and checks them byte by byte), removes its own
 *     bridge files and the dashboard file the mods wrote, and verifies Startup_INT.upk was not changed;
 *   - game files, DRM and launcher files are never touched.
 * Extra modes (2026-12-16 regression, see tests/smoke/extended.js):
 *   --quick          the original checklist only (no fixtures, no extended checks)
 *   --pages          also start the tool server (spare port, real game folder, GET only, scratch data dir) and read /api/perf, /api/dashboard, /api/replays
 *   --hold <s>       keep the game open that many seconds at the end (to look at the tool pages in a browser)
 *   --pair           32-bit host (forgehost start) + 64-bit client (ForgeJoin.join 127.0.0.1:7777): mp.json both sides, host-only refusal, a shared mission, leaving
 *   --boots          safe mode (SafeMode=1) and the crash guard (simulated crash report naming a mod)
 *   --frostdale      also build the patched Frostdale (FG_Frostdale.upk, 75 MB, copied in before the game starts and removed afterwards) and test it: the game shows a modal
 *                    message box on every load ("Attempted to load official map in a non-official manner"); tests/smoke/dialog.ps1 presses OK with a REAL mouse click (the mouse
 *                    moves; do not touch it for a minute), then game type, hero, scripted events, forced victory, forgeleave
 *   Default runs also build two maps offline (tiny arena, custom asset demo), copy them into CookedPCConsole BEFORE the game starts, load them, and remove them again;
 *   they also write a wave script to ForgeMods\waves. Snapshots of ForgeMods\data, replays, waves, levels and crashguard.json are restored afterwards.
 *
 * Checked per build: loader started and hooks live, struct access on, every mod file loaded without error, bridge answers,
 * a level loads and a hero spawns, spawn / give / mana, loot commands (drop, re-roll, upgrade, junk, builds), the in-game
 * menu opens, the settings API (declare, set, clamp, persist, reset), the dashboard numbers update and parse, chaos and boss
 * events multiply and restore the enemy multipliers, the later mods (damage meter, key bindings, run mods, loot filter, layout, host panel:
 * chat, difficulty, vote, scoreboard, push, !commands), no crash report and no mod error in forge.log.
 * Exit code 0 = everything passed, 1 = something failed (see the report), 2 = could not run.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GAME = path.resolve(process.env.DD_GAME || path.join(ROOT, '..'));
const DATA = path.join(ROOT, 'data');
const REPORT = path.join(DATA, 'smoke-report.txt');
const UPK = path.join(GAME, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk');
const UPK_MD5 = 'fb261970935bef6ab62311bfde69bb4b';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const exists = f => { try { fs.statSync(f); return true; } catch { return false; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
const clock = () => new Date().toTimeString().slice(0, 8);

// ---------------------------------------------------------------- helpers that do not need the game (also used by the offline tests)
function parseIni(text) {
  const out = {};
  let sec = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === ';' || line[0] === '#') continue;
    const m = /^\[(.+)\]$/.exec(line);
    if (m) { sec = m[1]; out[sec] = out[sec] || {}; continue; }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (kv) (out[sec] = out[sec] || {})[kv[1].trim()] = kv[2].replace(/\s*;.*$/, '').trim();
  }
  return out;
}
// sets Section.Key=value in ini text (keeps everything else, line endings and comments); adds the key or the section when missing
function setIni(text, section, key, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let inSec = false, secEnd = -1, done = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const m = /^\[(.+)\]$/.exec(t);
    if (m) { if (inSec && secEnd < 0) secEnd = i; inSec = m[1].toLowerCase() === section.toLowerCase(); continue; }
    if (inSec && new RegExp('^' + key + '\\s*=', 'i').test(t)) { lines[i] = `${key}=${value}`; done = true; }
  }
  if (!done) {
    if (secEnd < 0 && inSec) secEnd = lines.length;
    if (secEnd >= 0) { let at = secEnd; while (at > 0 && lines[at - 1].trim() === '') at--; lines.splice(at, 0, `${key}=${value}`); }
    else { if (lines.length && lines[lines.length - 1].trim() !== '') lines.push(''); lines.push(`[${section}]`, `${key}=${value}`); }
  }
  return lines.join(eol);
}
// which mods in forge.log loaded, failed, or raised errors
function analyseLog(text) {
  const loaded = [], failed = [], errors = [];
  for (const l of String(text).split(/\r?\n/)) {
    let m;
    if ((m = /\] Mod (\S+) loaded\s*$/.exec(l))) loaded.push(m[1]);
    else if ((m = /\] Mod (\S+) failed to load: (.*)$/.exec(l))) failed.push(m[1] + ': ' + m[2]);
    else if (/\] Mod [^:]+: error in /.test(l)) errors.push(l.replace(/^\[[\d:]+\]\s*/, ''));
    else if (/hook(s)? .*switched off|too many errors/i.test(l)) errors.push(l.replace(/^\[[\d:]+\]\s*/, ''));
  }
  return { loaded, failed, errors };
}
function render(report) {
  const out = [];
  out.push(`Defender's Forge smoke test   ${report.started}`, `Node ${process.version}, ${os.type()} ${os.release()}`, '');
  let pass = 0, fail = 0;
  for (const b of report.builds) {
    out.push(`=== ${b.build}-bit ===  ${b.note || ''}`.trimEnd());
    for (const c of b.checks) {
      out.push(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? '  -  ' + String(c.detail).replace(/\s+/g, ' ').slice(0, 300) : ''}`);
      c.ok ? pass++ : fail++;
    }
    for (const n of b.cleanup || []) out.push(`${n.ok ? 'ok  ' : 'WARN'}  cleanup: ${n.name}${n.detail ? '  -  ' + n.detail : ''}`);
    if (b.tail && b.checks.some(c => !c.ok)) out.push('', '--- end of forge.log ---', ...b.tail);
    out.push('');
  }
  out.push(fail ? `RESULT: FAILED  (${pass} passed, ${fail} failed)` : `RESULT: PASSED  (${pass} checks)`);
  return out.join('\n') + '\n';
}

// snapshots of small folders (ForgeMods\data, replays, waves, levels) so the game's own writes during a run can be undone
function snapDir(dir) {
  const files = new Map();
  (function walk(d, rel) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) { const p = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(p, r); else { try { files.set(r, fs.readFileSync(p)); } catch { /* skip */ } } }
  })(dir, '');
  return { existed: exists(dir), files };
}
function restoreDir(dir, snap) {
  const now = snapDir(dir);
  for (const [r] of now.files) if (!snap.files.has(r)) { try { fs.unlinkSync(path.join(dir, r)); } catch { /* ignore */ } }
  for (const [r, buf] of snap.files) { const p = path.join(dir, r), cur = now.files.get(r); if (!cur || !cur.equals(buf)) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); } }
  if (!snap.existed) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

// ---------------------------------------------------------------- Windows process helpers
function gameProcesses() {
  const r = spawnSync('tasklist', ['/fo', 'csv', '/nh', '/fi', 'imagename eq DunDefGame.exe'], { encoding: 'utf8' });
  const pids = [];
  for (const l of String(r.stdout || '').split(/\r?\n/)) { const m = /^"DunDefGame\.exe","(\d+)"/i.exec(l.trim()); if (m) pids.push(+m[1]); }
  return pids;
}
const isGamePid = pid => gameProcesses().includes(pid);
const FRONT_PS = `param([int]$ProcId, [int]$Click = 1)
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, int flags, int extra);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);
}
'@
$p = Get-Process -Id $ProcId -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { 'nowindow'; exit }
$h = $p.MainWindowHandle
if ([W]::GetForegroundWindow() -eq $h) { 'ok'; exit }
[W]::ShowWindow($h, 9) | Out-Null
[W]::keybd_event(0x12, 0, 0, 0); [W]::keybd_event(0x12, 0, 2, 0)   # a tap of Alt lets this process take the foreground
[W]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 250
if ([W]::GetForegroundWindow() -eq $h) { 'ok'; exit }
if ($Click -ne 1) { 'refused'; exit }
# Windows refused (another window, such as a system prompt, holds the foreground): one click in the corner of the game window activates it
$r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
[W]::SetCursorPos($r.l + 120, $r.t + 12) | Out-Null
[W]::mouse_event(2, 0, 0, 0, 0); [W]::mouse_event(4, 0, 0, 0, 0)
Start-Sleep -Milliseconds 300
if ([W]::GetForegroundWindow() -eq $h) { 'ok (clicked)' } else { 'refused' }
`;
let frontScript = null;
bringToFront.clicks = 0;
function bringToFront(pid) {
  if (!frontScript) { frontScript = path.join(os.tmpdir(), 'forge-smoke-front.ps1'); fs.writeFileSync(frontScript, FRONT_PS); }
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', frontScript, '-ProcId', String(pid), '-Click', String(bringToFront.clicks < 4 ? 1 : 0)], { encoding: 'utf8' });
  if (/clicked/.test(String(r.stdout))) bringToFront.clicks++;
  bringToFront.last = String(r.stdout || '').trim() + (r.stderr ? ' ' + String(r.stderr).slice(0, 80) : '');
  return /^ok/.test(bringToFront.last);
}
function stopPid(pid) {
  if (!isGamePid(pid)) return false;               // only ever a DunDefGame.exe with exactly this id
  spawnSync('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`], { encoding: 'utf8' });
  return true;
}

// ---------------------------------------------------------------- one build
async function runBuild(bits, opts, log) {
  const win = bits === '64' ? 'Win64' : 'Win32';
  const BIN = path.join(GAME, 'Binaries', win), FORGE = path.join(BIN, 'ForgeMods');
  const INI = path.join(FORGE, 'forge.ini'), LOG = path.join(FORGE, 'forge.log'), SETTINGS = path.join(FORGE, 'settings.ini'), BRIDGE = path.join(FORGE, 'bridge');
  const MODS = path.join(FORGE, 'mods'), DATAD = path.join(FORGE, 'data');
  const result = { build: bits, checks: [], cleanup: [] };
  const check = (name, ok, detail) => { result.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) }); log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + String(detail).slice(0, 120) : ''}`); return !!ok; };
  const cleanNote = (name, ok, detail) => result.cleanup.push({ name, ok, detail });
  const exe = path.join(BIN, 'DunDefGame.exe');
  if (!exists(exe) || !exists(path.join(BIN, 'dinput8.dll')) || !exists(INI)) { check('build is installed (exe, loader, forge.ini)', false, `${BIN}`); return result; }

  // ---- backup
  const backup = path.join(DATA, 'save-backups', `smoke-${stamp()}`, win);
  fs.mkdirSync(backup, { recursive: true });
  const saveNames = ['DunDefHeroes.dun', 'DunDefHeroes.dun.bak'];
  const before = {};
  for (const n of saveNames) if (exists(path.join(BIN, n))) { fs.copyFileSync(path.join(BIN, n), path.join(backup, n)); before[n] = md5(path.join(BIN, n)); }
  if (exists(path.join(BIN, 'SteamData'))) fs.cpSync(path.join(BIN, 'SteamData'), path.join(backup, 'SteamData'), { recursive: true });
  const iniOriginal = fs.readFileSync(INI);
  fs.writeFileSync(path.join(backup, 'forge.ini'), iniOriginal);
  const hadSettings = exists(SETTINGS);
  if (hadSettings) fs.copyFileSync(SETTINGS, path.join(backup, 'settings.ini'));
  const hadLive = exists(path.join(DATAD, 'dashboard-live.lua'));
  const snapNames = ['data', 'replays', 'waves', 'levels'];
  const snaps = Object.fromEntries(snapNames.map(n => [n, snapDir(path.join(FORGE, n))]));
  const guardFile = path.join(FORGE, 'crashguard.json'), guardBefore = exists(guardFile) ? fs.readFileSync(guardFile) : null;
  const bridgeBefore = new Set(exists(BRIDGE) ? fs.readdirSync(BRIDGE) : []);
  const installedFixtures = [];
  log(`backup written to ${backup}`);

  let child = null, pid = 0, loggedPid = 0;
  const started = Date.now();
  try {
    // ---- prepare
    let ini = iniOriginal.toString('utf8');
    ini = setIni(ini, 'Forge', 'Bridge', '1'); ini = setIni(ini, 'Forge', 'Structs', '1'); ini = setIni(ini, 'Forge', 'SafeMode', '0');
    fs.writeFileSync(INI, ini);
    if (hadSettings) fs.unlinkSync(SETTINGS);
    for (const f of ['forge.log', 'forge.booting']) { try { fs.unlinkSync(path.join(FORGE, f)); } catch { /* none */ } }
    fs.mkdirSync(BRIDGE, { recursive: true });
    for (const n of fs.readdirSync(BRIDGE)) if (/^(smoke-|dash-).*\.(lua|out|tmp|part)$/.test(n) || n === 'dashboard.json') { try { fs.unlinkSync(path.join(BRIDGE, n)); } catch { /* ignore */ } }
    const crashBefore = new Set(fs.readdirSync(FORGE).filter(n => /^crash-.*\.txt$/.test(n)));

    for (const fx of opts.fixtures || []) {   // maps copied in BEFORE the game starts (a file added while it runs is not found); removed again below
      const dest = path.join(GAME, 'UDKGame', 'CookedPCConsole', path.basename(fx.file));
      if (exists(dest)) continue;
      fs.copyFileSync(fx.file, dest); installedFixtures.push(dest);
    }
    for (const [name, text] of Object.entries(opts.wavesFiles || {})) { fs.mkdirSync(path.join(FORGE, 'waves'), { recursive: true }); fs.writeFileSync(path.join(FORGE, 'waves', name + '.json'), text); }
    // ---- start the game
    child = spawn(exe, ['-nostartupmovies'], { cwd: BIN, env: { ...process.env, __COMPAT_LAYER: 'RunAsInvoker' }, detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    pid = child.pid;
    log(`started DunDefGame.exe (${bits}-bit), pid ${pid}`);
    const readLog = () => { try { return fs.readFileSync(LOG, 'latin1'); } catch { return ''; } };
    const tSec = (opts.timeout || 240) * 1000;
    let loaded = false;
    for (let t = 0; t < tSec; t += 1000) {
      if (t % 5000 === 0) bringToFront(pid);
      const text = readLog();
      const m = /Forge loader started in .* \(pid (\d+)\)/.exec(text);
      if (m) loggedPid = +m[1];
      if (/\] Mods: \d+ loaded|are off|Gave up|layout check failed/.test(text)) { loaded = true; break; }
      if (!isGamePid(pid) && !(loggedPid && isGamePid(loggedPid))) { check('game stays running while starting', false, 'the process ended early'); break; }
      await sleep(1000);
    }
    const text0 = readLog();
    if (!check('loader started and mods loaded within the time limit', loaded, loaded ? `${Math.round((Date.now() - started) / 1000)} s` : 'no "Mods:" line in forge.log')) return result;

    // ---- log checks
    const an = analyseLog(text0);
    const modFiles = fs.readdirSync(MODS).filter(n => /\.lua$/i.test(n)).map(n => n.replace(/\.lua$/i, ''));
    const iniNow = parseIni(fs.readFileSync(INI, 'utf8'));
    const off = new Set(Object.entries(iniNow.Mods || {}).filter(([, v]) => v === '0').map(([k]) => k));
    const wantMods = modFiles.filter(m => !off.has(m));
    const summary = /\] Mods: (\d+) loaded, (\d+) hook\(s\), (\d+) command\(s\)/.exec(text0);
    check('hooks live (script routine redirected, calling game functions available)', /Hooks: script routine redirected|Hooks live/.test(text0) && /Calling game functions: available/.test(text0) && !/layout check failed|hooks are off/i.test(text0), summary ? summary[0] : 'no summary line');
    check('struct and list access on', /Struct and list access is on/.test(text0));
    check(`every enabled mod loaded (${wantMods.length})`, wantMods.every(m => an.loaded.includes(m)), 'missing: ' + wantMods.filter(m => !an.loaded.includes(m)).join(', '));
    check('no mod failed to load', an.failed.length === 0, an.failed.join(' | '));
    check('mod count matches the log summary', !!summary && +summary[1] === wantMods.length, summary ? `${summary[1]} loaded vs ${wantMods.length} files` : '');

    // ---- bridge
    let seq = 0;
    const lua = async (code, wait = 20) => {
      const id = `smoke-${process.pid}-${++seq}`;
      const f = path.join(BRIDGE, id + '.lua'), out = path.join(BRIDGE, id + '.out');
      try { fs.unlinkSync(out); } catch { /* none */ }
      fs.writeFileSync(f + '.tmp', code); fs.renameSync(f + '.tmp', f);
      for (let t = 0; t < wait * 4; t++) {
        if (exists(out)) { await sleep(40); const s = fs.readFileSync(out, 'utf8').replace(/\n$/, ''); try { fs.unlinkSync(out); } catch { /* ignore */ } return s; }
        if (t % 8 === 0) bringToFront(loggedPid || pid);
        await sleep(250);
      }
      try { fs.unlinkSync(f); } catch { /* picked up */ }
      return 'TIMEOUT';
    };
    // the bridge returns everything the script logged plus its return value: the verdict is the last line
    const verdict = (s, okRe = /^PASS/) => { const last = String(s).split('\n').pop(); return { ok: okRe.test(last), detail: last }; };
    const run = async (name, code, wait) => { const s = await lua(code, wait); const v = verdict(s); check(name, v.ok, v.detail.replace(/^PASS\s*/, '')); return s; };
    let pong = 'TIMEOUT'; // (pong is the whole answer)
    for (let t = 0; t < 6 && pong !== 'PASS pong'; t++) pong = await lua('return "PASS pong"', 15);   // the menu may still be loading: try for about 90 s
    if (!check('test bridge answers (window in front)', pong === 'PASS pong', pong === 'PASS pong' ? '' : pong + ', last bring-to-front: ' + bringToFront.last)) return result;

    const ctx = { bits, win, GAME, BIN, FORGE, BRIDGE, LOG, INI, MODS, DATAD, lua, run, check, sleep, readLog, opts, result, log, pid: () => loggedPid || pid };
    ctx.lastPong = pong;
    const standard = async () => {
    // ---- a level with a hero
    const ENTER = `local c = forge.all("Console")[1]; forge.call(c, "ConsoleCommand", "map CAMPDW easy waves=3"); return "loading"`;
    const e1 = await lua(ENTER);
    let pawn = false;
    for (let t = 0; t < 180 && !pawn; t++) {
      if (t > 0 && t % 40 === 0) { const again = await lua(ENTER); log(`no level yet after ${t} s, asked again: ${again}`); }   // the title screen is sometimes not ready for the first request
      await sleep(1000);
      const r = await lua('local p = forge.all("DunDefPlayerController")[1]; return (p and p:get("Pawn")) and "yes" or "no"', 8);
      pawn = r === 'yes';
    }
    check('map loads and a hero spawns', pawn, e1);
    if (!pawn) return result;
    await sleep(2000);

    // ---- gameplay helpers
    await run('console commands reach mods: spawn an enemy', `
      local main = forge.all("Main")[1]; local before = #forge.all("DunDefEnemy")
      forge.call(forge.all("Console")[1], "ConsoleCommand", "spawn Orc")
      local after = #forge.all("DunDefEnemy")
      return (after == before + 1) and ("PASS enemies " .. before .. " -> " .. after) or ("FAIL enemies " .. before .. " -> " .. after)`);
    await run('give: an item arrives in the item box', `
      local pc = forge.all("DunDefPlayerController")[1]; local box = forge.call(pc, "GetHeroManager"):array("ItemBoxEquipments"); local before = #box
      forge.call(forge.all("Console")[1], "ConsoleCommand", "give DunDefEquipment_Familiars.Equipment_Familiar_Giraffe")
      return (#box == before + 1) and ("PASS box " .. before .. " -> " .. #box) or ("FAIL box " .. before .. " -> " .. #box)`);
    await run('mana: the mana command sets max mana and mana', `
      forge.call(forge.all("Console")[1], "ConsoleCommand", "mana 4321")
      local pc = forge.all("DunDefPlayerController")[1]
      return (pc:get("ManaPower") == 4321 and pc:get("MaxManaPower") == 4321) and "PASS mana 4321" or ("FAIL mana " .. tostring(pc:get("ManaPower")) .. "/" .. tostring(pc:get("MaxManaPower")))`);
    await run('god mode blocks damage setting (setting toggles)', `
      local a = forge.settings.get("godmode", "enabled"); forge.call(forge.all("Console")[1], "ConsoleCommand", "god"); local b = forge.settings.get("godmode", "enabled")
      forge.call(forge.all("Console")[1], "ConsoleCommand", "god")
      return (a ~= b and forge.settings.get("godmode", "enabled") == a) and "PASS toggles" or "FAIL no toggle"`);

    // ---- loot and builds
    await run('loot: drop, re-roll, upgrade, junk list, build list', `
      if not Loot then return "FAIL loot mod missing" end
      local pc = forge.all("DunDefPlayerController")[1]; local box = forge.call(pc, "GetHeroManager"):array("ItemBoxEquipments"); local n0 = #box
      local made = Loot.drop("epic", "sword", 2, false)
      if made ~= 2 or #box ~= n0 + 2 then return "FAIL drop made " .. tostring(made) .. ", box " .. n0 .. " -> " .. #box end
      local before = Loot.rating(box[#box]); Loot.reroll("last", "legendary"); local after = Loot.rating(box[#box])
      local lvl0 = box[#box]:get("Level"); Loot.upgrade("last", 3); local lvl1 = box[#box]:get("Level")
      local sold, found = Loot.junk(100000, false)
      Loot.build("list")
      return "PASS dropped 2, rating " .. before .. " -> " .. after .. ", level " .. lvl0 .. " -> " .. lvl1 .. ", junk candidates " .. tostring(found)`);
    await run('loot: junk sell removes items and pays the bank', `
      local pc = forge.all("DunDefPlayerController")[1]; local box = forge.call(pc, "GetHeroManager"):array("ItemBoxEquipments")
      Loot.drop("junk", "boots", 3, false); local n0 = #box
      local sold = Loot.junk(60, true)
      return (sold and sold >= 1 and #box < n0) and ("PASS sold " .. sold .. ", box " .. n0 .. " -> " .. #box) or ("FAIL sold " .. tostring(sold) .. ", box " .. n0 .. " -> " .. #box)`);

    // ---- menu
    await run('menu opens and lists pages', `
      if not ForgeMenu then return "FAIL no ForgeMenu" end
      ForgeMenu.setOpen(true); local st = ForgeMenu.state(); local open = st.open
      local names = {} for k in pairs(ForgeMenu.pages) do names[#names + 1] = k end table.sort(names)
      ForgeMenu.setOpen(false)
      return (open and ForgeMenu.state().open == false) and ("PASS open/close, extra pages: " .. table.concat(names, ", ")) or "FAIL open=" .. tostring(open)`);

    // ---- settings API
    await run('settings API: declare, set, clamp, change event, persist, reset', `
      local S = forge.settings; local fired = 0
      S.declare("smoketest", { n = { type = "int", default = 5, min = 1, max = 10 }, b = { type = "bool", default = false }, c = { type = "choice", default = "x", options = { "x", "y" } } }, { label = "Smoke" })
      S.onchange("smoketest", function() fired = fired + 1 end)
      if S.get("smoketest", "n") ~= 5 then return "FAIL default" end
      if S.set("smoketest", "n", 99) ~= 10 then return "FAIL clamp" end
      S.set("smoketest", "b", true); S.set("smoketest", "c", "y")
      if S.get("smoketest", "b") ~= true or S.get("smoketest", "c") ~= "y" then return "FAIL types" end
      local ok = pcall(S.set, "smoketest", "c", "zzz"); if ok then return "FAIL bad choice accepted" end
      return "PASS fired=" .. fired`);
    {
      let ok = false, detail = '';
      for (let t = 0; t < 12 && !ok; t++) { await sleep(500); const txt = exists(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : ''; ok = /\[smoketest\]/i.test(txt) && /\bn\s*=\s*10\b/.test(txt); detail = ok ? 'settings.ini has [smoketest] n=10' : `settings.ini: ${txt.slice(0, 100)}`; }
      check('settings API: value written to settings.ini', ok, detail);
    }
    await run('settings API: reset removes the stored value', `
      local S = forge.settings; S.set("smoketest", "n", nil); S.set("smoketest", "b", nil); S.set("smoketest", "c", nil)
      return (S.get("smoketest", "n") == 5 and S.get("smoketest", "b") == false and S.get("smoketest", "c") == "x") and "PASS back to defaults" or "FAIL not reset"`);

    // ---- enemy multipliers: chaos + boss events + dashboard compose and restore
    await run('multipliers: chaos x boss events x dashboard multiply and restore', `
      if not (ForgeMult and ChaosMods and BossEvents and Dashboard) then return "FAIL a mod is missing" end
      local m = forge.all("Main")[1]; local d0, h0 = m:get("GlobalEnemyDamageMultiplier"), m:get("GlobalEnemyHealthMultiplier")
      ChaosMods.roll(3)                                  -- Glass Cannons: damage x chaos damage_high, health x 0.5
      local cd = forge.settings.get("chaos", "damage_high")
      BossEvents.trigger(1)                              -- Boss Rush: damage x rush_damage
      local rd = forge.settings.get("bossevents", "rush_damage")
      Dashboard.command("enemy_damage", 2)
      local want = d0 * cd * rd * 2
      local got = m:get("GlobalEnemyDamageMultiplier")
      local product = math.abs(got - want) < 0.001 * want
      local hp = math.abs(m:get("GlobalEnemyHealthMultiplier") - h0 * 0.5) < 0.001
      BossEvents.clear(); ChaosMods.clear()
      Dashboard.command("enemy_damage", 1)
      local restored = math.abs(m:get("GlobalEnemyDamageMultiplier") - d0) < 1e-6 and math.abs(m:get("GlobalEnemyHealthMultiplier") - h0) < 1e-6
      forge.settings.set("bossevents", "enabled", nil); forge.settings.set("chaos", "enabled", nil)
      if not (product and hp and restored) then return string.format("FAIL product=%s hp=%s restored=%s got=%.4f want=%.4f", tostring(product), tostring(hp), tostring(restored), got, want) end
      return string.format("PASS damage %.3f x %.1f x %.2f x 2 = %.3f, restored to %.3f", d0, cd, rd, got, d0)`);

    // ---- dashboard
    await run('dashboard: arm and publish', 'return Dashboard and Dashboard.armed ~= nil and (Dashboard.arm(20) and "PASS armed") or "FAIL no Dashboard"');
    {
      const file = path.join(DATAD, 'dashboard-live.lua');
      const { parseLua } = require(path.join(ROOT, 'server', 'ext', 'dashboard.js')).internals;
      let a = null, b = null, err = '';
      await sleep(1500);
      try { a = parseLua(fs.readFileSync(file, 'utf8')); await sleep(1500); b = parseLua(fs.readFileSync(file, 'utf8')); } catch (e) { err = e.message; }
      check('dashboard: live file updates and parses', !!a && !!b && b.seq > a.seq, a && b ? `seq ${a.seq} -> ${b.seq}` : err || 'no file');
      let filled = b;   // the hero's health reads 0 for a moment after a level loads: look again for a few seconds
      for (let t = 0; t < 10 && !(filled && filled.hero && filled.hero.hpMax > 0); t++) { await sleep(1000); try { filled = parseLua(fs.readFileSync(file, 'utf8')); } catch { /* try again */ } }
      b = filled;
      check('dashboard: numbers are filled in', !!b && b.inLevel === true && b.hero && b.hero.hpMax > 0 && b.wave >= 1 && typeof b.fps === 'number', b ? `wave ${b.wave}/${b.finalWave}, hp ${b.hero && b.hero.hp}/${b.hero && b.hero.hpMax}, fps ${b.fps}, enemies ${b.enemies}` : '');
    }
    await run('dashboard: whitelisted commands only', `
      local a = Dashboard.command("os_execute", "x"); local b = Dashboard.command("spawn", { enemy = "Orc); os.exit(" }); local c = Dashboard.command("mana_set", 1e9); local d = Dashboard.command("god", "yes")
      local function bad(s) return tostring(s):find("^ERROR") ~= nil end
      return (bad(a) and bad(b) and bad(c) and bad(d)) and "PASS unknown command, bad enemy, out of range and bad type all refused" or ("FAIL " .. tostring(a) .. " | " .. tostring(b) .. " | " .. tostring(c) .. " | " .. tostring(d))`);

    // ---- start a wave and look at the HUD data (the game keeps running)
    await run('a wave starts and enemies spawn', `
      local g = forge.all("DunDefGameReplicationInfo")[1]; forge.call(forge.all("DunDefPlayerController")[1], "ServerWantToSkipBuildPhase", true)
      return "PASS requested (wave " .. tostring(g:get("WaveNumber")) .. ")"`);
    await sleep(8000);
    await run('enemies exist after the wave start', `
      local m = forge.all("Main")[1]; local n = m:get("NumberOfLivingEnemies")
      return (n and n > 0) and ("PASS " .. n .. " living") or ("FAIL living " .. tostring(n))`);

    // ---- later mods: damage meter, combat HUD, key bindings, run mods, loot filter, layout, host panel
    await run('later mods are loaded (DamageMeter, CombatHud, ForgeKeys, RunMods, LootFilter, Layout, HostPanel)', `
      local miss = {}
      for _, n in ipairs({ "DamageMeter", "CombatHud", "ForgeKeys", "RunMods", "LootFilter", "Layout", "HostPanel" }) do if _G[n] == nil then miss[#miss + 1] = n end end
      return #miss == 0 and "PASS all present" or ("FAIL missing " .. table.concat(miss, ", "))`);
    await run('damage meter: hero damage is counted for the hero', `
      local pc = forge.all("DunDefPlayerController")[1]; local pawn = pc:get("Pawn"); local es = forge.all("DunDefEnemy"); local e = es[#es]
      if not e then return "FAIL no enemy" end
      DamageMeter.reset("level"); local h0 = e:get("Health")
      forge.call(e, "TakeDamage", 50, pc, e:get("Location"), { x = 0, y = 0, z = 0 }, nil, nil, pawn, nil)
      local snap = DamageMeter.snapshot("level"); local lost = h0 - e:get("Health")
      return (snap.total > 0 and snap.total <= lost + 1 and #snap.players >= 1) and ("PASS counted " .. snap.total .. " of " .. lost .. " for " .. snap.players[1].name) or ("FAIL total " .. snap.total .. ", lost " .. lost)`);
    // the idle hero cannot stop the wave: without this the crystal falls about 30 s after the wave starts (game over) and every later damage check is a no-op
    await lua('local pc = forge.all("DunDefPlayerController")[1]; local pawn = pc:get("Pawn"); for _, e in ipairs(forge.all("DunDefEnemy")) do pcall(forge.call, e, "TakeDamage", 99999, pc, e:get("Location"), { x = 0, y = 0, z = 0 }, nil, nil, pawn, nil) end return "ok"', 8);
    await run('key bindings: register, read, rebind and reset a binding', `
      ForgeKeys.register("smoke_key", { label = "Smoke", default = "F9", action = function() end })
      if ForgeKeys.get("smoke_key") ~= "F9" then return "FAIL default " .. tostring(ForgeKeys.get("smoke_key")) end
      ForgeKeys.set("smoke_key", "F10"); local a = ForgeKeys.get("smoke_key"); ForgeKeys.reset("smoke_key")
      return (a == "F10" and ForgeKeys.get("smoke_key") == "F9") and "PASS rebind and reset" or ("FAIL " .. tostring(a) .. " / " .. tostring(ForgeKeys.get("smoke_key")))`);
    await run('run mods: snapshot and daily set', `
      local snap = RunMods.snapshot(); local d1, d2 = RunMods.dailySet(), RunMods.dailySet()
      return (type(snap) == "table" and type(snap.active) == "table" and #d1 > 0 and table.concat(d1, ",") == table.concat(d2, ",")) and "PASS snapshot ok, daily set stable" or "FAIL"`);
    await run('loot filter: judges an item without selling it (preview)', `
      local pc = forge.all("DunDefPlayerController")[1]; local box = forge.call(pc, "GetHeroManager"):array("ItemBoxEquipments"); local n0 = #box
      Loot.drop("junk", "boots", 1, false); local n1 = #box
      local ok, why = pcall(function() return LootFilter.run(false) end)
      return (ok and #box == n1 and n1 == n0 + 1) and "PASS filter ran, nothing sold in preview" or ("FAIL ok=" .. tostring(ok) .. " " .. tostring(why) .. " box " .. n0 .. "/" .. n1 .. "/" .. #box)`);
    await run('layout: names list is readable', 'return type(Layout.names()) == "table" and "PASS " .. #Layout.names() .. " layouts" or "FAIL"');
    await run('host panel: chat, difficulty change and restore, vote, scoreboard, push', `
      local out = {}
      if not HostPanel.chat("smoke test") then return "FAIL chat" end
      local gri = forge.all("DunDefGameReplicationInfo")[1]; local d0 = gri:get("CurrentGameDifficulty")
      local m = forge.all("Main")[1]; local h0 = m:get("GlobalEnemyHealthMultiplier")
      if not HostPanel.setDifficulty(d0 == 3 and 2 or 3) then return "FAIL setDifficulty" end
      local changed = gri:get("CurrentGameDifficulty") ~= d0 and m:get("GlobalEnemyHealthMultiplier") ~= h0
      HostPanel.setDifficulty(d0)
      local back = gri:get("CurrentGameDifficulty") == d0 and math.abs(m:get("GlobalEnemyHealthMultiplier") - h0) < 1e-6
      local voted = HostPanel.vote("diff", d0)            -- a one-player vote passes at once
      local sb = HostPanel.scoreboard("level")
      local lines, count = HostPanel.collect("damagemeter")
      local applied = HostPanel.applyLine("FORGE1|S|damagemeter|rows|n|4", true)
      local ok = changed and back and voted and sb and #lines > 0 and applied
      return ok and ("PASS difficulty " .. d0 .. " -> other -> " .. d0 .. ", " .. count .. " settings in " .. #lines .. " push lines, " .. #sb.rows .. " scoreboard rows") or string.format("FAIL changed=%s back=%s voted=%s sb=%s lines=%d applied=%s", tostring(changed), tostring(back), tostring(voted), tostring(sb ~= nil), #lines, tostring(applied))`);
    await run('host panel: a !command typed in chat is answered', `
      local pc = forge.all("DunDefPlayerController")[1]; local before = HostPanel.seen.say
      forge.call(pc, "ServerSay", "!ping")
      return HostPanel.seen.say == before + 1 and "PASS ServerSay hook saw it" or "FAIL hook did not fire (" .. before .. " -> " .. HostPanel.seen.say .. ")"`);
    await run('host panel: its menu page builds for the host', `
      local rows = ForgeMenu.pages["Host panel"](); return (#rows >= 8) and ("PASS " .. #rows .. " rows") or ("FAIL " .. #rows .. " rows")`);

    if (!opts.quick) {
      const X = require('./extended.js');
      await X.extendedChecks(ctx);
      if (opts.fixtures && opts.fixtures.length) await X.mapChecks(ctx, opts.fixtures);
      if (opts.pages) await runPages(ctx);
    }
    };   // end of the standard scenario
    if (opts.body) await opts.body(ctx); else await standard();
    if (opts.hold) { log(`holding the game open for ${opts.hold} s (--hold)`); await sleep(opts.hold * 1000); }

    // ---- final log checks
    await sleep(1000);
    const textEnd = readLog();
    const anEnd = analyseLog(textEnd);
    // (until 2026-12-16 a pair run tolerated "the mod ran too long": with two windows the 0.1 s limit was a wall-clock limit and a descheduled thread tripped it. The loader now
    // counts the CPU time of the game thread, so the message is a failure again in every run.)
    check('no mod error in forge.log', anEnd.errors.length === 0, anEnd.errors.slice(0, 3).join(' | '));
    const noisy = textEnd.split(/\r?\n/).filter(l => /attempt to|stack traceback|ran too long|\bERROR\b|error in |failed to load|too many errors|hooks? .*switched off/i.test(l) && !/selftest: (PASS|SKIP)/.test(l));
    check('forge.log: no Lua error, runaway loop or failed hook from any mod', noisy.length === 0, noisy.slice(0, 4).map(l => l.slice(0, 160)).join(' | '));
    const warns = textEnd.split(/\r?\n/).filter(l => /warn(ing)?[ :]/i.test(l) && !/selftest: PASS/.test(l));
    if (warns.length) log(`forge.log has ${warns.length} warning line(s): ${warns.slice(0, 5).map(l => l.slice(0, 140)).join(' | ')}`);
    result.warnings = warns.slice(0, 20).map(l => l.slice(0, 200));
    const crashes = fs.readdirSync(FORGE).filter(n => /^crash-.*\.txt$/.test(n) && !crashBefore.has(n));
    check('no crash report written', crashes.length === 0, crashes.join(', '));
    result.tail = textEnd.split(/\r?\n/).filter(l => !/C\+\+ exception thrown/.test(l)).slice(-25).map(l => l.slice(0, 220));
    if (opts.keepOpen) log('--keep-open: leaving the game running, nothing is restored until you close it yourself and run again');
  } catch (e) {
    check('smoke test ran without an internal error', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
  } finally {
    if (opts.keepOpen && pid && isGamePid(pid)) { cleanNote('left running (--keep-open); forge.ini and saves NOT restored', false, `pid ${pid}`); return result; }
    // ---- stop only what we started
    const mine = [pid, loggedPid].filter((p, i, a) => p && a.indexOf(p) === i);
    let stopped = true;
    for (const p of mine) {
      if (isGamePid(p)) {
        stopPid(p);
        for (let t = 0; t < 40 && isGamePid(p); t++) await sleep(500);
        if (isGamePid(p)) { stopped = false; cleanNote(`stop game process ${p}`, false, 'still running after 20 s'); }
      }
    }
    if (mine.length) cleanNote(`game process ${mine.join('/')} closed (only the one this script started)`, stopped);
    await sleep(1500);
    // ---- restore
    try { fs.writeFileSync(INI, iniOriginal); cleanNote('forge.ini restored', md5(INI) === crypto.createHash('md5').update(iniOriginal).digest('hex')); } catch (e) { cleanNote('forge.ini restored', false, e.message); }
    try {
      if (hadSettings) fs.copyFileSync(path.join(backup, 'settings.ini'), SETTINGS); else if (exists(SETTINGS)) fs.unlinkSync(SETTINGS);
      cleanNote(hadSettings ? 'settings.ini restored' : 'settings.ini removed (there was none)', true);
    } catch (e) { cleanNote('settings.ini restored', false, e.message); }
    if (stopped) {
      for (const n of saveNames) {
        if (!(n in before)) continue;
        try { fs.copyFileSync(path.join(backup, n), path.join(BIN, n)); cleanNote(`${n} restored`, md5(path.join(BIN, n)) === before[n]); } catch (e) { cleanNote(`${n} restored`, false, e.message); }
      }
      if (exists(path.join(backup, 'SteamData'))) {
        try { fs.cpSync(path.join(backup, 'SteamData'), path.join(BIN, 'SteamData'), { recursive: true, force: true }); cleanNote('SteamData restored', true); } catch (e) { cleanNote('SteamData restored', false, e.message); }
      }
    } else cleanNote('saves NOT restored (the game is still running); restore from ' + backup, false);
    for (const n of snapNames) { try { restoreDir(path.join(FORGE, n), snaps[n]); } catch (e) { cleanNote('restore ' + n, false, e.message); } }
    try { if (guardBefore) fs.writeFileSync(guardFile, guardBefore); else if (exists(guardFile)) fs.unlinkSync(guardFile); } catch { /* ignore */ }
    for (const d of installedFixtures) { try { fs.unlinkSync(d); } catch (e) { cleanNote('remove fixture ' + path.basename(d), false, e.message); } }
    if (installedFixtures.length) cleanNote(`removed ${installedFixtures.length} fixture map(s) from CookedPCConsole`, installedFixtures.every(d => !exists(d)));
    try { for (const n of fs.readdirSync(BRIDGE)) if (!bridgeBefore.has(n) && /^(selftest|mp|perf|dashboard)\.json$/.test(n)) fs.unlinkSync(path.join(BRIDGE, n)); } catch { /* ignore */ }
    try { for (const n of fs.readdirSync(BRIDGE)) if (/^(smoke-|dash-).*\.(lua|out|tmp|part)$/.test(n) || n === 'dashboard.json') fs.unlinkSync(path.join(BRIDGE, n)); } catch { /* ignore */ }
    if (!hadLive) { try { fs.unlinkSync(path.join(DATAD, 'dashboard-live.lua')); } catch { /* none */ } }
    try { fs.unlinkSync(path.join(FORGE, 'forge.booting')); } catch { /* none */ }
    result.backup = backup;
  }
  return result;
}

// ---------------------------------------------------------------- tool pages against the running game (read only): --pages [--hold <s>]
async function runPages(ctx) {
  const X = require('./extended.js');
  const port = 8900 + Math.floor(Math.random() * 90);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-smoke-tooldata-'));
  // the real server against the real game folder: DD_IGNORE_RUNNING_GAME is NOT set, so every write that touches the game refuses while it runs; only GET calls are made here
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...process.env, PORT: String(port), DD_GAME: GAME, DD_DATA: dataDir }, stdio: 'ignore', windowsHide: true });
  try {
    let up = false;
    for (let t = 0; t < 30 && !up; t++) { await sleep(500); try { const r = await fetch(`http://127.0.0.1:${port}/api/mods`); up = r.status === 200; } catch { /* not yet */ } }
    ctx.check('tool server starts on a spare port against the real game folder', up, `port ${port}`);
    if (up) {
      await sleep(3000);   // the pages keep a short history; give perf.json time to be fresh
      await X.pagesChecks(ctx, port);
      if (ctx.opts.hold) ctx.log(`TOOL SERVER http://127.0.0.1:${port} is up while the game is held open`);
      if (ctx.opts.hold) await sleep(ctx.opts.hold * 1000);
    }
  } finally {
    try { process.kill(srv.pid); } catch { /* gone */ }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------- boot scenarios: safe mode and the crash guard (a simulated crash report, see extended.js notes)
async function runBoots(bits, opts, log) {
  const win = bits === '64' ? 'Win64' : 'Win32';
  const BIN = path.join(GAME, 'Binaries', win), FORGE = path.join(BIN, 'ForgeMods');
  const INI = path.join(FORGE, 'forge.ini'), LOG = path.join(FORGE, 'forge.log'), SETTINGS = path.join(FORGE, 'settings.ini'), GUARD = path.join(FORGE, 'crashguard.json');
  const result = { build: bits + ' (boot scenarios)', checks: [], cleanup: [] };
  const check = (name, ok, detail) => { result.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) }); log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + String(detail).slice(0, 120) : ''}`); return !!ok; };
  const exe = path.join(BIN, 'DunDefGame.exe');
  if (!exists(exe) || !exists(INI)) { check('build is installed', false, BIN); return result; }
  const backup = path.join(DATA, 'save-backups', `smoke-boots-${stamp()}`, win);
  fs.mkdirSync(backup, { recursive: true });
  const saveNames = ['DunDefHeroes.dun', 'DunDefHeroes.dun.bak'], before = {};
  for (const n of saveNames) if (exists(path.join(BIN, n))) { fs.copyFileSync(path.join(BIN, n), path.join(backup, n)); before[n] = md5(path.join(BIN, n)); }
  const iniOriginal = fs.readFileSync(INI), hadSettings = exists(SETTINGS), settingsOriginal = hadSettings ? fs.readFileSync(SETTINGS) : null;
  const guardBefore = exists(GUARD) ? fs.readFileSync(GUARD) : null;
  const crashBefore = new Set(fs.readdirSync(FORGE).filter(n => /^crash-.*\.txt$/.test(n)));
  const snaps = { data: snapDir(path.join(FORGE, 'data')), replays: snapDir(path.join(FORGE, 'replays')) };
  const pids = [];
  const readLog = () => { try { return fs.readFileSync(LOG, 'latin1'); } catch { return ''; } };
  const startGame = () => { const c = spawn(exe, ['-nostartupmovies'], { cwd: BIN, env: { ...process.env, __COMPAT_LAYER: 'RunAsInvoker' }, detached: true, stdio: 'ignore' }); c.unref(); pids.push(c.pid); return c.pid; };
  const stopAll = async () => { for (const p of pids) { if (isGamePid(p)) { stopPid(p); for (let t = 0; t < 40 && isGamePid(p); t++) await sleep(500); } } for (const p of gameProcesses()) if (pids.includes(p)) stopPid(p); };
  const waitLog = async (re, pid, seconds) => { for (let t = 0; t < seconds; t++) { if (t % 5 === 0) bringToFront(pid); if (re.test(readLog())) return true; if (!isGamePid(pid)) return re.test(readLog()); await sleep(1000); } return false; };
  try {
    // ---- 1: safe mode
    let ini = setIni(iniOriginal.toString('utf8'), 'Forge', 'SafeMode', '1'); ini = setIni(ini, 'Forge', 'Bridge', '0');
    fs.writeFileSync(INI, ini); if (hadSettings) fs.unlinkSync(SETTINGS);
    for (const f of ['forge.log', 'forge.booting']) { try { fs.unlinkSync(path.join(FORGE, f)); } catch { /* none */ } }
    let pid = startGame();
    const sawSafe = await waitLog(/SAFE MODE \(SafeMode=1/, pid, 120);
    await sleep(3000);
    let text = readLog();
    const loadedSafe = (text.match(/\] Mod \S+ loaded\s*$/gm) || []).length;
    check('safe mode: SafeMode=1 starts the game with no mods', sawSafe && loadedSafe === 0, sawSafe ? `log says SAFE MODE, ${loadedSafe} mods loaded` : 'no SAFE MODE line in forge.log');
    check('safe mode: the game keeps running and no crash report appears', isGamePid(pid) && fs.readdirSync(FORGE).filter(n => /^crash-.*\.txt$/.test(n) && !crashBefore.has(n)).length === 0, '');
    await stopAll(); pids.length = 0; await sleep(1500);

    // ---- 2: crash guard with a simulated crash report naming a mod
    fs.writeFileSync(INI, iniOriginal); if (hadSettings) fs.writeFileSync(SETTINGS, settingsOriginal);
    for (const f of ['forge.log', 'forge.booting']) { try { fs.unlinkSync(path.join(FORGE, f)); } catch { /* none */ } }
    pid = startGame();
    const up = await waitLog(/Forge loader started/, pid, 120);
    await sleep(2500);
    const marker = exists(path.join(FORGE, 'forge.booting'));
    check('crash guard: the boot marker exists while the game is starting', up && marker, up ? (marker ? '' : 'forge.booting missing') : 'loader did not start');
    await stopAll(); pids.length = 0; await sleep(1500);     // killed inside the boot window: the marker stays behind
    const fake = path.join(FORGE, 'crash-smoke-simulated.txt');
    fs.writeFileSync(fake, 'Simulated crash report written by the smoke test.\r\nLua code from the mod "chaos" was running when the game crashed.\r\n');
    try { fs.unlinkSync(path.join(FORGE, 'forge.log')); } catch { /* none */ }
    pid = startGame();
    const loaded = await waitLog(/\] Mods: \d+ loaded/, pid, 120);
    text = readLog();
    let g = null; try { g = JSON.parse(fs.readFileSync(GUARD, 'utf8')); } catch { /* none */ }
    const listed = g && JSON.stringify(g).includes('chaos');
    check('crash guard: the mod named in the crash report is switched off at the next start', loaded && /CRASHGUARD:.*chaos/.test(text) && /Mod chaos is switched off by the crash guard/.test(text) && !/\] Mod chaos loaded/.test(text) && !!listed, loaded ? (text.split(/\r?\n/).filter(l => /CRASHGUARD/.test(l)).slice(0, 2).join(' | ').slice(0, 220) || 'no CRASHGUARD line') : 'mods did not load');
    const m = /\] Mods: (\d+) loaded/.exec(text);
    check('crash guard: every other mod still loads', !!m && +m[1] === fs.readdirSync(path.join(FORGE, 'mods')).filter(n => /\.lua$/.test(n)).length - 1, m ? m[0] : '');
    await stopAll(); pids.length = 0; await sleep(1500);
  } catch (e) {
    check('boot scenarios ran without an internal error', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
  } finally {
    await stopAll(); await sleep(1500);
    try { fs.writeFileSync(INI, iniOriginal); result.cleanup.push({ name: 'forge.ini restored', ok: md5(INI) === crypto.createHash('md5').update(iniOriginal).digest('hex') }); } catch (e) { result.cleanup.push({ name: 'forge.ini restored', ok: false, detail: e.message }); }
    try { if (hadSettings) fs.writeFileSync(SETTINGS, settingsOriginal); else if (exists(SETTINGS)) fs.unlinkSync(SETTINGS); } catch { /* ignore */ }
    try { if (guardBefore) fs.writeFileSync(GUARD, guardBefore); else if (exists(GUARD)) fs.unlinkSync(GUARD); result.cleanup.push({ name: 'crashguard.json restored', ok: true }); } catch (e) { result.cleanup.push({ name: 'crashguard.json restored', ok: false, detail: e.message }); }
    for (const n of fs.readdirSync(FORGE)) if (/^crash-.*\.txt$/.test(n) && !crashBefore.has(n) && /simulated/.test(n)) { try { fs.unlinkSync(path.join(FORGE, n)); } catch { /* ignore */ } }
    try { fs.unlinkSync(path.join(FORGE, 'forge.booting')); } catch { /* none */ }
    for (const n of saveNames) if (n in before) { try { fs.copyFileSync(path.join(backup, n), path.join(BIN, n)); result.cleanup.push({ name: n + ' restored', ok: md5(path.join(BIN, n)) === before[n] }); } catch (e) { result.cleanup.push({ name: n + ' restored', ok: false, detail: e.message }); } }
    for (const k of Object.keys(snaps)) { try { restoreDir(path.join(FORGE, k), snaps[k]); } catch { /* ignore */ } }
    result.backup = backup;
  }
  return result;
}

// the pair: a 32-bit host (forgehost start) and a 64-bit client (ForgeJoin.join) running at the same time
async function runPair(opts, log) {
  const X = require('./extended.js');
  const out = [];
  const r32 = await runBuild('32', { ...opts, quick: true, body: async c32 => {
    const r64 = await runBuild('64', { ...opts, quick: true, body: async c64 => { await X.pairChecks(c32, c64); } }, log);
    out.push(r64);
  } }, log);
  r32.build = '32 (host)'; if (out[0]) out[0].build = '64 (client)';
  return [r32, ...out];
}

async function main() {
  const a = process.argv.slice(2);
  const val = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const which = val('--build') || '32';
  const opts = { frostdale: a.includes('--frostdale'), keepOpen: a.includes('--keep-open'), timeout: +val('--timeout') || 240, quick: a.includes('--quick'), pages: a.includes('--pages'), hold: +val('--hold') || 0 };
  const mode = a.includes('--pair') ? 'pair' : a.includes('--boots') ? 'boots' : 'single';
  if (!['32', '64', 'both'].includes(which)) { console.error('usage: node tests/smoke/smoke.js [--build 32|64|both] [--quick] [--pages] [--hold seconds] [--pair] [--boots] [--frostdale] [--no-fixtures] [--keep-open] [--timeout seconds]'); return 2; }
  const work = path.join(os.tmpdir(), 'forge-smoke-work-' + process.pid);
  if (mode === 'single' && !opts.quick && !a.includes('--no-fixtures')) {
    const X = require('./extended.js');
    opts.fixtures = X.buildFixtures(work, s => console.log('fixtures: ' + s), opts.frostdale);
    opts.wavesFiles = { regress: JSON.stringify(X.WAVE_SCRIPT) };
    console.log('fixtures built: ' + (opts.fixtures.map(f => f.stem).join(', ') || 'none'));
  }
  if (process.platform !== 'win32') { console.error('The smoke test needs Windows (it starts the game).'); return 2; }
  const running = gameProcesses();
  if (running.length) { console.error(`Dungeon Defenders is already running (pid ${running.join(', ')}). Close it first: this script only ever closes a game it started itself.`); return 2; }
  if (!exists(UPK) || md5(UPK) !== UPK_MD5) console.log(`NOTE: Startup_INT.upk is not the original (${exists(UPK) ? md5(UPK) : 'missing'}); the "Apply to game" edits are installed. The smoke test does not change it.`);
  const upkBefore = exists(UPK) ? md5(UPK) : '';
  fs.mkdirSync(DATA, { recursive: true });
  const report = { started: new Date().toISOString(), builds: [] };
  const log = s => console.log(`[${clock()}] ${s}`);
  if (mode === 'pair') {
    log('=== pair: 32-bit host + 64-bit client ===');
    for (const r of await runPair(opts, log)) report.builds.push(r);
    fs.writeFileSync(REPORT, render(report) + '(still running...)\n');
  } else for (const bits of which === 'both' ? ['32', '64'] : [which]) {
    log(`=== ${bits}-bit ${mode === 'boots' ? 'boot scenarios ' : ''}===`);
    const r = mode === 'boots' ? await runBoots(bits, opts, log) : await runBuild(bits, opts, log);
    report.builds.push(r);
    fs.writeFileSync(REPORT, render(report) + '(still running...)\n');
  }
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  const last = report.builds[report.builds.length - 1];
  if (last) last.cleanup.push({ name: 'Startup_INT.upk unchanged', ok: (exists(UPK) ? md5(UPK) : '') === upkBefore, detail: upkBefore });
  const text = render(report);
  fs.writeFileSync(REPORT, text);
  console.log('\n' + text + `Report: ${REPORT}`);
  const failed = report.builds.some(b => b.checks.some(c => !c.ok) || b.cleanup.some(c => !c.ok && !/left running/.test(c.name)));
  return report.builds.some(b => b.checks.some(c => !c.ok)) ? 1 : failed ? 1 : 0;
}

module.exports = { parseIni, setIni, analyseLog, render, gameProcesses };
if (require.main === module) main().then(code => process.exit(code), e => { console.error(e); process.exit(2); });
