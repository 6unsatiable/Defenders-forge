'use strict';
// node tests/docs-examples-tests.js <work dir outside the game>
// Runs every mod in docs/cookbook/*.lua under the project's Lua 5.4 against a small stub of the loader (the stub is the Lua text DRIVER below; it
// does not depend on any other test harness) and checks that the examples are really what the API pages promise:
//   * the file loads in the sandbox (no io / os.execute / load / require) and registers at least one hook, command, per-frame function or timer;
//   * every hook and command named in the source is registered, and registering while the game "runs" (after the load) raises the loader's error;
//   * every hook is called with a fake call (arguments by name), every command with several argument strings, every per-frame function and timer is
//     run, every menu page / hotkey / run-event handler an example registers is driven, and nothing may raise an error;
//   * three worlds: "full" (helper mods present, a level with a hero and enemies), "bare" (no helper mods: ForgeNet, ForgeMenu... are nil, menu pages
//     are queued in ForgeMenuLater as the docs say) and "empty" (helpers present, no level: forge.all returns nothing, no hero);
//   * the property names, hook names and game function names an example uses must be ones the bundled mods use in the real game (lists below);
//   * forge.settings runs the loader's own Lua prelude (extracted from loader/proxy.cpp), forge.store / forge.fs / forge.timer / handles follow the
//     rules and error messages of the C++ (limits, names, areas);
//   * COVERAGE: every function of the API pages that can be exercised safely is actually executed by at least one example (counted by the stub).
// Without a Lua 5.4 binary (LUA_BIN env var = folder, or the usual tools folder) only the static checks run.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
const ROOT = path.resolve(__dirname, '..');
const apilib = require('../docs/apilib'), builder = require('../docs/build-docs');
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };

// ---------------------------------------------------------------- what the real game accepted (names found in the bundled mods, which ran in the game)
const PROVEN_PROPS = ('AbsoluteWeighting AccessControl ActivationInterval AdditionalSpeedMultiplier Bindings CampaignLevelEntries CampaignLevelEntryObjects Canvas Class CollisionHeight Controller CreatorHero CurrentBreakpoint CurrentCampaignEntryTag CurrentGameDifficulty CurrentGameSettings CustomEnemyTag CylinderComponent DamageAmount DamageCauser DefaultTexture DescriptiveName DifficultyHealthMultiplier DrawScale EnemyTemplate EnemyWaveEntries EntryIdentifierTag EquipmentDropEntries EquipmentID1 EquipmentID2 EquipmentName EquipmentTemplate Event EventInstigator EventModifierIndex EventName ExactPing ExtraMovementSpeedMultiplier FinalWaveNumber ForceMaxBuildTime Game GameDifficulty GlobalEnemyDamageMultiplier GlobalEnemyHealthMultiplier GroundSpeed Health HealthMax HeroClassDisplayName HeroEquipments HeroExperience HeroLevel HeroName InfiniteWaveMode InstigatorController IsInCombatPhase IsInfiniteWaveMode ItemBoxEquipments Key Killer Kills LastActivationTime LastItemDropQuality Level LevelFileName LevelFriendlyName LocalLoadedHeroes Location ManaPower MaxEquipmentLevel MaxManaPower MaxPlayers MaximumDifficulty MaximumMasterWaveForThisGroup MaximumNumberOfEnemiesForThisGroup MayhemMode MinimumDifficulty MinimumMasterWaveForThisGroup MinimumQualityThreshold MinimumRarityThreshold MixMode MovieName MyEquipmentObject NamedNetDrivers NetMode NumberOfEnemies NumberOfLivingEnemies Outer PRIArray Pawn Physics Ping PlayerAbilities PlayerInput PlayerName PlayerReplicationInfo PureStrategyMode RandomSpawnInterval RegisteredEnemyWaveEntries RelativeWeighting Rotation S Score SizeX SizeY SpawnInterval SpawnLocation SpawnRotation Spectatee StaticMesh StaticMeshComponent TheHeroManager TimeOfWave TimeSeconds TowerArchetype TowerUnitCost UpgradeLevel UserEquipmentName WaveModulusForExclusion WaveModulusForInclusion WaveNumber WeaponDamageBonus WeightMapPlaceholderTexture WhatHitMe WorldGravityZ aSpawner anEnemy bDeleteMe bDoLevelVictory bEnabled bForceBuildTimer bForceSpectatorMode bIsHardcoreMode bIsLocked bIsPetOwned bSpectatorFreeLook entriesVar msg myHero theFinalWaveNumber theWaveNumber weaponType').split(' ');
const PROVEN_HOOKS = ['DunDefGameReplicationInfo.PostBeginPlay', 'DunDefViewportClient.PostRender', 'DunDefGameReplicationInfo.EndedCombatPhase', 'DunDefGameReplicationInfo.BeganCombatPhase',
  'DunDefEnemy.TakeDamage', 'DunDefEnemy.PostBeginPlay', 'DunDefEnemy.Died', 'Main.WaveSpawnerCreateEnemy', 'Main.ShowGameOver', 'DunDefTower.PostBeginPlay', 'DunDefDroppedEquipment.PostBeginPlay',
  'DunDefPlayer.TakeDamage', 'DunDefPlayer.Died', 'DunDefGameReplicationInfo.DoLevelVictory', 'DunDefPlayer.UpdateStats', 'Main.SetFinalWaveNumber', 'DunDefPlayer.SetMyCustomColors', 'DunDefHUD.PostRender',
  'Console.InputKey', 'WipeKickedPlayers', 'QuitToMainMenu', 'PlayMovie', 'DunDefPlayerController.ControlEmulatorPlayer4', 'DunDefPlayer_Summoner.TakeDamage', 'DunDefTower.DoUpgrade', 'PlayerController.ServerSay'];
const PROVEN_CALLS = ['SetPos', 'SetDrawColor', 'DrawTile', 'DrawTextShadowed', 'GetNudgedScaleTo768', 'GetNameIndex_QualityDescriptor', 'GetHeroManager', 'NotifyManaChanged', 'Server_Activate', 'GetMapName',
  'GetHealth', 'GetGameDifficultyAsInt', 'Spawn', 'SetActiveHero', 'ServerCreateDroppedEquipment', 'ConsoleCommand', 'ServerWantToSkipBuildPhase', 'LoadMission', 'LoadLevel', 'IsLocalPlayerController',
  'HealDamage', 'GetCostToUpgradeTower', 'TextSize', 'GetCursorPosition', 'ClientTravel', 'UpdateSpeed'];

// ---------------------------------------------------------------- the Lua side: a stub of the loader
// (kept free of backticks and ${ so that it can sit in a template string)
const DRIVER = String.raw`
local file, mode, dataFile, modName = ...
local D = dofile(dataFile)
local helpersOn, worldOn = mode ~= "bare", mode ~= "empty"
local function emit(...) io.write(table.concat({ ... }, "\t"), "\n") end
local function fail(msg) emit("ERR", (tostring(msg):gsub("[\r\n]+", " "))) end
local used = {}
local function use(n) used[n] = true end
local function try(label, f, ...)
  debug.sethook(function() debug.sethook(); error("ran too long (the loader stops a callback after 0.1 s)", 0) end, "", 8000000)
  local r = table.pack(pcall(f, ...))
  debug.sethook()
  if not r[1] then fail(label .. ": " .. tostring(r[2])) end
  return r[1], table.unpack(r, 2, r.n)
end

-- ---------------------------------------------------------------- fake game objects
local OBJ, CALL, SH, LH = {}, {}, {}, {}
local PARENTS = {
  DunDefPlayer = { "Pawn", "Actor" }, DunDefEnemy = { "Pawn", "Actor" }, DunDefTower = { "Actor" }, DunDefDroppedEquipment = { "Actor" },
  DunDefPlayerController = { "PlayerController", "Controller", "Actor" }, DunDefGameReplicationInfo = { "GameReplicationInfo", "Info", "Actor" },
  DunDefViewportClient = { "ViewportClient" }, DunDefHUD = { "HUD", "Actor" }, DunDefHeroManager = {}, DunDefEquipment = {}, Main = {}, WorldInfo = { "Actor" },
  Canvas = {}, Console = {}, PlayerReplicationInfo = {}, DunDefArchetype = {},
}
local function isa(c, want)
  if c == want then return true end
  for _, p in ipairs(PARENTS[c] or {}) do if p == want then return true end end
  return false
end
local nextId = 4096
local W = {}   -- the world
local function new(class, props)
  nextId = nextId + 16
  return setmetatable({ _c = class, _p = props or {}, _id = nextId, _path = "TestLevel.TheWorld.PersistentLevel." .. class }, OBJ)
end
local function isObj(o) return type(o) == "table" and getmetatable(o) == OBJ end
local DEFAULTS = {
  Location = function() return { x = 100, y = 200, z = 50 } end, Rotation = function() return { pitch = 0, yaw = 1000, roll = 0 } end,
  Health = 80, HealthMax = 100, DrawScale = 1, MaxManaPower = 500, ManaPower = 300, WaveNumber = 3, FinalWaveNumber = 10, IsInCombatPhase = true,
  GlobalEnemyHealthMultiplier = 1.0, GlobalEnemyDamageMultiplier = 1.0, SizeX = 1920, SizeY = 1080, UpgradeLevel = 2, NetMode = 0, TimeSeconds = 12.5,
  UserEquipmentName = "", EquipmentName = "Sword", PlayerName = "Tester", Score = 0, Ping = 20, DamageAmount = 100, CurrentGameDifficulty = 2,
  Pawn = function() return W.pawn end, Controller = function() return W.pc end, PlayerReplicationInfo = function() return W.pri end, myHero = function() return W.hero end,
  Canvas = function() return W.canvas end, MyEquipmentObject = function() return W.item end, TheHeroManager = function() return W.hm end,
  Class = function() return W.arch end, EnemyTemplate = function() return W.arch end,
}
local function default(key)
  local d = DEFAULTS[key]
  if d ~= nil then if type(d) == "function" then return d() end return d end
  if key:match("^b%u") then return false end
  if key:match("Name$") or key:match("Tag$") then return "Name" end
  return 0
end
local function keyOf(name, what)
  if type(name) ~= "string" then error("bad argument #1 to '" .. what .. "' (string expected, got " .. type(name) .. ")", 3) end
  local key = name:gsub("%[%d+%]$", "")
  if not D.props[key] then error('no property "' .. name .. '" here (not a property the bundled mods use)', 3) end
  return key
end
local function wrap(v)
  if type(v) == "table" and getmetatable(v) == nil and not v._list then return setmetatable({ _d = v }, SH) end
  if type(v) == "table" and v._list then return setmetatable({ _t = v }, LH) end
  return v
end
local function copyItem(v)
  if type(v) == "table" and getmetatable(v) == SH then v = rawget(v, "_d") end
  if type(v) == "table" and getmetatable(v) == nil then local c = {}; for k, x in pairs(v) do c[k] = x end return c end
  return v
end
local function listOf(o, key)
  local v = o._p[key]
  if v == nil then
    v = { _list = true }
    if key == "RegisteredEnemyWaveEntries" or key == "EnemyWaveEntries" then
      for i = 1, 2 do v[i] = { EnemyTemplate = W.arch, NumberOfEnemies = 5 * i, MinimumMasterWaveForThisGroup = 1, MaximumMasterWaveForThisGroup = 0, TimeOfWave = 0, SpawnInterval = 1, WaveModulusForInclusion = 0, WaveModulusForExclusion = 0 } end
    end
    o._p[key] = v
  end
  return v
end
local M = {}
OBJ.__index = M
OBJ.__tostring = function(o) return o._c .. "'" .. o._path .. "'" end
function M.get(o, name) use("obj:get"); local k = keyOf(name, "get"); local v = o._p[k]; if v == nil then return default(k) end if type(v) == "function" then return v(o) end return v end
function M.set(o, name, value)
  use("obj:set"); local k = keyOf(name, "set")
  if value == nil then error("bad argument #2 to 'set' (a value is needed)", 2) end
  if type(value) == "function" then error("cannot store a function in a game property", 2) end
  o._p[k] = value
end
function M.list(o, name) use("obj:list"); local k = keyOf(name, "list"); local v = o._p[k]; local out = {}; if type(v) == "table" then for i, x in ipairs(v) do out[i] = x end end return out end
function M.array(o, name) use("obj:array"); local k = keyOf(name, "array"); return wrap(listOf(o, k)) end
function M.struct(o, name)
  use("obj:struct"); local k = keyOf(name, "struct")
  if k == "Location" then return wrap({ X = 100.0, Y = 200.0, Z = 50.0 }) end
  if k == "Rotation" then return wrap({ Pitch = 0, Yaw = 1000, Roll = 0 }) end
  error(name .. " is not a struct", 2)
end
function M.isA(o, cls) use("obj:isA"); return isa(o._c, cls) end
function M.name(o) use("obj:name"); return o._c end
function M.class(o) use("obj:class"); return o._c end
function M.path(o) use("obj:path"); return o._path end
function M.id(o) use("obj:id"); return o._id end

-- struct handles and list handles (Structs=1)
local SM = {}
SH.__index = function(t, k) if SM[k] then return SM[k] end local v = rawget(t, "_d")[k]; if v == nil then return nil end return wrap(v) end
SH.__newindex = function(t, k, v) SM.set(t, k, v) end
SH.__tostring = function() return "struct" end
local function names(d) local l = {}; for k in pairs(d) do if type(k) == "string" and k:sub(1, 1) ~= "_" then l[#l + 1] = k end end table.sort(l) return l end
function SM.get(s, k) use("struct:get"); local d = rawget(s, "_d"); if d[k] == nil then error('no member "' .. tostring(k) .. '" here', 2) end return wrap(d[k]) end
function SM.set(s, k, v) use("struct:set"); local d = rawget(s, "_d"); if d[k] == nil then error('no member "' .. tostring(k) .. '" here', 2) end d[k] = copyItem(v) end
function SM.list(s) use("struct:list"); return names(rawget(s, "_d")) end
function SM.members(s) use("struct:members"); return names(rawget(s, "_d")) end
function SM.array(s, k) use("struct:array"); local v = rawget(s, "_d")[k]; if type(v) ~= "table" or not v._list then error(tostring(k) .. " is not a list", 2) end return wrap(v) end
function SM.struct(s, k) use("struct:struct"); local v = rawget(s, "_d")[k]; if type(v) ~= "table" or v._list then error(tostring(k) .. " is not a struct", 2) end return wrap(v) end
local LM = {}
LH.__index = function(t, k) if type(k) == "number" then return wrap(rawget(t, "_t")[k]) end return LM[k] end
LH.__len = function(t) return #rawget(t, "_t") end
local function inList(t, i) if type(i) ~= "number" or i < 1 or i > #t then error("index " .. tostring(i) .. " is outside the list (1 to " .. #t .. ")", 3) end end
function LM.len(l) use("list:len"); return #rawget(l, "_t") end
function LM.get(l, i) use("list:get"); local t = rawget(l, "_t"); inList(t, i); return wrap(t[i]) end
function LM.set(l, i, v) use("list:set"); local t = rawget(l, "_t"); inList(t, i); t[i] = copyItem(v) end
function LM.add(l, v) use("list:add"); local t = rawget(l, "_t"); t[#t + 1] = v == nil and {} or copyItem(v); return #t end
function LM.insert(l, i, v) use("list:insert"); local t = rawget(l, "_t"); if i < 1 or i > #t + 1 then error("index outside the list", 2) end table.insert(t, i, copyItem(v)) end
function LM.remove(l, i, n) use("list:remove"); local t = rawget(l, "_t"); inList(t, i); for _ = 1, n or 1 do if t[i] ~= nil then table.remove(t, i) end end end
function LM.clear(l) use("list:clear"); local t = rawget(l, "_t"); for i = #t, 1, -1 do t[i] = nil end end
function LM.resize(l, n) use("list:resize"); local t = rawget(l, "_t"); while #t > n do t[#t] = nil end while #t < n do t[#t + 1] = {} end end
function LM.list(l) use("list:list"); local t, out = rawget(l, "_t"), {}; for i = 1, #t do out[i] = wrap(t[i]) end return out end

-- ---------------------------------------------------------------- the world
local function build()
  W.arch = new("DunDefArchetype", { Class = nil })
  W.archs = {}
  W.hm = new("DunDefHeroManager", {})
  W.item = new("DunDefEquipment", {})
  W.canvas = new("Canvas", {})
  W.list = {}
  if not worldOn then return end
  W.hero = new("DunDefEquipment", { HeroName = "Hero", HeroLevel = 20 })
  W.pawn = new("DunDefPlayer", {})
  W.pri = new("PlayerReplicationInfo", {})
  W.pc = new("DunDefPlayerController", {})
  W.enemy1 = new("DunDefEnemy", {}); W.enemy2 = new("DunDefEnemy", {})
  W.gri = new("DunDefGameReplicationInfo", {}); W.main = new("Main", {}); W.wi = new("WorldInfo", {})
  W.tower = new("DunDefTower", {}); W.drop = new("DunDefDroppedEquipment", {})
  W.console = new("Console", {}); W.vp = new("DunDefViewportClient", {}); W.hud = new("DunDefHUD", {})
  W.list = { W.pawn, W.pc, W.enemy1, W.enemy2, W.gri, W.main, W.wi, W.tower, W.drop, W.hm, W.console, W.vp, W.hud, W.pri }
end
build()

-- ---------------------------------------------------------------- the forge table
local forge = {}
local loading = true
local reg = { hooks = {}, commands = {}, ticks = {}, timers = {}, pages = {}, actions = {}, handlers = {} }
local clock = 1000.0
local timerId, timers = 0, {}
local logs = 0
local settingsRaw = {}
local stored = {}
local fsData = { replays = { demo = '{"version":1}' }, waves = { demo = "{}" }, bosses = {}, heroes = {}, bridge = {} }
local function api(name, f) forge[name] = function(...) use("forge." .. name); return f(...) end end
local function needLoading()
  if not loading then error("register hooks, commands and per-frame code at the top of the file, not while the game runs", 3) end
end
local function reghook(post) return function(spec, fn)
  needLoading()
  if type(spec) ~= "string" then error("bad argument #1 (string expected)", 2) end
  if type(fn) ~= "function" then error("bad argument #2 (function expected)", 2) end
  local cls, name = spec:match("^(.*)%.([^%.]+)$")
  reg.hooks[#reg.hooks + 1] = { spec = spec, cls = cls ~= "*" and cls or nil, fn = fn, post = post }
  emit("REG", post and "after" or "hook", spec)
end end
api("hook", reghook(false)); api("after", reghook(true))
api("command", function(name, fn)
  needLoading()
  if type(name) ~= "string" then error("bad argument #1 (string expected)", 2) end
  if type(fn) ~= "function" then error("bad argument #2 (function expected)", 2) end
  reg.commands[#reg.commands + 1] = { name = name:lower(), fn = fn }
  emit("REG", "command", name:lower())
end)
api("tick", function(fn) needLoading(); if type(fn) ~= "function" then error("bad argument #1 (function expected)", 2) end reg.ticks[#reg.ticks + 1] = fn; emit("REG", "tick", "-") end)
api("log", function(...) for i = 1, select("#", ...) do tostring((select(i, ...))) end logs = logs + 1 end)
api("time", function() return clock end)
local function addTimer(every) return function(secs, fn)
  if type(secs) ~= "number" then error("bad argument #1 to a timer (number expected, got " .. type(secs) .. ")", 2) end
  if type(fn) ~= "function" then error("bad argument #2 to a timer (function expected)", 2) end
  if secs < 0.01 then secs = 0.01 end
  if #timers >= 500 then error("too many timers", 2) end
  timerId = timerId + 1
  timers[#timers + 1] = { id = timerId, due = clock + secs, every = every and secs or nil, fn = fn }
  if loading then emit("REG", "timer", "-") end
  return timerId
end end
api("timer", addTimer(false)); api("every", addTimer(true))
api("cancel", function(id) if math.type(id) ~= "integer" then error("bad argument #1 to 'cancel' (number has no integer representation)", 2) end for _, t in ipairs(timers) do if t.id == id then t.dead = true end end end)
local function advance(dt)
  clock = clock + dt
  local n = #timers
  for i = 1, n do
    local t = timers[i]
    if t and not t.dead and t.due <= clock then
      if t.every then t.due = clock + t.every else t.dead = true end
      try("a timer", t.fn)
    end
  end
  local keep = {}
  for _, t in ipairs(timers) do if not t.dead then keep[#keep + 1] = t end end
  timers = keep
end
api("all", function(cls)
  if type(cls) ~= "string" then error("bad argument #1 to 'all' (string expected, got " .. type(cls) .. ")", 2) end
  local out = {}
  for _, o in ipairs(W.list) do if isa(o._c, cls) then out[#out + 1] = o end end
  return out
end)
api("find", function(path)
  if type(path) ~= "string" then error("bad argument #1 to 'find' (string expected)", 2) end
  if not worldOn then return nil end
  if path:match("^DunDefArchetypes%.%w+") then
    W.archs[path] = W.archs[path] or new("DunDefArchetype", {})
    return W.archs[path]
  end
  if path:match("^TestLevel%.") then return W.pawn end
  return nil
end)
local FN = {
  GetHeroManager = function() return W.hm end, IsLocalPlayerController = function() return true end, GetNudgedScaleTo768 = function() return 1.0 end,
  GetHealth = function(_, mx) return mx and 100 or 80 end, GetMapName = function() return "TestLevel" end, GetGameDifficultyAsInt = function() return 2 end,
  GetCostToUpgradeTower = function() return 120 end, GetNameIndex_QualityDescriptor = function() return 4 end,
  Spawn = function() return new("DunDefEnemy", {}) end, ServerCreateDroppedEquipment = function() return W.drop end,
}
local FNX = { TextSize = function() return nil, 80.5, 16.25 end, GetCursorPosition = function() return nil, 400, 300 end }
local DRAW = { SetPos = true, SetDrawColor = true, DrawTile = true, DrawTextShadowed = true }
local function docall(extended, obj, fn, ...)
  if not isObj(obj) then error("bad argument #1 (a game object is needed)", 3) end
  if type(fn) ~= "string" then error("bad argument #2 (the function name is needed)", 3) end
  if not D.calls[fn] then error(obj._c .. " has no function " .. fn .. " (not a function the bundled mods call)", 3) end
  if DRAW[fn] then use("canvas") end
  if extended then
    local f = FNX[fn]
    if f then return f(obj, ...) end
    return FN[fn] and FN[fn](obj, ...) or nil
  end
  return FN[fn] and FN[fn](obj, ...) or nil
end
api("call", function(...) return docall(false, ...) end)
api("callx", function(...) return docall(true, ...) end)
api("crashtest", function() error("forge.crashtest needs CrashTest=1 in forge.ini", 2) end)
api("describe", function(x)
  if type(x) == "string" then if not x:match("^Dun") and x ~= "Main" and x ~= "Pawn" then error("no class named " .. x, 2) end elseif not isObj(x) then error("bad argument #1", 2) end
  return { "prop DunDefPlayer.Health: Float [1x @300]", "prop DunDefPlayer.HealthMax: Float [1x @304]", "fn DunDefPlayer.TakeDamage(DamageAmount, ...)" }
end)
local netDriver = "steam"
api("netdriver", function(w)
  if w ~= nil then
    if type(w) ~= "string" then return netDriver end
    w = w:lower()
    if w ~= "ip" and w ~= "steam" then error('forge.netdriver: use "ip" or "steam"', 2) end
    netDriver = w
  end
  return netDriver
end)
api("cursor", function() if not worldOn then return nil end return { x = 640, y = 360, w = 1280, h = 720, focused = true, visible = true } end)
-- stored data: the rules of f_store / f_recall in the loader
local function copyTree(v, depth)
  depth = depth or 0
  if depth > 8 then error("only numbers, text, booleans and tables of them can be stored (up to 256 KB)", 4) end
  local t = type(v)
  if t == "number" or t == "string" or t == "boolean" or t == "nil" then return v end
  if t ~= "table" or getmetatable(v) ~= nil then error("only numbers, text, booleans and tables of them can be stored (up to 256 KB)", 4) end
  local c = {}
  for k, x in pairs(v) do
    if type(k) ~= "string" and type(k) ~= "number" then error("only numbers, text, booleans and tables of them can be stored (up to 256 KB)", 4) end
    c[k] = copyTree(x, depth + 1)
  end
  return c
end
local function dataKey(key)
  if type(key) ~= "string" then error("bad argument #1 (string expected)", 3) end
  if not key:match("^[%w_%-]+$") then error("stored names may use letters, digits, - and _ only", 3) end
  if #key > 60 then error("bad stored name", 3) end
  return modName .. "-" .. key
end
api("store", function(key, v) local k = dataKey(key); if v == nil then error("bad argument #2 (a value is needed)", 2) end stored[k] = copyTree(v) end)
api("recall", function(key, d) local k = dataKey(key); local v = stored[k]; if v == nil then return d end return copyTree(v) end)
-- forge.fs: the areas and limits of fs_* in the loader
local AREAS = { replays = { rw = true, cap = 8388608, max = 64 }, waves = { cap = 2097152, max = 40, lower = true }, bosses = { rw = true, cap = 262144, max = 40, lower = true, rm = true },
  heroes = { rw = true, cap = 262144, max = 40, lower = true, rm = true }, bridge = { rw = true, cap = 524288, max = 20, lower = true } }
local function area(a, writing)
  local ar = AREAS[a]
  if not ar then error("forge.fs: unknown area '" .. tostring(a) .. "' (replays, waves, bosses, heroes or bridge)", 3) end
  if writing and not ar.rw then error("forge.fs: the " .. a .. " folder is read-only for mods", 3) end
  return ar
end
local function fname(ar, n, a, writing)
  if type(n) ~= "string" or #n == 0 or #n > ar.max then error("forge.fs: bad file name", 3) end
  if not n:match("^[%w_%-]+$") or (ar.lower and n:find("%u")) then error("forge.fs: file names may use letters, digits, - and _ only", 3) end
  if a == "bridge" then
    if writing and n ~= "perf" and n ~= "selftest" and n ~= "mp" then error("forge.fs: only perf, selftest and mp may be written to the bridge folder", 3) end
    if not writing and n ~= "modset" then error("forge.fs: only modset can be read from the bridge folder", 3) end
  end
  return n
end
forge.fs = {
  write = function(a, n, text)
    use("forge.fs.write"); local ar = area(a, true); n = fname(ar, n, a, true)
    if type(text) ~= "string" then error("bad argument #3 to 'write' (string expected)", 2) end
    if #text > ar.cap then return nil, "the text is too large" end
    if a == "bridge" then return nil, "the bridge folder is only written while Bridge=1" end
    fsData[a][n] = text; return true
  end,
  read = function(a, n)
    use("forge.fs.read"); local ar = area(a, false); n = fname(ar, n, a, false)
    if a == "bridge" then return nil, "the bridge folder is only read while Bridge=1" end
    return fsData[a][n]
  end,
  list = function(a)
    use("forge.fs.list"); area(a, false)
    if a == "bridge" then error("forge.fs.list does not work on the bridge folder", 2) end
    local out = {}
    for n, t in pairs(fsData[a]) do out[#out + 1] = { name = n, size = #t, time = 1700000000 } end
    table.sort(out, function(x, y) return x.name > y.name end)
    return out
  end,
  remove = function(a, n)
    use("forge.fs.remove"); local ar = area(a, true)
    if not (ar.rm or a == "replays") then error("forge.fs.remove only works in the replays, bosses and heroes folders", 2) end
    n = fname(ar, n, a, true)
    local had = fsData[a][n] ~= nil; fsData[a][n] = nil; return had
  end,
}
local errSeq = 0
forge.perf = {
  snapshot = function(reset)
    use("forge.perf.snapshot")
    return { uptime = 120.5, window = 60, frames = 3600, frameMs = 16.6, fps = 60.2, totalMs = 1.25,
      mods = { { name = "godmode", avgMs = 0.1, maxMs = 0.6, hooks = 2, ticks = 0, calls = 300, drawCalls = 0, errors = 0 }, { name = "hud", avgMs = 0.4, maxMs = 1.9, hooks = 1, ticks = 0, calls = 60, drawCalls = 12, errors = 0 } } }
  end,
  errors = function(since)
    use("forge.perf.errors")
    if since ~= nil and type(since) ~= "number" then error("bad argument #1 to 'errors' (number expected)", 2) end
    if (since or 0) < 1 then return { { seq = 1, mod = "hud", msg = "attempt to index a nil value", t = 12.5 } } end
    return {}
  end,
}
forge.mods = function() use("forge.mods"); return { { name = "godmode", state = "loaded", hooks = 2, ticks = 0, commands = 1, loadMs = 0.4 }, { name = "broken", state = "failed", error = "syntax error", hooks = 0, ticks = 0, commands = 0, loadMs = 0.1 } } end
local guardOff = { { mod = "chaos", time = 1700000000, reason = "crashed twice", crash = "x" } }
forge.guard = {
  status = function() use("forge.guard.status"); return { enabled = true, lastGood = 1, note = "", disabled = guardOff, history = {} } end,
  restore = function(w) use("forge.guard.restore"); if type(w) ~= "string" then error("bad argument #1", 2) end local n = #guardOff; guardOff = {}; return n end,
  disable = function(m)
    use("forge.guard.disable")
    if type(m) ~= "string" or not m:match("^[%w_%-]+$") or m == "crashguard" then error("forge.guard.disable: not a mod name that can be switched off", 2) end
    return true
  end,
}
-- forge.settings: the loader's own Lua prelude on top of an in-memory store
local function goodName(s, dot) return type(s) == "string" and #s > 0 and #s <= 60 and s:match(dot and "^[%w_%.%-]+$" or "^[%w_%-]+$") ~= nil end
forge.settings = {
  _get = function(mod, key)
    if not goodName(mod) or not goodName(key, true) then error("forge.settings: names may use letters, digits, - and _ (and . in a key), up to 60 characters", 2) end
    local m = settingsRaw[mod]; return m and m[key]
  end,
  _set = function(mod, key, v)
    if not goodName(mod) or not goodName(key, true) then error("forge.settings: names may use letters, digits, - and _ (and . in a key), up to 60 characters", 2) end
    if v ~= nil and type(v) ~= "boolean" and type(v) ~= "number" and type(v) ~= "string" then error("forge.settings.set: a setting holds a boolean, a number or text", 2) end
    settingsRaw[mod] = settingsRaw[mod] or {}; settingsRaw[mod][key] = v
  end,
  _keys = function() return {} end,
}
if D.preludeFile then
  local pf = io.open(D.preludeFile, "rb"); local ptext = pf:read("a"); pf:close()
  local f, err = load(ptext, "=settings", "t", setmetatable({ forge = forge }, { __index = _G }))
  if not f then fail("the settings prelude does not load: " .. tostring(err)) else try("the settings prelude", f) end
  for _, n in ipairs({ "declare", "get", "set", "reset", "onchange", "declared", "definition", "nudge", "format" }) do
    local orig = forge.settings[n]
    if orig then forge.settings[n] = function(...) use("forge.settings." .. n); return orig(...) end end
  end
else
  fail("no settings prelude (loader/proxy.cpp not found)")
end
setmetatable(forge, { __index = function(_, k) error("forge." .. tostring(k) .. " does not exist", 2) end })

-- ---------------------------------------------------------------- the helper mods
local G = {}   -- the sandbox's globals
local RET = {}
local function first(cls) return forge.all(cls)[1] end
local keyBinds = {}
RET["ForgeNet.mode"] = 0; RET["ForgeNet.modeName"] = "single player"; RET["ForgeNet.isHost"] = true; RET["ForgeNet.isClient"] = false
RET["ForgeNet.localPC"] = function() return W.pc end
RET["ForgeNet.controllers"] = function() return W.pc and { W.pc } or {} end
RET["ForgeNet.players"] = function() return W.pc and { { pc = W.pc, name = "Tester", pawn = W.pawn } } or {} end
RET["ForgeNet.isLocalPawn"] = function(p) return p == W.pawn end
RET["ForgeNet.hostOnly"] = true
RET["ForgeNet.first"] = function(cls) return first(cls) end
RET["ForgeMenu.page"] = function(title, build, meta)
  if type(title) ~= "string" or type(build) ~= "function" then error("ForgeMenu.page(title, build [, meta])", 2) end
  reg.pages[#reg.pages + 1] = { title = title, build = build, meta = meta }
end
RET["ForgeMenu.isOpen"] = false; RET["ForgeMenu.theme"] = function() return { { 1, 1, 1 } } end
RET["ForgeMenu.themeByName"] = function(n) return (n == "gold" or n == "ocean" or n == "crimson") and { { 1, 1, 1 } } or nil end
RET["ForgeMenu.state"] = function() return { open = false, page = "main", cursor = 1 } end
RET["ForgeKeys.register"] = function(id, def)
  if type(id) ~= "string" or not id:match("^[%w_]+$") then error("bad binding id", 2) end
  if type(def) ~= "table" then error("ForgeKeys.register(id, def): def must be a table", 2) end
  keyBinds[id] = { default = def.default or "None", key = nil }
  if def.action then reg.actions[#reg.actions + 1] = { id = id, fn = def.action } end
end
RET["ForgeKeys.get"] = function(id) local b = keyBinds[id]; if not b then return "None" end return b.key or b.default end
RET["ForgeKeys.matches"] = function(id, k) local b = keyBinds[id]; local key = b and (b.key or b.default) or "None"; return key ~= "None" and key == k end
RET["ForgeKeys.isBinding"] = function(id) return keyBinds[id] ~= nil end
RET["ForgeKeys.ids"] = function() local l = {}; for id in pairs(keyBinds) do l[#l + 1] = id end table.sort(l) return l end
RET["ForgeKeys.set"] = function(id, k) if keyBinds[id] then keyBinds[id].key = k end end
RET["ForgeKeys.reset"] = function(id) if keyBinds[id] then keyBinds[id].key = nil end end
RET["ForgeKeys.conflicts"] = function() return { "the game uses F9 for screenshot" } end
RET["ForgeJoin.parse"] = function(t)
  local h, p = tostring(t or ""):match("^%s*([%w%.%-]+):?(%d*)%s*$")
  if h and h ~= "" then return h, tonumber(p) or 7777 end
  return nil, "type an address like 203.0.113.5:7777"
end
RET["ForgeJoin.validate"] = function(h, p) if type(h) == "string" and h ~= "" then return h, p or 7777 end return nil, "not a valid address" end
RET["ForgeJoin.join"] = "sent: ClientTravel 127.0.0.1:7777"; RET["ForgeJoin.host"] = "sent: ClientTravel LobbyLevel_Normal?listen"; RET["ForgeJoin.leave"] = "sent: leaving to the menu"
RET["ForgeJoin.leaving"] = false; RET["ForgeJoin.status"] = function() return { mode = "none", netMode = 0, map = "TestLevel", netDriver = netDriver, players = { count = 1, max = 4 } } end
RET["ForgeJoin.snapshot"] = function() return { schema = 1, mode = "none" } end; RET["ForgeJoin.report"] = "mode: none"
RET["ForgeJoin.writeNow"] = function() return false, "the bridge folder is only written while Bridge=1" end
RET["ForgeJoin.modset"] = function() return nil, "modset.json not found" end
RET["ForgeJoin.json"] = function(v) local n = 0; for _ in pairs(type(v) == "table" and v or {}) do n = n + 1 end return '{"mode":"none","n":' .. n .. "}" end
RET["ForgeJoin.parseJson"] = function() return { mode = "none" } end
local mult = {}
RET["ForgeMult.set"] = function(owner, prop, f)
  f = tonumber(f)
  if not f or f ~= f or f <= 0 or f > 1000 then error("ForgeMult.set: factor must be a number above 0 (up to 1000)", 2) end
  mult[prop] = mult[prop] or {}; mult[prop][owner] = f
end
RET["ForgeMult.get"] = function(o, p) return mult[p] and mult[p][o] end
RET["ForgeMult.clear"] = function(o, p) for q, t in pairs(mult) do if p == nil or p == q then t[o] = nil end end end
RET["ForgeMult.effective"] = function(p) local f = 1; for _, v in pairs(mult[p] or {}) do f = f * v end return worldOn and f or nil end
RET["ForgeMult.list"] = function() local l = {}; for p, t in pairs(mult) do for o, f in pairs(t) do l[#l + 1] = { owner = o, prop = p, factor = f } end end return l end
RET["ForgeMult.reset"] = function() mult = {} end
RET["ForgeCache.find"] = function(p) return forge.find(p) end
RET["Dashboard.arm"] = "armed 15"; RET["Dashboard.armed"] = false; RET["Dashboard.command"] = "ok"; RET["Dashboard.names"] = { "god", "heal" }
RET["DamageMeter.snapshot"] = function() return { scope = "wave", total = 1234, dps = 100, players = { { name = "Tester", dmg = 1234, share = 100.0, kills = 5, dps = 100 } } } end
RET["DamageMeter.history"] = {}; RET["DamageMeter.toggle"] = true; RET["DamageMeter.nextScope"] = "level"; RET["DamageMeter.perf"] = { frames = 1 }
RET["CombatHud.toggle"] = true
RET["HostPanel.chat"] = true; RET["HostPanel.find"] = function() return { pc = W.pc, name = "Tester" } end; RET["HostPanel.kick"] = function() return false, "that is you" end
RET["HostPanel.difficulty"] = 2; RET["HostPanel.setDifficulty"] = function() return false, "difficulty is 0 (Easy) to 5 (Ruthless)" end
RET["HostPanel.vote"] = function() return false, "a vote is already running" end
RET["Perks.summary"] = "Perks: 3 points"; RET["Perks.points"] = 3; RET["Perks.bonus"] = 1.1; RET["Perks.list"] = { { id = "dmg1", name = "Power", max = 5 } }
RET["Perks.level"] = 1; RET["Perks.buy"] = function() return false, "not enough points" end; RET["Perks.state"] = { earned = 5, points = 3 }; RET["Perks.respec"] = false
local progressHandlers = {}
RET["Progress.on"] = function(ev, fn, owner)
  if type(ev) ~= "string" or type(fn) ~= "function" then error("Progress.on(event, fn, owner)", 2) end
  progressHandlers[#progressHandlers + 1] = { ev = ev, fn = fn }
end
RET["Progress.run"] = function() if not worldOn then return nil end return { tag = "TEST", wave = 2, final = 10, kills = 4 } end
RET["Progress.isHost"] = true; RET["Progress.tierOf"] = "epic"; RET["Progress.tierIndex"] = 4
RET["Progress.emit"] = function(ev, ...) for _, h in ipairs(progressHandlers) do if h.ev == ev then h.fn(...) end end end
RET["Ach.stat"] = 5; RET["Ach.title"] = ""; RET["Ach.unlocked"] = false; RET["Ach.list"] = { { id = "first", name = "First blood" } }
local unlockHandlers = {}
RET["Ach.onUnlock"] = function(fn) if type(fn) ~= "function" then error("Ach.onUnlock(fn)", 2) end unlockHandlers[#unlockHandlers + 1] = fn end
RET["PerfProbe.sample"] = {}; RET["PerfProbe.last"] = function() return { frameMs = 16.6, totalMs = 1.2, mods = {} } end; RET["PerfProbe.history"] = { {}, {} }; RET["PerfProbe.totalMs"] = 1.2
RET["PerfProbe.cost"] = function(n) if n == "godmode" then return { name = n, avgMs = 0.1, maxMs = 0.5, hooks = 2 } end return nil end
RET["PerfProbe.file"] = { ok = false, why = "Bridge=0" }
RET["WaveScripts.list"] = { "demo" }
RET["WaveScripts.check"] = function(n) if n == "demo" then return { name = n } end return nil, { "no script called " .. tostring(n) } end
RET["WaveScripts.load"] = function(n) if n == "demo" then return true end return false, { "no script called " .. tostring(n) } end
RET["WaveScripts.stop"] = "demo"; RET["WaveScripts.current"] = "demo"; RET["WaveScripts.status"] = { name = "demo", waves = 5 }
local eventHandlers = {}
RET["CustomEnemies.list"] = { { id = "brute", name = "Brute" } }; RET["CustomEnemies.def"] = function(n) if n == "brute" then return { id = "brute" } end return nil end
RET["CustomEnemies.spawn"] = function(n, c) if n == "brute" then return c or 1 end return 0, "no such enemy" end
RET["CustomEnemies.reload"] = 1; RET["CustomEnemies.baseClass"] = "Orc"; RET["CustomEnemies.bosses"] = {}; RET["CustomEnemies.errors"] = { ["bad.lua"] = "not a table" }
RET["CustomEnemies.onEvent"] = function(fn) if type(fn) ~= "function" then error("CustomEnemies.onEvent(fn)", 2) end eventHandlers[#eventHandlers + 1] = fn end
RET["ForgeDefs.parse"] = function(t) if t:find("(", 1, true) then return nil, "line 1: calls are not allowed" end return { name = "Cookbook", health = 2.5, tags = { "a", "b" } } end
RET["ForgeDefs.serialize"] = "return { health = 2.5, name = 'Cookbook' }"; RET["ForgeDefs.write"] = true; RET["ForgeDefs.read"] = {}; RET["ForgeDefs.list"] = { "demo" }; RET["ForgeDefs.remove"] = true
local function makeHelper(group)
  local t = {}
  for _, n in ipairs(D.helpers[group]) do
    local v = RET[group .. "." .. n]
    t[n] = function(...)
      use(group .. "." .. n)
      if type(v) == "function" then return v(...) end
      return v
    end
  end
  return setmetatable(t, { __index = function(_, k) error(group .. "." .. tostring(k) .. " does not exist (not in docs/apilib.js)", 2) end })
end
local function installHelpers() for group in pairs(D.helpers) do G[group] = makeHelper(group) end end
if helpersOn then installHelpers() end

-- ---------------------------------------------------------------- load the example in the sandbox
for _, k in ipairs({ "assert", "error", "ipairs", "next", "pairs", "pcall", "xpcall", "rawequal", "rawget", "rawlen", "rawset", "select", "setmetatable", "getmetatable", "tonumber", "tostring", "type" }) do G[k] = _G[k] end
G._VERSION = _VERSION
G.string, G.table, G.math, G.utf8, G.coroutine = string, table, math, utf8, coroutine
G.os = { time = os.time, clock = os.clock, date = os.date }
G.forge = forge
G.print = forge.log
G._G = G
local f = io.open(file, "rb"); local src = f:read("a"); f:close()
local chunk, err = load(src, "@" .. modName .. ".lua", "t", G)
if not chunk then fail("syntax: " .. tostring(err)) os.exit(0) end
local lok = try("loading", chunk)
loading = false
if not lok then os.exit(0) end
-- registering after the load must raise the loader's error
local okLate, lateErr = pcall(forge.hook, "X.Y", function() end)
if okLate or not tostring(lateErr):find("at the top of the file", 1, true) then fail("forge.hook after loading does not raise the loader's error") end
-- files that load before forgemenu.lua queue their pages: the menu now loads and runs the queue (bare mode)
if not helpersOn and G.ForgeMenuLater then
  G.ForgeMenu = makeHelper("ForgeMenu")
  local q = G.ForgeMenuLater
  for i = 1, #q do try("a queued menu page", q[i]) end
  if #q > 0 then emit("NOTE", "queued " .. #q) end
end

-- ---------------------------------------------------------------- run everything
local function hookArgs(fn)
  fn = fn:lower()
  if fn == "inputkey" then return { { Key = "F7", Event = 0 }, { Key = "F7", Event = 2 }, { Key = "F7", Event = 1 }, { Key = "F8", Event = 0 }, { Key = "Insert", Event = 0 } } end
  if fn == "takedamage" then return { { DamageAmount = 120, EventInstigator = W.pc, DamageCauser = W.enemy1 }, { DamageAmount = 3, EventInstigator = W.pc, DamageCauser = W.enemy1 }, { DamageAmount = 0, EventInstigator = W.pc, DamageCauser = W.enemy1 } } end
  if fn == "postrender" then return { { Canvas = W.canvas } } end
  if fn == "setfinalwavenumber" then return { { theFinalWaveNumber = 10 } } end
  if fn == "wavespawnercreateenemy" then return { { EnemyTemplate = W.arch } } end
  if fn == "died" then return { { Killer = W.pc } } end
  if fn == "serversay" then return { { msg = "!help" } } end
  if fn == "playmovie" then return { { MovieName = "Logo" } } end
  return { {} }
end
local function callObject(spec, self, args)
  local c = setmetatable({ _a = args, _self = self, _spec = spec, _live = true }, CALL)
  return c
end
local function alive(c) if not c._live then error("a call can only be used inside its hook", 3) end end
CALL.__index = {
  get = function(c, n) alive(c); use("call:get"); local v = c._a[n]; if v == nil then error('no argument "' .. tostring(n) .. '" here', 2) end return v end,
  set = function(c, n, v) alive(c); use("call:set"); if c._a[n] == nil then error('no argument "' .. tostring(n) .. '" here', 2) end if v == nil then error("bad argument #2 to 'set'", 2) end c._a[n] = v end,
  list = function(c, n) alive(c); use("call:list"); local v = c._a[n]; if type(v) ~= "table" or isObj(v) then error("not a list", 2) end return v end,
  block = function(c, r) alive(c); use("call:block"); c._blocked = true end,
  self = function(c) alive(c); use("call:self"); return c._self end,
  name = function(c) alive(c); use("call:name"); return c._spec end,
}
local function selfFor(cls)
  if cls then
    for _, o in ipairs(W.list) do if isa(o._c, cls) then return o end end
    return new(cls, {})
  end
  return new("Actor", {})
end
local function runHooks()
  for _, h in ipairs(reg.hooks) do
    local fnName = h.spec:match("([^%.]+)$")
    for _, args in ipairs(hookArgs(fnName)) do
      local copy = {}; for k, v in pairs(args) do copy[k] = v end
      local c = callObject(h.spec, selfFor(h.cls), copy)
      try("hook " .. h.spec, h.fn, c)
      c._live = false
    end
  end
end
local ARGS = { "", "1", "on", "off", "Orc 3", "127.0.0.1:7777", "list", "reset", "yes", "foo bar baz" }
local EXTRA = D.extra
local function runCommands()
  for _, c in ipairs(reg.commands) do
    local list = {}
    for _, a in ipairs(ARGS) do list[#list + 1] = a end
    for _, a in ipairs(EXTRA[c.name] or {}) do list[#list + 1] = a end
    for _, a in ipairs(list) do try("command " .. c.name .. " '" .. a .. "'", c.fn, a) end
  end
end
local function runTicks() for _, t in ipairs(reg.ticks) do for _ = 1, 3 do try("per-frame code", t, 0.016) end end end
local function runPages()
  for _, p in ipairs(reg.pages) do
    local okb, rows = try("menu page " .. p.title, p.build)
    if okb then
      if type(rows) ~= "table" or #rows == 0 then fail("menu page " .. p.title .. " returned no rows") else
        for i, r in ipairs(rows) do
          if type(r.label) ~= "function" then fail("menu page " .. p.title .. ": row " .. i .. " label must be a function") else
            try("menu row label", r.label)
            for _, k in ipairs({ "hint", "enter", "left", "right" }) do if r[k] ~= nil then try("menu row " .. k, r[k]) end end
          end
        end
      end
    end
  end
end
local function runKeys()
  for _, a in ipairs(reg.actions) do
    local okk, res = try("hotkey " .. a.id, a.fn)
    if okk and res ~= nil and type(res) ~= "string" and res ~= false then fail("hotkey " .. a.id .. " must return text, false or nothing") end
  end
end
local function runHandlers()
  for _, h in ipairs(progressHandlers) do try("run event " .. h.ev, h.fn, { wave = 2, kills = 3 }) end
  for _, fn in ipairs(unlockHandlers) do try("unlock handler", fn, { id = "first", name = "First blood" }) end
  for _, fn in ipairs(eventHandlers) do try("custom enemy handler", fn, "spawn", {}) end
end
local function round()
  runHooks(); runCommands(); runTicks(); runPages(); runKeys(); runHandlers()
  for _ = 1, 8 do advance(0.6) end
  advance(30)
  runHooks(); runCommands(); runPages(); runKeys(); runHandlers()
end
round()
-- helpers that other examples call on a settings change and the like are driven by the commands; a second world: the hero is gone
if worldOn then
  W.list = {}; W.pawn, W.pc, W.enemy1 = nil, nil, nil
  worldOn = false
  runHooks(); runCommands(); runPages(); runKeys()
  advance(5)
end
for n in pairs(used) do emit("USE", n) end
emit("DONE", tostring(#reg.hooks), tostring(#reg.commands), tostring(#reg.ticks))
`;

// ---------------------------------------------------------------- Node side
const toLua = v => {
  if (Array.isArray(v)) return '{' + v.map(toLua).join(',') + '}';
  if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => '[' + JSON.stringify(k) + ']=' + toLua(x)).join(',') + '}';
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
};
function findBin(cands) {
  for (const c of cands.filter(Boolean)) {
    const r = spawnSync(c, ['-v'], { encoding: 'utf8' });
    if (r.status === 0 && /Lua 5\.4/.test((r.stdout || '') + (r.stderr || ''))) return c;
  }
  return null;
}
const T = (process.env.LUA_BIN || os.homedir() + '\\tools\\lua-5.4.9\\bin') + '\\';
const lua = findBin([process.env.LUA, T + 'lua.exe', 'lua5.4', 'lua']);
console.log(lua ? 'Lua 5.4: ' + lua : 'no Lua 5.4 binary: only the static checks run');

const mods = builder.readCookbook();
ok(mods.length >= 60, 'the cookbook has at least 60 mods (' + mods.length + ')');
const api = apilib.PROXY && fs.existsSync(apilib.PROXY) ? apilib.load() : null;

// the prelude that the loader runs for forge.settings
let prelude = null;
if (api) { const m = /SettingsPrelude\s*=\s*R"LUA\(([\s\S]*?)\)LUA";/.exec(fs.readFileSync(apilib.PROXY, 'utf8')); if (m) prelude = m[1]; }
ok(!api || prelude, 'the settings prelude was found in loader/proxy.cpp');

const helpers = {}; for (const [g, info] of Object.entries(apilib.HELPERS)) helpers[g] = Object.keys(info.names);
// extra argument strings for commands whose branches the generic list does not reach
const EXTRA = {
  netstatus: ['forget'], keyinfo: ['bind', 'reset', 'none'], enemyx: ['2', 'off', 'reset', 'abc', '0', '-3'], dash: ['arm', 'god true', 'heal', 'nope'],
  dmg: ['next', 'toggle', 'reset', 'history', 'hud'], hosttool: ['say hello', 'diff', 'diff 3', 'vote 2', 'kick Tester', 'kick nobody'],
  perkinfo: [''], perkgive: ['2'], perkboon: ['1.5', 'off'], perkreset: ['confirm', 'restore'], runinfo: ['end', 'emit'], achinfo: ['best', 'title'],
  cost: ['sample', 'godmode', 'nomod'], wavescript: ['check demo', 'load demo', 'check nope', 'load nope', 'stop'], foe: ['reload', 'brute 3', 'ghost', 'brute'],
  datatest: [''], optset: ['settingstour speed 2', 'settingstour speed fast', 'settingstour mode b', 'settingstour mode zzz', 'settingstour enabled false', 'nomod nokey 1'],
  optnudge: ['settingstour speed +', 'settingstour speed -', 'settingstour mode -', 'settingstour enabled +'], opts: ['settingstour'], optreset: ['settingstour speed', 'settingstour mode'], replaycopy: ['demo', 'nothing'], replaydelete: ['demo-copy', 'demo', 'other-copy'],
  guard: ['restore all', 'restore chaos', 'off hud', 'off crashguard', 'off bad!name'], netdriver: ['ip', 'steam', 'wifi'], describe: ['DunDefPlayer health', 'Nonsense', 'Main'],
  arch: ['Ogre', 'Goblin'], addr: ['203.0.113.5:7777', 'bad host!', ''], mpjoin: ['203.0.113.5:7777', 'bad host!'], hostmap: ['CrystalArea1', 'bad map!'], leave: ['force'],
  countdown: ['3', '0', '999'], textsize: ['hello world'], listtour: ['yes', 'no'], entries: [''], entrydouble: [''], whois: [''], heal: [''], nest: [''],
  hostmap_: [], savedcount: [''], modstate: [''], moderrors: ['', ''], cursor: [''], crashtest: [''], datafiles: [''], tour: [''], mpstatus: [''], mpjson: [''], mpwrite: [''], modset: [''],
  swap: ['on'], clock: [''], spawn: ['Ogre 3', 'Nothing 1'], skipbuild: [''],
};
const GROUPS_REQUIRED = {   // helper functions that must be executed by an example (the rest are documented and checked against the helper source)
  ForgeNet: null, ForgeMenu: null, ForgeKeys: ['register', 'get', 'matches', 'isBinding', 'ids', 'set', 'reset', 'conflicts', 'capturing'], ForgeJoin: null, ForgeMult: null, ForgeCache: null,
  Dashboard: null, DamageMeter: null, CombatHud: ['toggle'], HostPanel: ['chat', 'find', 'kick', 'difficulty', 'setDifficulty', 'vote', 'voteState'], Perks: null, Progress: null, Ach: null,
  PerfProbe: null, WaveScripts: null, CustomEnemies: ['list', 'def', 'spawn', 'reload', 'baseClass', 'bosses', 'errors', 'onEvent'], ForgeDefs: null,
};
const NOT_EXECUTED = new Set(['list:clear']);   // empties a game list: nothing safe to clear; documented only

const dataFile = path.join(work, 'data.lua');
const preludeFile = path.join(work, 'prelude.lua');
if (prelude) fs.writeFileSync(preludeFile, prelude);
const hooksOk = new Set(PROVEN_HOOKS.map(h => h.toLowerCase())), callsOk = new Set(PROVEN_CALLS);
fs.writeFileSync(dataFile, 'return ' + toLua({
  props: Object.fromEntries(PROVEN_PROPS.map(p => [p, true])), calls: Object.fromEntries(PROVEN_CALLS.map(p => [p, true])),
  helpers, extra: EXTRA, preludeFile: prelude ? preludeFile : false,
}));
const driver = path.join(work, 'driver.lua');
fs.writeFileSync(driver, DRIVER);

const stripComments = s => s.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, '').replace(/--[^\n]*/g, '');
const executed = new Set();
for (const m of mods) {
  const id = m.name + '.lua';
  const code = stripComments(m.src);
  // ---- static
  ok(m.title && m.level && m.what && m.uses, id + ' has Title / Level / What it does / Uses');
  ok(m.src.split('\n').length <= 80, id + ' stays small (' + m.src.split('\n').length + ' lines)');
  ok(!/\b(os\.execute|io\.|require|dofile|loadfile)|(^|[^.\w])load\(/.test(code), id + ' uses only the sandboxed libraries');
  const regs = [...code.matchAll(/forge\.(hook|after|command)\(\s*"([^"]+)"/g)].map(x => [x[1], x[2]]);
  for (const [kind, name] of regs) if (kind !== 'command') ok(hooksOk.has(name.toLowerCase()), `${id}: hook ${name} is not one that a bundled mod uses in the game`);
  for (const x of code.matchAll(/forge\.callx?\(\s*[\w.]+\s*,\s*"(\w+)"/g)) ok(callsOk.has(x[1]), `${id}: game function ${x[1]} is not one a bundled mod calls`);
  for (const x of code.matchAll(/pcall\(forge\.callx?,\s*[\w.]+\s*,\s*"(\w+)"/g)) ok(callsOk.has(x[1]), `${id}: game function ${x[1]} is not one a bundled mod calls`);
  for (const x of code.matchAll(/:(?:get|set|list|array|struct)\(\s*"([A-Za-z_]\w*)"/g)) ok(PROVEN_PROPS.includes(x[1]) || /^[A-Z]$|^(X|Y|Z)$/.test(x[1]), `${id}: property ${x[1]} is not one that a bundled mod reads in the game`);
  for (const x of code.matchAll(/\b(Forge\w+|Perks|Progress|Ach|PerfProbe|WaveScripts|CustomEnemies|ForgeDefs|DamageMeter|CombatHud|HostPanel|Dashboard)\.(\w+)/g))
    if (helpers[x[1]]) ok(helpers[x[1]].includes(x[2]), `${id}: ${x[1]}.${x[2]} does not exist (docs/apilib.js)`);
  if (!lua) continue;
  // ---- run in the three worlds
  const seenReg = new Set(); let total = 0;
  for (const mode of ['full', 'bare', 'empty']) {
    const r = spawnSync(lua, [driver, path.join(ROOT, 'docs', 'cookbook', m.file), mode, dataFile, m.name], { encoding: 'utf8', timeout: 120000 });
    const lines = (r.stdout || '').split(/\r?\n/).filter(Boolean);
    const errs = lines.filter(l => l.startsWith('ERR\t')).map(l => l.slice(4));
    ok(r.status === 0 && !errs.length, `${id} [${mode}]: ${errs.slice(0, 3).join(' | ') || (r.stderr || '').trim().slice(0, 300) || 'exit ' + r.status}`);
    ok(lines.some(l => l.startsWith('DONE\t')) || errs.length, `${id} [${mode}] ran to the end`);
    for (const l of lines) {
      const p = l.split('\t');
      if (p[0] === 'REG') { seenReg.add(p[1] + ' ' + p[2].toLowerCase()); total++; }
      if (p[0] === 'USE') executed.add(p[1]);
    }
  }
  ok(total > 0, id + ' registers a hook, command, per-frame function or timer');
  for (const [kind, name] of regs) ok(seenReg.has((kind === 'command' ? 'command' : kind) + ' ' + name.toLowerCase()), `${id}: ${kind} ${name} is in the source but was not registered while loading`);
}

// ---------------------------------------------------------------- coverage: every function of the API pages is executed by an example
if (lua && api) {
  const need = [];
  for (const n of api.forge.map(e => e.name)) need.push('forge.' + n);
  for (const [g, pre] of [['object', 'obj:'], ['call', 'call:'], ['struct', 'struct:'], ['list', 'list:']]) for (const n of api[g].map(e => e.name)) need.push(pre + n);
  const nsText = fs.readFileSync(path.join(ROOT, 'docs', 'apilib.js'), 'utf8');
  for (const x of nsText.matchAll(/\['(forge\.(?:fs|perf|guard|settings)\.\w+)\(|\['(forge\.mods)\(\)/g)) need.push(x[1] || x[2]);
  for (const [g, only] of Object.entries(GROUPS_REQUIRED)) for (const n of (only || helpers[g])) need.push(g + '.' + n);
  const missing = [...new Set(need)].filter(n => !executed.has(n) && !NOT_EXECUTED.has(n));
  ok(missing.length === 0, 'these API functions are not executed by any cookbook example: ' + missing.join(', '));
  console.log('coverage: ' + (new Set(need).size - missing.length) + ' of ' + new Set(need).size + ' API functions are executed by the examples');
  // the reference pages name every function
  const pages = ['api-forge', 'api-handles', 'api-mods'].map(s => { const f = path.join(ROOT, 'docs', s + '.md'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; });
  ok(pages.every(p => p.length > 500), 'the API pages api-forge, api-handles and api-mods exist');
  const [pForge, pHandles, pMods] = pages;
  // a function is documented when its page names it: forge.* and the handle methods by full name (s: is the struct handle), a helper function inside that helper's section
  const sections = {}; for (const part of pMods.split(/^## /m)) for (const g of (part.split('\n')[0].match(/[A-Z]\w+/g) || [])) sections[g] = (sections[g] || '') + part;   // a heading names one or several helpers
  const absent = [...new Set(need)].filter(n => {
    if (/^forge\./.test(n)) return !pForge.includes(n);
    if (/^(obj|call|list):/.test(n)) return !pHandles.includes(n);
    if (/^struct:/.test(n)) return !pHandles.includes(n) && !pHandles.includes('s:' + n.slice(7));
    const [g, f] = n.split('.'); const sec = sections[g] || ''; return !new RegExp('\\b' + f + '\\b').test(sec);
  });
  ok(absent.length === 0, 'these functions are missing from docs/api-*.md: ' + absent.join(', '));
}

// ---------------------------------------------------------------- the pages only point at examples that exist
{
  const exists = new Set(mods.map(m => m.name));
  const pages = fs.readdirSync(path.join(ROOT, 'docs')).filter(f => /^(api-.*|mod-author-guide|recipes)\.md$/.test(f) && f !== 'api-reference.md');
  ok(pages.includes('mod-author-guide.md') && pages.includes('recipes.md'), 'mod-author-guide.md and recipes.md exist');
  let refs = 0;
  for (const f of pages) {
    const t = fs.readFileSync(path.join(ROOT, 'docs', f), 'utf8');
    for (const x of t.matchAll(/cookbook\/([a-z0-9-]+)\.lua/g)) { refs++; ok(exists.has(x[1]), `${f} points at cookbook/${x[1]}.lua, which does not exist`); }
  }
  ok(refs >= 40, 'the pages point at many examples (' + refs + ')');
  // every cookbook example is mentioned by at least one page (api pages, guide or recipes)
  const text = pages.map(f => fs.readFileSync(path.join(ROOT, 'docs', f), 'utf8')).join('\n') + fs.readFileSync(path.join(ROOT, 'docs', 'cookbook.md'), 'utf8').slice(0, 0);
  const lonely = mods.filter(m => !text.includes('cookbook/' + m.name + '.lua')).map(m => m.name);
  console.log('examples not named by any api/guide/recipe page (still listed in the cookbook): ' + (lonely.length ? lonely.join(', ') : 'none'));
}

console.log(`${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
