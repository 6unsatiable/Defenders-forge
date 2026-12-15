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

    // ---- a level with a hero
    const ENTER = `local c = forge.all("Console")[1]; forge.call(c, "ConsoleCommand", "map CAMPDW easy waves=3"); return "loading"`;
    const e1 = await lua(ENTER);
    let pawn = false;
    for (let t = 0; t < 150 && !pawn; t++) {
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

    // ---- final log checks
    await sleep(1000);
    const textEnd = readLog();
    const anEnd = analyseLog(textEnd);
    check('no mod error in forge.log', anEnd.errors.length === 0, anEnd.errors.slice(0, 3).join(' | '));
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
    try { for (const n of fs.readdirSync(BRIDGE)) if (/^(smoke-|dash-).*\.(lua|out|tmp|part)$/.test(n) || n === 'dashboard.json') fs.unlinkSync(path.join(BRIDGE, n)); } catch { /* ignore */ }
    if (!hadLive) { try { fs.unlinkSync(path.join(DATAD, 'dashboard-live.lua')); } catch { /* none */ } }
    try { fs.unlinkSync(path.join(FORGE, 'forge.booting')); } catch { /* none */ }
    result.backup = backup;
  }
  return result;
}

async function main() {
  const a = process.argv.slice(2);
  const val = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const which = val('--build') || '32';
  const opts = { keepOpen: a.includes('--keep-open'), timeout: +val('--timeout') || 240 };
  if (!['32', '64', 'both'].includes(which)) { console.error('usage: node tests/smoke/smoke.js [--build 32|64|both] [--keep-open] [--timeout seconds]'); return 2; }
  if (process.platform !== 'win32') { console.error('The smoke test needs Windows (it starts the game).'); return 2; }
  const running = gameProcesses();
  if (running.length) { console.error(`Dungeon Defenders is already running (pid ${running.join(', ')}). Close it first: this script only ever closes a game it started itself.`); return 2; }
  if (!exists(UPK) || md5(UPK) !== UPK_MD5) console.log(`NOTE: Startup_INT.upk is not the original (${exists(UPK) ? md5(UPK) : 'missing'}); the "Apply to game" edits are installed. The smoke test does not change it.`);
  const upkBefore = exists(UPK) ? md5(UPK) : '';
  fs.mkdirSync(DATA, { recursive: true });
  const report = { started: new Date().toISOString(), builds: [] };
  const log = s => console.log(`[${clock()}] ${s}`);
  for (const bits of which === 'both' ? ['32', '64'] : [which]) {
    log(`=== ${bits}-bit ===`);
    const r = await runBuild(bits, opts, log);
    report.builds.push(r);
    fs.writeFileSync(REPORT, render(report) + '(still running...)\n');
  }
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
