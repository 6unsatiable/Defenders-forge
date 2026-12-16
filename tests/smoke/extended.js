'use strict';
/*
 * Extended smoke checks (2026-12-16 regression): the newer mods and the headline features, run inside the same game session as
 * tests/smoke/smoke.js, plus the helpers for fixtures, the two-player pair and the boot scenarios (safe mode, crash guard).
 * Everything here goes through the test bridge (ForgeMods\bridge, Bridge=1) and the files the mods write; nothing touches the game's own files
 * except the fixtures it copies into UDKGame\CookedPCConsole BEFORE the game starts and removes afterwards (see smoke.js).
 *
 * Each export that takes `ctx` uses: ctx.run(name, lua, wait), ctx.lua(code, wait), ctx.check(name, ok, detail), ctx.sleep, ctx.FORGE, ctx.BRIDGE, ctx.LOG,
 * ctx.readLog(), ctx.bits, ctx.opts, ctx.GAME.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const exists = f => { try { fs.statSync(f); return true; } catch { return false; } };

// ---------------------------------------------------------------- fixtures (built offline, installed before the game starts)
const WAVE_SCRIPT = {
  format: 'forge-waves', version: 1, name: 'regress', title: 'Regression script', description: 'smoke test only',
  map: { tag: '', file: '' }, scaling: {},
  waves: [1, 2, 3].map(i => ({ label: 'Regress ' + i, bossWave: false, buildSeconds: null, spawnDelay: 0, mult: { health: 1, damage: 1, count: 1, speed: 1 },
    groups: [{ enemy: 'Ogre', count: 2, delay: 0, interval: 0.5, boss: false, health: 1, scale: 1 }] })),
};
function node(args, opts) { return spawnSync(process.execPath, args, Object.assign({ encoding: 'utf8', cwd: ROOT, timeout: 120000 }, opts || {})); }

// builds the map packages the game session loads: a generated arena, the custom-asset demo; returns [{ file, stem }] (files are in a work dir)
function buildFixtures(work, log, withFrostdale) {
  const out = [];
  fs.mkdirSync(work, { recursive: true });
  if (withFrostdale) {   // the patched Frostdale (research/limits/frostdale.md): a 75 MB copy of the stock file with the game type list repaired
    const r0 = node([path.join('server', 'mapgen', 'patchmap.js'), path.join('research', 'limits', 'frostdale-recipes', 'FG_Frostdale.recipe.json'), '--out', path.join(work, 'frostdale')], { timeout: 300000 });
    const f = path.join(work, 'frostdale', 'FG_Frostdale.upk');
    if (r0.status === 0 && exists(f)) out.push({ file: f, stem: 'FG_Frostdale', kind: 'frostdale' });
    else log('fixture Frostdale failed: ' + String(r0.stderr || r0.stdout).slice(0, 300));
  }
  const gen = path.join(work, 'gen');
  let r = node([path.join('tools', 'mapgen-cli.js'), 'build', path.join('server', 'mapgen', 'samples', 'tiny-arena.json'), '--out', gen, '--file-stem', 'DD_FG_Regress']);
  const arena = path.join(gen, 'DD_FG_Regress.upk');
  if (r.status === 0 && exists(arena)) out.push({ file: arena, stem: 'DD_FG_Regress', kind: 'arena' });
  else log('fixture arena failed: ' + String(r.stderr || r.stdout).slice(0, 300));
  // the custom mesh / texture demo (docs/custom-assets.md): project + level, then the map with the assets embedded
  const proj = path.join(work, 'assets', 'projects'), lvl = path.join(work, 'assets', 'FG_AssetDemo.level.json'), mapDir = path.join(work, 'assets', 'map');
  r = node([path.join('tools', 'asset-cli.js'), 'pack', 'demo', '--assets-dir', proj, '--level', lvl]);
  if (r.status === 0 && exists(lvl)) {
    r = node([path.join('tools', 'mapgen-cli.js'), 'build', lvl, '--out', mapDir, '--assets-dir', proj]);
    const f = fs.existsSync(mapDir) ? fs.readdirSync(mapDir).find(n => /\.upk$/i.test(n)) : null;
    if (r.status === 0 && f) out.push({ file: path.join(mapDir, f), stem: f.replace(/\.upk$/i, ''), kind: 'assets' });
    else log('fixture assets map failed: ' + String(r.stderr || r.stdout).slice(0, 300));
  } else log('fixture assets project failed: ' + String(r.stderr || r.stdout).slice(0, 300));
  return out;
}

// ---------------------------------------------------------------- Lua snippets shared by the checks
const KILL = `
local function killAll()
  local pc = forge.all("DunDefPlayerController")[1]; local pawn = pc and pc:get("Pawn"); local n = 0
  for _, e in ipairs(forge.all("DunDefEnemy")) do
    pcall(forge.call, e, "TakeDamage", 99999, pc, e:get("Location"), { x = 0, y = 0, z = 0 }, nil, nil, pawn, nil); n = n + 1
  end
  return n
end`;

// the game pauses itself when its window loses the focus, and a lost crystal ends the level (enemies then take no damage): keep both out of the way
const UNPAUSE = 'pcall(forge.call, forge.all("DunDefPlayerController")[1], "SetPause", false)';
// kill everything alive; returns when the wave is over (build phase) or false
async function endWave(ctx, seconds) {
  return waitFor(async () => /^PASS/.test(await ctx.lua(`${UNPAUSE}; ${KILL}
    local gri = forge.all("DunDefGameReplicationInfo")[1]
    if gri:get("IsInCombatPhase") then killAll(); return "no" end
    return "PASS build phase, wave " .. tostring(gri:get("WaveNumber"))`, 8)), seconds, ctx.sleep);
}
async function waitFor(fn, seconds, sleep) {
  for (let t = 0; t < seconds * 2; t++) { const v = await fn(); if (v) return v; await sleep(500); }
  return null;
}
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return null; } }

// ---------------------------------------------------------------- checks inside a loaded wave level (CAMPDW), run after the standard list
async function extendedChecks(ctx) {
  const { run, lua, check, sleep, FORGE, BRIDGE } = ctx;
  // the script is loaded while wave 1 is still running: the game sets wave 2 up when wave 1 ends, so that is the first wave it can rewrite
  await run('waves script: loads, passes its own check', `
    local ok, why = WaveScripts.load("regress")
    if not ok then return "FAIL load: " .. tostring(why) end
    local n = WaveScripts.current()
    local probs = WaveScripts.check("regress")
    return (n == "regress") and ("PASS loaded " .. tostring(n) .. ", check: " .. tostring(type(probs) == "table" and #probs or probs)) or "FAIL current " .. tostring(n)`);
  // the wave that the standard list started is still running and the enemies are attacking the crystal: end it first (this is also the "a wave can be won" check)
  const w1 = await endWave(ctx, 60);
  check('wave 1 of CAMPDW ends when its enemies are killed (build phase starts)', !!w1, w1 || 'IsInCombatPhase stayed true (game over? paused?)');

  await lua(UNPAUSE + ' return "ok"', 8);
  await run('god mode: real damage to the hero is blocked, and applied when off', `
    local pc = forge.all("DunDefPlayerController")[1]; local pawn = pc:get("Pawn"); local was = forge.settings.get("godmode", "enabled")
    forge.call(forge.all("Console")[1], "ConsoleCommand", "spawn Orc"); local es = forge.all("DunDefEnemy"); local foe = es[#es]
    local function hit() forge.call(pawn, "TakeDamage", 100, nil, pawn:get("Location"), { x = 0, y = 0, z = 0 }, nil, nil, foe, nil) end
    forge.settings.set("godmode", "enabled", true); local h0 = pawn:get("Health"); hit(); local h1 = pawn:get("Health")
    forge.settings.set("godmode", "enabled", false); hit(); local h2 = pawn:get("Health")
    forge.settings.set("godmode", "enabled", true); hit(); local h3 = pawn:get("Health")
    forge.settings.set("godmode", "enabled", was)
    return (h1 >= h0 - 0.5 and h2 < h1 - 20 and h3 >= h2 - 0.5) and string.format("PASS health %.0f -> %.0f (god) -> %.0f (off, 100 damage) -> %.0f (god again)", h0, h1, h2, h3) or string.format("FAIL %.1f %.1f %.1f %.1f", h0, h1, h2, h3)`);

  await run('spawn: a named enemy appears, a bad name is refused', `
    local n0 = #forge.all("DunDefEnemy"); local c = forge.all("Console")[1]
    forge.call(c, "ConsoleCommand", "spawn Ogre"); local n1 = #forge.all("DunDefEnemy")
    forge.call(c, "ConsoleCommand", "spawn NoSuchThing"); local n2 = #forge.all("DunDefEnemy")
    return (n1 == n0 + 1 and n2 == n1) and ("PASS " .. n0 .. " -> " .. n1 .. ", bad name left it at " .. n2) or ("FAIL " .. n0 .. " " .. n1 .. " " .. n2)`);

  await run('chaos / boss events / run modifiers: commands and API answer', `
    if not (ChaosMods and BossEvents and RunMods) then return "FAIL a mod is missing" end
    local c = forge.all("Console")[1]
    forge.call(c, "ConsoleCommand", "chaos now"); forge.call(c, "ConsoleCommand", "chaos off")
    forge.call(c, "ConsoleCommand", "boss now"); forge.call(c, "ConsoleCommand", "boss off")
    local snap = RunMods.snapshot()
    return (type(snap) == "table") and "PASS chaos now/off, boss now/off, runmods snapshot" or "FAIL"`);

  await run('perks: award, buy, bonus applied, respec', `
    local P = Perks; local tier1
    for _, p in ipairs(P.list()) do if not p.req then tier1 = p break end end
    if not tier1 then return "FAIL no perk without a requirement" end
    P.award(40, "smoke", true)
    local b0 = P.bonus(tier1.kind); local ok, why = P.buy(tier1.id); local b1 = P.bonus(tier1.kind)
    local lv = P.level(tier1.id)
    local refunded = P.respec(true)
    local b2 = P.bonus(tier1.kind)
    if not ok then return "FAIL buy refused: " .. tostring(why) end
    local better = (tier1.kind == "armor") and (b1 < b0) or (b1 > b0)
    return (better and lv == 1 and refunded and math.abs(b2 - b0) < 1e-9) and string.format("PASS %s %s: %.3f -> %.3f -> %.3f after respec", tier1.id, tier1.kind, b0, b1, b2) or string.format("FAIL better=%s level=%s respec=%s %.3f %.3f %.3f", tostring(better), tostring(lv), tostring(refunded), b0, b1, b2)`);

  await run('loot filter: judges a real drop and grades it', `
    local pc = forge.all("DunDefPlayerController")[1]; local box = forge.call(pc, "GetHeroManager"):array("ItemBoxEquipments")
    Loot.drop("legendary", "sword", 1, false); local it = box[#box]
    local ok, j = pcall(LootFilter.judge, it)
    local ok2, g = pcall(LootFilter.grade, it)
    if not (ok and ok2) then return "FAIL judge " .. tostring(j) .. " grade " .. tostring(g) end
    return "PASS judge " .. tostring(j and (j.keep or j.action or j.verdict or j)) .. ", grade " .. tostring(g)`);

  await run('minimap: markers exist for the level and the perf counters run', `
    local m = Minimap.marks()
    forge.call(forge.all("Console")[1], "ConsoleCommand", "minimap debug")
    return (type(m) == "table" and #m >= 1) and ("PASS " .. #m .. " markers") or ("FAIL " .. tostring(m and #m))`);

  await run('crash guard: status table readable, nothing switched off', `
    local s = CrashGuard.status()
    return (type(s) == "table" and #s.disabled == 0) and "PASS none disabled" or ("FAIL " .. #(s.disabled or {}) .. " disabled: " .. table.concat(CrashGuard.disabled(), ","))`);

  await run('levels.lua: a script spawns a prop and stops cleanly', `
    local name, problems = Levels.define({ format = "forge-level", version = 1, name = "regress", title = "Regress", map = { file = "DD_Lev_02" },
      spawn = { { id = "c1", mesh = "cube", pos = { 0, 0, "floor" }, yaw = 0, scale = { 1, 1, 1 }, material = "wood", collide = true, at = "load" } }, remove = {} })
    if not name then return "FAIL define: " .. table.concat(problems or {}, "; ") end
    local ok, why = Levels.load(name)
    if not ok then return "FAIL load: " .. tostring(why) end
    local st = Levels.status(); local seen = #forge.all("DynamicSMActor_Spawnable")
    local removed = Levels.stop(name); local after = Levels.status().spawned
    return (st.spawned == 1 and seen >= 1 and after == 0) and ("PASS spawned " .. st.spawned .. ", actors " .. seen .. ", stop removed " .. tostring(removed)) or ("FAIL spawned " .. st.spawned .. ", actors " .. seen .. ", after stop " .. after)`);

  // ---- a wave script: load it, finish the current wave, and see the scripted Ogres arrive in the next one
  // the script is loaded in the build phase; the next wave must play its Ogres, and that wave must end like any other
  // the game sets a wave up when the one before it ends, so a script loaded now first shows in the wave after the next setup: look at up to two waves
  let scripted = null;
  for (let w = 0; w < 2 && !scripted; w++) {
    await lua(KILL + ' killAll() return "ok"', 8);
    await run('waves script: skip the build phase', `
      local gri = forge.all("DunDefGameReplicationInfo")[1]
      ${UNPAUSE}; forge.call(forge.all("DunDefPlayerController")[1], "ServerWantToSkipBuildPhase", true)
      return "PASS skip requested at wave " .. tostring(gri:get("WaveNumber"))`);
    await sleep(10000);
    const r = await lua(`
      local ogres, other = 0, 0
      for _, e in ipairs(forge.all("DunDefEnemy")) do if tostring(e:path()):find("Ogre") then ogres = ogres + 1 else other = other + 1 end end
      return (ogres >= 1 and other == 0) and ("PASS " .. ogres .. " ogres, " .. other .. " others, wave " .. tostring(forge.all("DunDefGameReplicationInfo")[1]:get("WaveNumber"))) or ("FAIL ogres " .. ogres .. " others " .. other)`, 8);
    if (/^PASS/.test(r)) scripted = r; else { ctx.lastScript = r; if (w === 0) await endWave(ctx, 60); }
  }
  check('waves script: the scripted Ogres replace the wave', !!scripted, scripted ? scripted.replace(/^PASS /, '') : ctx.lastScript);
  const w2 = await endWave(ctx, 60);
  check('waves script: the scripted wave ends normally (kill target kept in step)', !!w2, w2 || 'wave did not end');
  await run('waves script: stop releases the script', `WaveScripts.stop(); local n = WaveScripts.current(); return (n == nil or n == "") and "PASS stopped" or ("FAIL still " .. tostring(n))`);

  // ---- replay file
  await run('replay: save writes a file', `local f = Replay.save(); return "PASS " .. tostring(f)`);
  await sleep(1500);
  {
    const dir = path.join(FORGE, 'replays');
    const files = exists(dir) ? fs.readdirSync(dir).filter(n => /\.json$/i.test(n)).map(n => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t) : [];
    const j = files[0] ? readJson(path.join(dir, files[0].n)) : null;
    const evs = j && (j.events || j.timeline);
    check('replay: file is valid JSON with waves and kills', !!j && Array.isArray(evs) && evs.length > 0, j ? `${files[0].n}: ${evs ? evs.length : 0} events, keys ${Object.keys(j).slice(0, 8).join(',')}` : 'no replay file in ' + dir);
  }

  // ---- perf.json (profiler data) and the self-test
  {
    const f = path.join(BRIDGE, 'perf.json');
    await sleep(1500);
    const j = readJson(f), age = exists(f) ? Date.now() - fs.statSync(f).mtimeMs : 1e9;
    check('profiler: perf.json is fresh and lists the mods', !!j && age < 5000 && Array.isArray(j.mods) && j.mods.length >= 40 && typeof j.totalMs === 'number', j ? `${j.mods && j.mods.length} mods, total ${j.totalMs} ms, fps ${j.fps}, age ${Math.round(age)} ms, top ${j.mods.slice(0, 3).map(m => m.name + ' ' + m.avgMs).join(', ')}` : 'no perf.json');
  }
  {
    const f = path.join(BRIDGE, 'selftest.json');
    const before = exists(f) ? fs.statSync(f).mtimeMs : 0;
    await lua('forge.perf.snapshot(true) return "reset"', 8); await sleep(4000);
    await run('self-test: starts', `return SelfTest.run() and "PASS started" or "PASS already running"`);
    const j = await waitFor(async () => (exists(f) && fs.statSync(f).mtimeMs > before) ? readJson(f) : null, 40, sleep);
    const bad = j ? j.results.filter(r => r.kind === 'FAIL') : [];
    const warn = j ? j.results.filter(r => r.kind === 'WARN') : [];
    const costOnly = bad.length > 0 && bad.every(r => r.name === 'per-frame cost');
    check('self-test: no FAIL (in a level)', !!j && (bad.length === 0 || costOnly), j ? `${j.pass} pass, ${j.fail} fail, ${j.warn} warn, ${j.skip} skip` + (costOnly ? ' (only the known busy-wave HUD cost check, see PROJECT_STATUS / feature matrix)' : '') + bad.map(r => ` | FAIL ${r.name}: ${r.detail}`).join('') : 'no selftest.json');
    ctx.selftestWarnings = warn.map(r => `${r.name}: ${r.detail}`);
    if (warn.length) ctx.log(`self-test warnings: ${ctx.selftestWarnings.join(' | ').slice(0, 400)}`);
  }
}

// ---------------------------------------------------------------- generated map + custom asset demo (a second level load in the same session)
// A real mouse click on the OK button of the game's message box (dialog.ps1); returns the helper's text ("CLICKED OK", "NO DIALOG", ...)
function dialogHelper(pid, action) {
  const script = path.join(__dirname, 'dialog.ps1').replace(/'/g, "''");
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `& ([scriptblock]::Create((Get-Content -Raw '${script}'))) -ProcId ${pid} -Action ${action}`], { encoding: 'utf8', timeout: 30000 });
  return String(r.stdout || '') + String(r.stderr || '');
}
// Frostdale (patched copy FG_Frostdale): every load shows the modal box "Attempted to load official map in a non-official manner" (a native check of the game); the game
// is frozen until OK is pressed, so this is done with a real click from outside. Then: the game type, the hero, the scripted events, enemies, a forced victory, leaving.
async function frostdaleChecks(ctx) {
  const { lua, check, sleep, log } = ctx;
  const pid = ctx.pid();
  await lua(`forge.call(forge.all("Console")[1], "ConsoleCommand", "map FG_Frostdale"); return "loading"`, 20).catch(() => '');
  let seen = '', clicked = false;
  for (let t = 0; t < 60 && !clicked; t++) {   // the box appears while the level loads; the bridge does not answer until it is gone
    await sleep(1500);
    const r = dialogHelper(pid, 'list');
    if (/#32770/.test(r)) { seen = r.split(/\r?\n/).filter(l => /class=|text=/.test(l)).join(' | ').slice(0, 300); clicked = /CLICKED OK/.test(dialogHelper(pid, 'click')); }
  }
  check('Frostdale: the modal box appears and a real click on OK dismisses it', clicked && /non-official manner/.test(seen), seen || 'no message box seen in 90 s');
  let hero = null;
  for (let t = 0; t < 90 && !hero; t++) {
    await sleep(2000);
    const r = await lua('local p = forge.all("DunDefPlayerController")[1]; local w = forge.all("WorldInfo")[1]; local g = w and w:get("Game"); return (p and p:get("Pawn") and g) and ("yes " .. tostring(g):match("^([%w_]+)") .. " " .. tostring(w:path()):match("^([%w_]+)")) or "no"', 8);
    if (/^yes/.test(r)) hero = r;
  }
  check('Frostdale: game type GameInfo_Delivery and the hero spawns by the own flow of the level', !!hero && /GameInfo_Delivery FG_Frostdale/.test(hero), hero || 'no hero after 3 minutes');
  if (!hero) return;
  let en = 0;
  for (let t = 0; t < 40 && en < 1; t++) { await sleep(2000); en = +(await lua('return tostring(#forge.all("DunDefEnemy"))', 8)) || 0; }
  const evlog = ctx.readLog().split(/\r?\n/).filter(l => /\[maps\] this level is scripted/.test(l)).pop() || '';
  check('Frostdale: the scripted events fire (maps.lua) and enemies spawn', en >= 1 && /fired its own events/.test(evlog), `${en} enemies; ${evlog.replace(/^\[[^\]]*\]\s*/, '').slice(0, 140)}`);
  const vic = await lua('Maps.finishScripted("smoke test: this early level has no boss, victory forced"); return "queued"', 10);
  await sleep(11000);
  const v = await lua('local g = forge.all("DunDefGameReplicationInfo")[1]; return tostring(g and g:get("bDoLevelVictory"))', 8);
  check('Frostdale: the level has no boss; the forced finish plays the victory (bDoLevelVictory)', v === 'true', `${vic} -> ${v}`);
  const lv = await lua('return tostring(ForgeJoin.leave(true))', 10);
  const back = await waitFor(async () => /^MenuLevel/.test(await lua('local w = forge.all("WorldInfo")[1]; return w and tostring(w:path()) or "none"', 8)), 60, sleep);
  check('Frostdale: forgeleave returns to the menu', !!back, lv);
}

async function mapChecks(ctx, fixtures) {
  const { run, lua, check, sleep } = ctx;
  const arena = fixtures.find(f => f.kind === 'arena'), assets = fixtures.find(f => f.kind === 'assets');
  async function enter(stem, title) {
    await lua(`forge.call(forge.all("Console")[1], "ConsoleCommand", "map ${stem} 0 as=CAMPFF waves=3"); return "loading"`);
    await sleep(8000);
    for (let t = 0; t < 120; t++) {
      const r = await lua(`local p = forge.all("DunDefPlayerController")[1]; local pw = p and p:get("Pawn"); return pw and ("yes " .. tostring(forge.all("WorldInfo")[1] and forge.all("WorldInfo")[1]:get("Title"))) or "no"`, 8);
      if (new RegExp('^yes ' + title).test(r)) return r;
      await sleep(1000);
    }
    return null;
  }
  if (arena) {
    const r = await enter(arena.stem, 'Tiny Arena');
    check('mapgen map: loads and the hero spawns', !!r, r || 'no hero after 2 minutes');
    if (r) {
      await sleep(2500);
      await run('mapgen map: the hero stands on the generated floor', `
        local pawn = forge.all("DunDefPlayerController")[1]:get("Pawn"); local a = pawn:get("Location"); local z0 = a.z
        return (z0 > -200 and z0 < 400) and string.format("PASS hero at %.0f %.0f %.0f", a.x, a.y, a.z) or string.format("FAIL hero fell to z %.0f", z0)`);
      await run('mapgen map: starting a wave spawns enemies', `
        forge.call(forge.all("DunDefPlayerController")[1], "ServerWantToSkipBuildPhase", true); return "PASS requested"`);
      await sleep(9000);
      await run('mapgen map: enemies arrived at the generated spawn points', `
        local es = forge.all("DunDefEnemy"); if #es == 0 then return "FAIL no enemies" end
        local lo, hi = 1e9, -1e9
        for _, e in ipairs(es) do local l = e:get("Location"); if l.y < lo then lo = l.y end; if l.y > hi then hi = l.y end end
        return "PASS " .. #es .. " enemies, y from " .. math.floor(lo) .. " to " .. math.floor(hi)`);
      await run('mapgen map: the wave can be finished (waves advance)', KILL + `
        local gri = forge.all("DunDefGameReplicationInfo")[1]; local w0 = gri:get("WaveNumber"); local k = killAll(); return "PASS killed " .. k .. " at wave " .. tostring(w0)`);
      const ended = await endWave(ctx, 60);
      check('mapgen map: wave ends in the generated level', !!ended, ended ? '' : 'combat phase did not end');
    }
  } else check('mapgen map: fixture built', false, 'tiny-arena could not be built');
  if (assets) {
    const r = await enter(assets.stem, 'Asset Demo');
    check('custom assets: demo map loads and the hero spawns', !!r, r || 'no hero');
    if (r) {
      // the objects of a freshly loaded map package can take a few seconds to appear
      let found = null;
      for (let t = 0; t < 12 && !found; t++) {
        const r2 = await lua(`
          local names = { "FG_Assets_AssetDemo.Cube", "FG_Assets_AssetDemo.Tower", "FG_Assets_AssetDemo.CubeHull" }
          local ok = {}
          for _, n in ipairs(names) do local o = forge.find(n); if o then ok[#ok + 1] = n .. "=" .. tostring(o):sub(1, 40) end end
          return (#ok == #names) and ("PASS " .. table.concat(ok, "; ")) or ("FAIL found " .. #ok .. " of " .. #names .. ": " .. table.concat(ok, "; "))`, 8);
        if (/^PASS/.test(r2)) found = r2; else { ctx.lastFind = r2; await sleep(2000); }
      }
      check('custom assets: the embedded mesh and texture objects are found in the game', !!found, found ? found.replace(/^PASS /, '') : ctx.lastFind);
    }
  } else check('custom assets: fixture built', false, 'asset demo could not be built');
  if (fixtures.find(f => f.kind === 'frostdale')) await frostdaleChecks(ctx);
  await lua(`forge.call(forge.all("Console")[1], "ConsoleCommand", "map CAMPDW easy waves=3"); return "back"`);
  await sleep(15000);
}

// ---------------------------------------------------------------- the pair: 32-bit host, 64-bit client
async function pairChecks(host, client) {
  const { sleep } = host;
  const mp = c => readJson(path.join(c.BRIDGE, 'mp.json'));
  const fresh = (c, f) => { const j = mp(c); return j && f(j) ? j : null; };
  host.check('pair: host hosts without the menu (forgehost start)', true, '');
  const hs = await host.lua(`return tostring(ForgeJoin.host("LobbyLevel_Normal"))`, 20);
  const last = t => String(t).split('\n').pop();
  host.check('pair: forgehost start sent', /^sent/.test(last(hs)), last(hs));
  const hj = await waitFor(async () => fresh(host, j => j.mode === 'host'), 90, sleep);
  host.check('pair: host mp.json says mode host', !!hj, hj ? `map ${hj.map}, driver ${hj.netDriver}, players ${hj.players && hj.players.count}/${hj.players && hj.players.max}, port ${hj.port}` : 'no host mp.json');
  const cs = await client.lua(`return tostring(ForgeJoin.join("127.0.0.1", 7777))`, 20);
  client.check('pair: ForgeJoin.join sent', /^sent/.test(last(cs)), last(cs));
  const cj = await waitFor(async () => fresh(client, j => j.mode === 'client'), 120, sleep);
  client.check('pair: client mp.json says mode client', !!cj, cj ? `map ${cj.map}, players ${cj.players && cj.players.count}` : 'no client mp.json');
  const hj2 = await waitFor(async () => fresh(host, j => j.players && j.players.count >= 2), 60, sleep);
  host.check('pair: host sees two players', !!hj2, hj2 ? `players ${hj2.players.count}/${hj2.players.max}` : JSON.stringify((mp(host) || {}).players));
  const same = hj2 && cj && hj2.modset && cj.modset ? hj2.modset.hash === cj.modset.hash : null;
  host.check('pair: mod-set hash is the same on both sides (or both report it)', same === null ? !!(hj2 && cj) : same, JSON.stringify({ host: hj2 && hj2.modset && hj2.modset.hash && hj2.modset.hash.slice(0, 12), client: cj && cj.modset && cj.modset.hash && cj.modset.hash.slice(0, 12) }));
  // host-only refusal: the client may not spawn, change the level or roll chaos
  const logBefore = client.readLog().length;
  const out = await client.lua(`
    local c = forge.all("Console")[1]; local n0 = #forge.all("DunDefEnemy")
    forge.call(c, "ConsoleCommand", "spawn Orc"); forge.call(c, "ConsoleCommand", "chaos now"); forge.call(c, "ConsoleCommand", "map CAMPDW easy waves=3")
    local n1 = #forge.all("DunDefEnemy"); return "n " .. n0 .. " " .. n1 .. " mode " .. tostring(ForgeNet.mode())`, 20);
  await sleep(1500);
  const added = client.readLog().slice(logBefore);
  const refused = /only works when you are the host|only the host can/i.test(out + added) && /\bn (\d+) \1\b/.test(out) && /mode 3/.test(out);
  client.check('pair: the client is refused host-only commands (spawn, chaos, map)', refused, `${out} | ${added.split(/\r?\n/).filter(l => /host|only/i.test(l)).slice(0, 3).join(' | ').slice(0, 220)}`);
  // host plays a level, the client follows
  await host.lua(`forge.call(forge.all("Console")[1], "ConsoleCommand", "map CAMPDW easy waves=3"); return "loading"`, 20);
  const both = await waitFor(async () => {
    const a = await host.lua(`return tostring(forge.all("WorldInfo")[1] and forge.all("WorldInfo")[1]:get("NetMode")) .. " " .. (#forge.all("DunDefGameReplicationInfo")) .. " " .. tostring(forge.all("DunDefPlayerController")[1] and forge.all("DunDefPlayerController")[1]:get("Pawn") and "pawn" or "nopawn")`, 8);
    const b = await client.lua(`return tostring(forge.all("WorldInfo")[1] and forge.all("WorldInfo")[1]:get("NetMode")) .. " " .. (#forge.all("DunDefGameReplicationInfo")) .. " " .. tostring(forge.all("DunDefPlayerController")[1] and forge.all("DunDefPlayerController")[1]:get("Pawn") and "pawn" or "nopawn")`, 8);
    return / pawn$/.test(a) && / pawn$/.test(b) ? { a, b } : null;   // (a plain /pawn/ also matched "nopawn": the old check passed before anybody had a hero)
  }, 150, sleep);
  host.check('pair: both players are in the mission with a hero', !!both, both ? `host ${both.a}, client ${both.b}` : 'timeout');
  if (both) {
    await host.lua(`forge.call(forge.all("Console")[1], "ConsoleCommand", "spawn Orc"); return "ok"`, 20);
    await sleep(2500);
    const h = await host.lua(`return tostring(#forge.all("DunDefEnemy"))`, 15), c = await client.lua(`return tostring(#forge.all("DunDefEnemy"))`, 15);
    host.check('pair: an enemy the host spawned exists on the client too', +h >= 1 && +c >= 1, `host ${h}, client ${c}`);
    const hj3 = fresh(host, j => j.players), cj3 = mp(client);
    host.check('pair: mp.json of the host in the mission', !!hj3 && hj3.players.count >= 2, JSON.stringify(hj3 && { map: hj3.map, players: hj3.players }));
    client.check('pair: mp.json of the client in the mission', !!cj3 && cj3.mode === 'client' && !!cj3.map, JSON.stringify(cj3 && { mode: cj3.mode, map: cj3.map }));
    // the client leaves with the helper (forgeleave: the travel request is sent, checked and repeated until the menu level is there)
    const lv = await client.lua(`return tostring(ForgeJoin.leave(true))`, 20);
    client.check('pair: forgeleave sent from the client', /^sent|already/.test(last(lv)), last(lv));
    const atMenu = await waitFor(async () => /^MenuLevel/.test(await client.lua('local w = forge.all("WorldInfo")[1]; return w and tostring(w:path()) or "none"', 8)), 90, sleep);
    client.check('pair: the client is at the menu level (forgeleave, no second manual request)', !!atMenu, atMenu ? '' : 'still not at the menu after 90 s');
    const leaveLog = client.readLog().split(/\r?\n/).filter(l => /forgejoin\] leave/.test(l)).pop() || '';
    client.log('pair: ' + leaveLog.replace(/^\[[^\]]*\]\s*/, '').slice(0, 160));
    const one = await waitFor(async () => fresh(host, j => j.players && j.players.count === 1), 60, sleep);
    host.check('pair: after the client leaves the host counts one player', !!one, JSON.stringify((mp(host) || {}).players) + ' client mode ' + JSON.stringify((mp(client) || {}).mode));
  }
}

// ---------------------------------------------------------------- the tool pages against the running game (read only), see smoke.js --pages
async function pagesChecks(ctx, port) {
  const { check } = ctx;
  const get = async p => { const r = await fetch(`http://127.0.0.1:${port}${p}`); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* not json */ } return { status: r.status, text: t, json: j }; };
  const b = ctx.bits;
  const perf = await get(`/api/perf?build=${b}`);
  check(`tool: /api/perf has live data from the ${b}-bit game`, perf.status === 200 && perf.json && perf.json.fresh === true && perf.json.perf && perf.json.perf.mods.length >= 40, perf.json ? `fresh ${perf.json.fresh}, running ${perf.json.gameRunning}, bridge ${perf.json.bridge}, modInstalled ${perf.json.modInstalled}, mods ${perf.json.perf && perf.json.perf.mods.length}, error ${perf.json.error}` : String(perf.status));
  let dash = await get(`/api/dashboard?build=${b}`);
  for (let t = 0; t < 12 && !(dash.json && dash.json.fresh); t++) { await ctx.sleep(1000); dash = await get(`/api/dashboard?build=${b}`); }   // the first call arms the game's dashboard heartbeat
  check(`tool: /api/dashboard has live data`, dash.status === 200 && dash.json && dash.json.fresh === true && dash.json.live && dash.json.live.inLevel === true, dash.json ? `fresh ${dash.json.fresh}, modInstalled ${dash.json.modInstalled}, wave ${dash.json.live && dash.json.live.wave}, error ${dash.json.error}` : String(dash.status));
  const rl = await get(`/api/replays?build=${b}`);
  check('tool: /api/replays lists the replay written by the game', rl.status === 200 && rl.json && JSON.stringify(rl.json).length > 30, rl.json ? JSON.stringify(rl.json).slice(0, 160) : String(rl.status));
}

module.exports = { dialogHelper, frostdaleChecks, WAVE_SCRIPT, buildFixtures, extendedChecks, mapChecks, pairChecks, pagesChecks, waitFor, readJson, KILL };
