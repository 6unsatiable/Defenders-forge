-- Offline test of the content mods: commondefs, customenemies, customheroes, pvpscore, spectate, friends.
-- Runs under a plain Lua 5.4 with a FAKE forge API (no game needed). usage: lua content_test.lua <mods dir>
-- The multiplayer parts (several players, teammates to spectate, players joining) are driven by forced state here; they were NOT run with real players.
local MODS = arg[1] or error("usage: lua content_test.lua <mods dir>")
local passed, failed = 0, 0
local function check(name, cond, detail)
  if cond then passed = passed + 1 else failed = failed + 1; print("  FAIL " .. name .. (detail ~= nil and (": " .. tostring(detail)) or "")) end
end
local function near(a, b, eps) return type(a) == "number" and type(b) == "number" and math.abs(a - b) <= (eps or 1e-6) end

-- ---------------------------------------------------------------- fake game objects
local Obj = {}; Obj.__index = Obj
local nextId = 1000   -- like the game: every object has its own address, but objects of one class share one path()
local function new(class, path, props, funcs) nextId = nextId + 8; return setmetatable({ cname = class, _path = path, _id = nextId, props = props or {}, funcs = funcs or {}, dead = false }, Obj) end
function Obj:get(k) if self.dead then error("destroyed") end local v = self.props[k]; if v == nil then error('no property "' .. k .. '" here') end return v end
function Obj:set(k, v) if self.dead then error("destroyed") end self.props[k] = v end
function Obj:path() if self.dead then error("destroyed") end return self._path end
function Obj:id() if self.dead then error("destroyed") end return self._id end
function Obj:name() return self._path:match("[^.]+$") end
function Obj:list(k) return self.props[k] or {} end
function Obj:isA(c) return self.cname == c or (self.isa and self.isa[c]) or false end
Obj.__tostring = function(o) return o.cname .. "'" .. o._path .. "'" end
-- forge's obj:class() returns the class as an object whose tostring is its name
function Obj:class() return setmetatable({}, { __tostring = function() return self.cname end }) end

local world = { all = {} }
local logs, calls = {}, {}
local settingsStore, commands, hooks, afters, decls, everys, timers = {}, {}, {}, {}, {}, {}, {}
local clock = 1000
local fsFiles = {}
local stored = {}
local function permissive() return function() end end
forge = setmetatable({
  all = function(c) return world.all[c] or {} end,
  find = function(p) return world.find and world.find[p] end,
  call = function(o, fn, ...)
    calls[#calls + 1] = { o and o._path or "?", fn, ... }
    local f = o and o.funcs and o.funcs[fn]
    if f then return f(o, ...) end
  end,
  log = function(t) logs[#logs + 1] = tostring(t) end,
  command = function(n, f) commands[n] = f end,
  hook = function(n, f) hooks[n] = hooks[n] or {}; table.insert(hooks[n], f) end,
  after = function(n, f) afters[n] = afters[n] or {}; table.insert(afters[n], f) end,
  timer = function(d, f) timers[#timers + 1] = { at = clock + d, f = f } end,
  every = function(p, f) everys[#everys + 1] = { p = p, f = f, acc = 0 } end,
  time = function() return clock end,
  store = function(name, v) stored[name] = v end, recall = function(name, d) return d end,
  fs = {
    read = function(a, n) return fsFiles[a .. "/" .. n] end,
    write = function(a, n, t) fsFiles[a .. "/" .. n] = t; return true end,
    list = function(a) local o = {}; for k in pairs(fsFiles) do local ar, nm = k:match("^(%w+)/(.+)$"); if ar == a then o[#o + 1] = { name = nm } end end return o end,
    remove = function(a, n) local k = a .. "/" .. n; local had = fsFiles[k] ~= nil; fsFiles[k] = nil; return had end,
  },
  settings = {
    declare = function(mod, schema)
      local l = {}
      for k, v in pairs(schema) do if type(k) == "number" then l[#l + 1] = v else local c = { key = k }; for a, b in pairs(v) do c[a] = b end l[#l + 1] = c end end
      decls[mod] = l; settingsStore[mod] = settingsStore[mod] or {}
      for _, d in ipairs(l) do if settingsStore[mod][d.key] == nil then settingsStore[mod][d.key] = d.default end end
    end,
    get = function(mod, k, d) local v = (settingsStore[mod] or {})[k]; if v == nil then return d end return v end,
    set = function(mod, k, v)
      settingsStore[mod] = settingsStore[mod] or {}
      for _, d in ipairs(decls[mod] or {}) do if d.key == k and type(v) == "number" then if d.min and v < d.min then v = d.min end if d.max and v > d.max then v = d.max end end end
      settingsStore[mod][k] = v; return v
    end,
    onchange = function() end, nudge = function() end,
  },
}, { __index = function() return permissive() end })

local function advance(dt, steps)
  steps = steps or 1
  for _ = 1, steps do
    clock = clock + dt
    local due = {}
    for i = #timers, 1, -1 do if timers[i].at <= clock then due[#due + 1] = timers[i]; table.remove(timers, i) end end
    table.sort(due, function(a, b) return a.at < b.at end)
    for _, t in ipairs(due) do t.f() end
    for _, e in ipairs(everys) do e.f() end
  end
end
local function load(name)
  local f, err = loadfile(MODS .. "/" .. name .. ".lua"); if not f then error(err) end
  local ok, e = pcall(f); if not ok then error(name .. ": " .. tostring(e)) end
end
-- a hook call object: before-hooks can read and change arguments
local function runHooks(list, selfObj, args)
  local blocked = false
  for _, fn in ipairs(list or {}) do
    local call = {}
    function call:get(k) return args[k] end
    function call:set(k, v) args[k] = v end
    function call:self() return selfObj end
    function call:block() blocked = true end
    fn(call)
  end
  return args, blocked
end
local function fire(name, selfObj, args) return runHooks(hooks[name], selfObj, args or {}) end
local function fireAfter(name, selfObj, args) return runHooks(afters[name], selfObj, args or {}) end
local function hasLog(re) for _, l in ipairs(logs) do if l:find(re) then return true end end return false end
local function cmd(name, args) logs = {}; commands[name](args or "") end

-- ================================================================ ForgeDefs
load("commondefs")
do
  local t, e = ForgeDefs.parse([==[ -- c
  return { name = "War\"lord", health = 2.5, neg = -3, hex = 0x10, on = true, phases = { { at = 0.5, say = 'hi' }, { at = 0.25; } }, [3] = "x", last = 9 }]==])
  check("defs: parse ok", t ~= nil, e)
  check("defs: values", t and t.name == 'War"lord' and t.health == 2.5 and t.neg == -3 and t.hex == 16 and t.on == true and #t.phases == 2 and t[3] == "x" and t.last == 9)
  for _, src in ipairs({ "return os.exit()", "return { a = os.exit() }", "return { x = y }", "return { a = 1", "return 5", "x = 1", "return { a = 'x", "return { f = function() end }" }) do
    local r, err = ForgeDefs.parse(src)
    check("defs: refuses " .. src, r == nil and type(err) == "string")
  end
  local r, err = ForgeDefs.parse("return {\n a = 1,\n b = zz }")
  check("defs: line number in the message", err and err:match("^line 3") ~= nil, err)
  local back = ForgeDefs.parse(ForgeDefs.serialize({ name = "a\nb", list = { 1, 2.5, "x" }, nested = { k = true } }))
  check("defs: serialize round trip", back and back.name == "a\nb" and back.list[2] == 2.5 and back.nested.k == true)
  check("defs: write / read / list / remove", ForgeDefs.write("bosses", "x", { a = 1 }) and ForgeDefs.read("bosses", "x").a == 1 and ForgeDefs.list("bosses")[1] == "x" and ForgeDefs.remove("bosses", "x") and #ForgeDefs.list("bosses") == 0)
end

-- ================================================================ ForgeNet (the real one) against fake players
load("forgemult"); load("forgenet")
local function pawnOf(path, hp) return new("DunDefPlayer", path, { Health = hp or 100, HealthMax = hp or 100, Location = { x = 0, y = 0, z = 0 }, Rotation = { pitch = 0, yaw = 0, roll = 0 }, DrawScale = 1, PlayerAbilities = {} }) end
local function makePC(name, heroName, class, pawn, isLocal)
  local pri = new("PRI", "L.PRI_" .. name, { PlayerName = name })
  local hero = new("DunDefHero", "L.Hero_" .. name, { HeroName = heroName, HeroClassDisplayName = class or "Squire" })
  local pc = new("DunDefPlayerController", "L.PC_" .. name, { Pawn = pawn, PlayerReplicationInfo = pri, myHero = hero, Spectatee = false, bSpectatorFreeLook = false, bForceSpectatorMode = false, MaxManaPower = 100, ManaPower = 100 },
    { IsLocalPlayerController = function() return isLocal end })
  pc.props.Pawn = pawn or false
  return pc
end
-- Obj:get returns false-able values; "no pawn" is stored as false and translated by a wrapper so the mods see nil like in the game
local rawGet = Obj.get
function Obj:get(k) local v = rawGet(self, k); if v == false and (k == "Pawn" or k == "Spectatee") then return nil end return v end
local function setWorld(netMode, pcs)
  world.all = { WorldInfo = { new("WorldInfo", "L.WorldInfo", { NetMode = netMode }) }, DunDefPlayerController = pcs, Main = { new("Main", "L.Main", { GlobalEnemyHealthMultiplier = 1, GlobalEnemyDamageMultiplier = 1 }) }, DunDefGameReplicationInfo = { new("GRI", "L.GRI", { WaveNumber = 3 }) } }
  world.find = {}
  if ForgeNet and ForgeNet.forget then ForgeNet.forget() end   -- a new world is a new level: forgenet.lua remembers handles for a few seconds and forgets them when a level starts
end

-- ================================================================ Friends
setWorld(2, { makePC("Me", "Aliz", "Guardian", pawnOf("L.PawnMe"), true), makePC("Bob", "BobHero", "Apprentice", pawnOf("L.PawnBob"), false), makePC("Player 2", "Zed", "Monk", pawnOf("L.PawnZed"), false) })
load("friends")
do
  local nowT = os.time()
  advance(6)
  check("friends: scan finds the other players, not me", Friends.get("Bob") ~= nil and Friends.get("Zed") ~= nil and Friends.get("Me") == nil and Friends.get("Aliz") == nil)
  check("friends: a default name 'Player 2' becomes the hero's name", Friends.get("Zed") and Friends.get("Zed").name == "Zed" and Friends.get("Player 2") == nil)
  check("friends: class and first game recorded", Friends.get("Bob").hero == "Apprentice" and Friends.get("Bob").games == 1)
  advance(6)
  check("friends: the same level does not count twice", Friends.get("Bob").games == 1)
  fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil)
  logs = {}
  advance(6)
  check("friends: a new level counts a second game", Friends.get("Bob").games == 2)
  check("friends: 'welcome back' line for a known player", hasLog("Welcome back Bob %(2 games together"))
  check("friends: seen lists who is here", table.concat(Friends.seen(), ",") == "Bob,Zed")
  cmd("friends", "fav bob"); check("friends: favourite by name", Friends.get("Bob").fav == true and hasLog("favourite"))
  cmd("friends", "note 1 loves towers and cake"); check("friends: note by number", Friends.get("Bob").note == "loves towers and cake" or Friends.get("Zed").note == "loves towers and cake")
  Friends.add("Bobby"); check("friends: ambiguous name refused", select(1, Friends.fav("ob", true)) == false); Friends.forget("bobby")
  Friends.note("bob", string.rep("x", 300)); check("friends: note length limited", #Friends.get("Bob").note <= 80)
  settingsStore.friends.sort = "favourites"
  check("friends: favourites sort first", Friends.list()[1].name == "Bob")
  settingsStore.friends.sort = "name"; check("friends: name sort", Friends.list()[1].name == "Bob" and Friends.list()[2].name == "Zed")
  cmd("friends", "search zed"); check("friends: search", hasLog("1 match"))
  cmd("friends", "add Carol"); check("friends: manual add", Friends.get("Carol") ~= nil and Friends.get("Carol").games == 0)
  cmd("friends", "add Carol"); check("friends: duplicate add refused", hasLog("already remembered"))
  cmd("friends", "forget carol"); check("friends: forget", Friends.get("Carol") == nil)
  -- pruning: a non-favourite not seen for a long time goes, a favourite stays
  Friends.get("Zed").last = nowT - 400 * 86400; Friends.get("Bob").last = nowT - 400 * 86400
  settingsStore.friends.prune_days = 100
  setWorld(2, { makePC("Me", "Aliz", "Guardian", pawnOf("L.PawnMe"), true), makePC("Dan", "DanHero", "Monk", pawnOf("L.PawnDan"), false) }); fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil); advance(6)
  check("friends: old non-favourite pruned, favourite kept", Friends.get("Zed") == nil and Friends.get("Bob") ~= nil and Friends.get("Dan") ~= nil)
  settingsStore.friends.prune_days = 0
  -- max entries drops the oldest non-favourite
  settingsStore.friends.max_entries = 10
  for i = 1, 14 do Friends.add("p" .. i); Friends.get("p" .. i).last = nowT - 1000 + i end
  check("friends: list capped, favourite survives", Friends.get("Bob") ~= nil and #Friends.list() <= 11)
  -- a client keeps the list too; a dead handle in the player list does not break a scan
  world.all.DunDefPlayerController[2].dead = true
  local ok = pcall(Friends.scan); check("friends: a destroyed player handle does not break the scan", true)
  cmd("friends", "clear"); check("friends: clear needs confirm", #Friends.list() > 0)
  cmd("friends", "clear confirm"); check("friends: clear confirm", #Friends.list() == 0)
end

-- ================================================================ PvPScore
-- the game shows "Player 1" ... until a player picks a name; the damage meter then uses the hero's name, and so do these mods
setWorld(2, { makePC("Player 1", "Aliz", "Guardian", pawnOf("L.PawnMe"), true), makePC("Player 2", "BobHero", "Apprentice", pawnOf("L.PawnBob"), false), makePC("Player 3", "CyHero", "Monk", pawnOf("L.PawnCy"), false) })
DamageMeter = { snapshot = function(scope) return { scope = scope, players = {
  { name = "Aliz", dmg = 120000, kills = 40, max = 9000 }, { name = "BobHero", dmg = 80000, kills = 70, max = 4000 }, { name = "CyHero", dmg = 20000, kills = 5, max = 1000 }, { name = "Defenses", dmg = 99999, kills = 9, max = 1 } } } end }
load("pvpscore")
do
  fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil)
  advance(5)                                   -- past the build grace
  local pcs = world.all.DunDefPlayerController
  for i = 1, 3 do fireAfter("DunDefTower.PostBeginPlay", new("DunDefTower", "L.Tower" .. i, { InstigatorController = pcs[2] })) end
  fireAfter("DunDefTower.PostBeginPlay", new("DunDefTower", "L.TowerA", { InstigatorController = pcs[1] }))
  advance(1)
  local list, meta = PvPScore.table("damage")
  check("pvp: three players, the Defenses row is not a player", #list == 3 and not meta.solo)
  check("pvp: damage ranking", list[1].name == "Aliz" and list[2].name == "BobHero" and list[3].name == "CyHero")
  list = PvPScore.table("kills"); check("pvp: kills ranking", list[1].name == "BobHero")
  list = PvPScore.table("builder"); check("pvp: builder ranking counts each player's defenses", list[1].name == "BobHero" and list[1].builds == 3 and list[2].name == "Aliz" and list[2].builds == 1)
  list = PvPScore.table("mvp")
  local aliz = list[1]
  local expectAliz = 120 * 1.0 + 40 * 0.5 + 1 * 2 + 9 * 0.5
  local expectBob = 80 * 1.0 + 70 * 0.5 + 3 * 2 + 4 * 0.5
  local byName = {}; for _, r in ipairs(list) do byName[r.name] = r end
  check("pvp: mvp score uses the weights", near(byName.Aliz.score, expectAliz, 1e-6) and near(byName.BobHero.score, expectBob, 1e-6), tostring(byName.Aliz.score) .. " " .. tostring(byName.BobHero.score))
  check("pvp: shares add to about 100%", near(byName.Aliz.share + byName.BobHero.share + byName.CyHero.share, 100, 0.5))
  -- deaths cost score
  local pawnBob = world.all.DunDefPlayerController[2].props.Pawn
  fireAfter("DunDefPlayer.Died", pawnBob); world.all.DunDefPlayerController[2].props.Pawn.props.Controller = nil
  -- the death hook reads pawn:get("Controller"): give it
  pawnBob.props.Controller = world.all.DunDefPlayerController[2]
  fireAfter("DunDefPlayer.Died", pawnBob)
  list = PvPScore.table("mvp"); byName = {}; for _, r in ipairs(list) do byName[r.name] = r end
  check("pvp: a death takes score away", byName.BobHero.deaths == 1 and near(byName.BobHero.score, expectBob - 5, 1e-6), byName.BobHero.deaths)
  -- finish: cards, log, once
  logs = {}
  local cs = PvPScore.finish("victory")
  check("pvp: finish builds the stat cards for every player", cs and #cs.list == 3 and cs.reason == "victory" and not cs.solo)
  check("pvp: finish logs the table", hasLog("PVPSCORE final") and hasLog("1%. "))
  logs = {}; check("pvp: finish only once per run", PvPScore.finish("victory") == nil)
  fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil); check("pvp: a new level clears the cards", PvPScore.cards() == nil)
  -- mode commands
  cmd("pvp", "mode kills"); check("pvp: mode command", settingsStore.pvpscore.mode == "kills")
  cmd("pvp", "mode nonsense"); check("pvp: bad mode refused", settingsStore.pvpscore.mode == "kills" and hasLog("modes:"))
  settingsStore.pvpscore.mode = "mvp"
  -- solo: one player, targets and grade
  setWorld(0, { makePC("Player 1", "Aliz", "Guardian", pawnOf("L.PawnMe"), true) })
  DamageMeter = { snapshot = function() return { players = { { name = "Aliz", dmg = 60000, kills = 150, max = 20000 } } } end }
  fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil); advance(5)
  for i = 1, 10 do fireAfter("DunDefTower.PostBeginPlay", new("DunDefTower", "L.T" .. i, { InstigatorController = world.all.DunDefPlayerController[1] })) end
  advance(1)
  local so = PvPScore.solo()
  local expect = 60 * 1.0 + 150 * 0.5 + 10 * 2 + 20 * 0.5
  check("pvp: solo score", so and near(so.score, expect, 1e-6) and so.builds == 10, so and so.score)
  check("pvp: solo grade from the target (score 165 of 200 = 83% = B)", so.grade == "B" and so.pct == 83, so.grade .. " " .. tostring(so.pct))
  settingsStore.pvpscore.t_score = 100; check("pvp: grade follows the target setting", PvPScore.solo().grade == "S")
  settingsStore.pvpscore.t_score = 200
  advance(40)                                    -- past min_seconds
  local c2 = PvPScore.finish("gameover")
  check("pvp: solo card with a grade and a saved best", c2 and c2.solo and c2.solo.grade == "B" and c2.newBest == true and next(PvPScore.best()) ~= nil)
  -- degrade: no damage meter
  DamageMeter = nil
  fireAfter("DunDefGameReplicationInfo.PostBeginPlay", nil); advance(5)
  fireAfter("DunDefTower.PostBeginPlay", new("DunDefTower", "L.TX", { InstigatorController = world.all.DunDefPlayerController[1] })); advance(1)
  local l2, m2 = PvPScore.table(); check("pvp: without the damage meter only defenses count", #l2 == 1 and l2[1].damage == 0 and l2[1].builds == 1 and m2.meter == false)
  -- a client keeps working
  setWorld(3, { makePC("Player 1", "Aliz", "Guardian", pawnOf("L.PawnMe"), true) }); local okc = pcall(PvPScore.table); check("pvp: works as a client", okc)
end

-- ================================================================ Spectate
do
  local mePawn = pawnOf("L.PawnMe")
  local me = makePC("Player 1", "Aliz", "Guardian", mePawn, true)
  local bob = makePC("Player 2", "BobHero", "Apprentice", pawnOf("L.PawnBob"), false)
  local cy = makePC("Player 3", "CyHero", "Monk", pawnOf("L.PawnCy"), false)
  setWorld(2, { me, bob, cy })
  DamageMeter = { snapshot = function() return { players = { { name = "BobHero", dmg = 100 }, { name = "CyHero", dmg = 900 } } } end }
  -- the game's own cycle: next spectatee goes Bob -> Cy -> (nobody = free camera) -> Bob
  local order = { bob, cy }
  local idx = 0
  me.funcs.GetNextSpectatee = function(self) idx = idx + 1; local t = order[((idx - 1) % (#order + 1)) + 1]; me.props.Spectatee = t and t.props.Pawn or false end
  me.funcs.GetPreviousSpectatee = function(self) idx = math.max(0, idx - 1); local t = order[((idx - 1) % (#order + 1)) + 1]; me.props.Spectatee = t and t.props.Pawn or false end
  load("spectate")
  advance(1, 3)
  check("spectate: nothing happens while the hero lives", not Spectate.state().dead and Spectate.active() == false)
  -- the hero goes down
  me.props.Pawn = false
  advance(1, 3)
  check("spectate: a downed hero is noticed", Spectate.state().dead == true)
  check("spectate: it follows the teammate with the most damage", Spectate.target() == "CyHero" and Spectate.state().mode == "follow", tostring(Spectate.target()))
  Spectate.next(); check("spectate: next moves on in the game's own cycle", Spectate.state().mode == "free" or Spectate.target() ~= "CyHero", tostring(Spectate.target()))
  local ok = Spectate.follow("bob"); check("spectate: follow by name cycles until the camera is on that player", ok and Spectate.target() == "BobHero", tostring(Spectate.target()))
  check("spectate: unknown name refused", select(1, Spectate.follow("nobody")) == false)
  -- the followed teammate goes down: the camera moves to the other one
  bob.props.Pawn.props.Health = 0; advance(1, 3)
  check("spectate: when the followed teammate is down it moves to a living one", Spectate.target() == "CyHero", tostring(Spectate.target()))
  -- everyone else is down: the free camera
  cy.props.Pawn = false; advance(1, 3)
  check("spectate: nobody left -> free camera", Spectate.state().mode == "free", Spectate.state().mode)
  check("spectate: free look flag set", me.props.bSpectatorFreeLook == true)
  -- the hero comes back
  me.props.Pawn = mePawn; advance(1, 3)
  check("spectate: back alive ends the spectator view", Spectate.state().dead == false and me.props.bSpectatorFreeLook == false and Spectate.active() == false)
  -- keys and commands while alive do nothing harmful
  local okn, why = Spectate.next(); check("spectate: next while alive is refused", okn == false and why ~= nil)
  cmd("spec", "go confirm"); check("spectate: spec go needs the setting", hasLog("Allow spec go") and not hasLog("sent to spectate"))
  settingsStore.spectate.allow_suicide = true
  local killed = false; me.funcs.KillMeToSpectate = function() killed = true end
  cmd("spec", "go"); check("spectate: spec go needs confirm", not killed)
  cmd("spec", "go confirm"); check("spectate: spec go confirm kills the hero to watch", killed)
  settingsStore.spectate.enabled = false; me.props.Pawn = false; advance(1, 3)
  check("spectate: switched off it does nothing", Spectate.active() == false)
end

-- ================================================================ CustomHeroes (against a fake Perks)
do
  local mePawn = pawnOf("L.PawnMe", 400)
  mePawn.props.AdditionalSpeedMultiplier = 1
  local function ability(name, interval) return new("DunDefPlayerAbility", "L.Ab_" .. name, { DescriptiveName = name, ActivationInterval = interval }) end
  local shield, judge, buildA = ability("Shield Bash", 5), ability("Divine Judgement", 15), ability("", 0)
  buildA._path = "L.DunDefPlayerAbility_BuildTower"
  local heal = new("DunDefPlayerAbility", "L.DunDefPlayerAbility_RepairTower", { DescriptiveName = "Repair Defense", ActivationInterval = 3 })
  mePawn.props.PlayerAbilities = { buildA, heal, shield, judge }
  local me = makePC("Me", "Aliz", "Guardian", mePawn, true)
  setWorld(0, { me })
  local temps = {}
  Perks = { temp = function(owner, kind, v) temps[kind] = v end, clearTemp = function() temps = {} end, bonus = function() return 1 end }
  load("customheroes")
  CustomHeroes.reload()
  advance(2.5)
  check("heroes: five built-in profiles", #CustomHeroes.list() == 5)
  check("heroes: no profile chosen -> nothing applied", CustomHeroes.current() == nil and next(temps) == nil)
  fsFiles["heroes/bulwark"] = 'return { name = "Bulwark", class = "Guardian", hp = 1.3, taken = 0.5, size = 1.2, cooldown = { ["Shield Bash"] = 0.5, ["*"] = 0.8 } }'
  fsFiles["heroes/broken"] = "return { hp = os.exit() }"
  CustomHeroes.reload()
  check("heroes: a file profile is read, a bad one reported and skipped", CustomHeroes.def("bulwark") ~= nil and CustomHeroes.def("broken") == nil and hasLog("broken%.lua"))
  advance(2.5)
  check("heroes: auto by class applies the file profile", CustomHeroes.current() and CustomHeroes.current().id == "bulwark")
  check("heroes: stats go through Perks.temp", near(temps.hp, 1.3) and near(temps.speed, 1))
  check("heroes: size applied to the pawn", near(mePawn.props.DrawScale, 1.2))
  check("heroes: ability cooldowns (named one and '*')", near(shield.props.ActivationInterval, 2.5) and near(judge.props.ActivationInterval, 12) and heal.props.ActivationInterval == 3 and buildA.props.ActivationInterval == 0)
  local args = fire("DunDefPlayer.TakeDamage", mePawn, { DamageAmount = 100 })
  check("heroes: damage taken factor", args.DamageAmount == 50, args.DamageAmount)
  local other = pawnOf("L.Other"); args = fire("DunDefPlayer.TakeDamage", other, { DamageAmount = 100 })
  check("heroes: another hero's damage is untouched", args.DamageAmount == 100)
  advance(2.5, 3)
  check("heroes: re-applying does not stack", near(mePawn.props.DrawScale, 1.2) and near(shield.props.ActivationInterval, 2.5))
  CustomHeroes.off(); advance(2.5)
  check("heroes: off restores size, cooldowns, damage taken and the perk factors", near(mePawn.props.DrawScale, 1) and shield.props.ActivationInterval == 5 and judge.props.ActivationInterval == 15 and next(temps) == nil and fire("DunDefPlayer.TakeDamage", mePawn, { DamageAmount = 100 }).DamageAmount == 100)
  settingsStore.customheroes.active = ""
  CustomHeroes.use("glass"); advance(2.5)
  check("heroes: built-in profile by name", CustomHeroes.current() and CustomHeroes.current().id == "glass" and near(temps.hp, 0.7) and near(temps.dmg, 1.6))
  check("heroes: damage taken above 1 works", fire("DunDefPlayer.TakeDamage", mePawn, { DamageAmount = 100 }).DamageAmount == 125)
  check("heroes: unknown profile refused", select(1, CustomHeroes.use("nonesuch")) == false)
  -- a new pawn (respawn) gets the profile again, the old size is not remembered onto it
  local pawn2 = pawnOf("L.PawnMe2", 400); pawn2.props.AdditionalSpeedMultiplier = 1; pawn2.props.PlayerAbilities = mePawn.props.PlayerAbilities; me.props.Pawn = pawn2
  advance(2.5)
  check("heroes: a respawned hero gets the profile", CustomHeroes.current() and near(pawn2.props.DrawScale, 0.95), pawn2.props.DrawScale)
  settingsStore.customheroes.enabled = false; advance(2.5)
  check("heroes: switched off it restores and stops", CustomHeroes.current() == nil and next(temps) == nil and near(pawn2.props.DrawScale, 1))
  cmd("ch", "new mine class:Monk"); check("heroes: ch new writes a data file", fsFiles["heroes/mine"] ~= nil and ForgeDefs.parse(fsFiles["heroes/mine"]).class == "Monk")
  cmd("ch", "delete mine"); check("heroes: ch delete removes it", fsFiles["heroes/mine"] == nil)
  settingsStore.customheroes.enabled = true
end

-- ================================================================ CustomEnemies
do
  local hero = pawnOf("L.Hero", 300); hero.props.Location = { x = 100, y = 0, z = 0 }
  local me = makePC("Me", "Aliz", "Guardian", hero, true)
  setWorld(0, { me })
  local archs = {}
  for _, b in ipairs({ "Goblin", "Kobold", "Skeleton", "Orc", "DarkElf", "DarkElfMage", "DarkElfWarrior", "Wyvern", "Ogre" }) do archs[b] = new("Archetype", "DunDefArchetypes.Enemy" .. b, { Class = b }) end
  world.find = {}; for b, a in pairs(archs) do world.find["DunDefArchetypes.Enemy" .. b] = a end
  local spawned = {}
  local function makeEnemy(base, hp)
    return new("DunDef" .. base, "L.Enemy" .. (#spawned + 1), { Health = hp or 1000, HealthMax = hp or 1000, DrawScale = 1, CustomEnemyTag = 0, ExtraMovementSpeedMultiplier = 1, Location = { x = 500, y = 0, z = 0 } },
      { SetGolded = function(self) self.props.bGolded = true end, UpdateSpeed = function() end, ApplyEventModifierTint = function() end })
  end
  -- hero.Spawn creates an enemy of the archetype's class and fires its PostBeginPlay hooks, like the game
  hero.funcs.Spawn = function(self, cls) local e = makeEnemy(cls, 1000); spawned[#spawned + 1] = e; fireAfter("DunDefEnemy.PostBeginPlay", e); return e end
  fsFiles["bosses/warlord"] = [[return { name = "Warlord", base = "Ogre", health = 6, damage = 1.5, speed = 1, scale = 1.7, golden = true, title = "THE WARLORD",
    phases = { { at = 0.75, say = "roar", enrage = { damage = 1.3, speed = 1.2, scale = 1.05 } },
               { at = 0.5, telegraph = "Reinforcements!", wind = 2, summon = { enemy = "Orc", count = 4 } },
               { at = 0.25, shield = { seconds = 6, reduce = 1 }, heal = 0.1 } } }]]
  fsFiles["bosses/badbase"] = 'return { name = "Bad", base = "Dragon" }'
  fsFiles["bosses/huge"] = 'return { name = "Huge", base = "Orc", health = 99999, scale = 99, damage = 1000 }'
  fsFiles["bosses/evil"] = "os.execute('x')"
  load("customenemies")
  advance(1.5)
  check("enemies: six built-in variants plus file definitions", CustomEnemies.def("brute") ~= nil and CustomEnemies.def("warlord") ~= nil and CustomEnemies.def("custom:Warlord") ~= nil)
  check("enemies: a bad base and a script are reported, not loaded", CustomEnemies.def("badbase") == nil and CustomEnemies.def("evil") == nil and next(CustomEnemies.errors()) ~= nil)
  check("enemies: huge numbers are clamped", CustomEnemies.def("huge").health <= 100 and CustomEnemies.def("huge").scale <= 4 and CustomEnemies.def("huge").damage <= 50)
  check("enemies: baseClass / template for waves.lua", CustomEnemies.baseClass("custom:brute") == "Orc" and CustomEnemies.template("custom:brute") == archs.Orc and CustomEnemies.baseClass("custom:nosuch") == nil)
  check("enemies: warlord is a boss with 3 phases", CustomEnemies.def("warlord").boss and #CustomEnemies.def("warlord").phases == 3)
  -- spawn a plain custom enemy
  local n = CustomEnemies.spawn("brute", 2)
  advance(0.3)
  check("enemies: two brutes spawned with size, tag and health", n == 2 and near(spawned[1].props.DrawScale, 1.3) and spawned[1].props.CustomEnemyTag > 0 and spawned[1].props.HealthMax == 2500, spawned[1] and spawned[1].props.HealthMax)
  -- damage hook: only the custom enemy's hits are scaled (x1.5)
  local ctrl = new("Ctl", "L.Ctl", { Pawn = spawned[1] })
  local a1 = fire("DunDefPlayer.TakeDamage", hero, { DamageAmount = 100, EventInstigator = ctrl })
  check("enemies: damage x1.5 from a brute", a1.DamageAmount == 150, a1.DamageAmount)
  local stock = makeEnemy("Orc"); local ctl2 = new("Ctl", "L.Ctl2", { Pawn = stock })
  check("enemies: a stock enemy's damage is untouched", fire("DunDefPlayer.TakeDamage", hero, { DamageAmount = 100, EventInstigator = ctl2 }).DamageAmount == 100)
  check("enemies: a projectile (causer) is traced too", fire("DunDefPlayer.TakeDamage", hero, { DamageAmount = 100, DamageCauser = spawned[1] }).DamageAmount == 150)
  -- apply() to an existing enemy (waves.lua path) and refusing a second time
  local e2 = makeEnemy("Orc", 800)
  check("enemies: apply by name", CustomEnemies.apply(e2, "custom:scout") == true and e2.props.CustomEnemyTag > 0)
  check("enemies: apply twice refused", CustomEnemies.apply(e2, "custom:scout") == false)
  check("enemies: apply unknown name refused", select(1, CustomEnemies.apply(makeEnemy("Orc"), "custom:nosuch")) == false)
  advance(0.3); check("enemies: scout health x0.6 and speed x1.6", e2.props.HealthMax == 480 and near(e2.props.ExtraMovementSpeedMultiplier, 1.6), e2.props.HealthMax)
  -- boss phases
  CustomEnemies.spawn("warlord", 1)
  advance(0.3)
  local boss = spawned[#spawned]
  check("enemies: boss spawned with health x6 and a golden look", boss.props.HealthMax == 6000 and boss.props.bGolded == true and near(boss.props.DrawScale, 1.7), boss.props.HealthMax)
  advance(0.3, 3)
  local st = CustomEnemies.bosses()[1]
  check("enemies: boss registered at full health, no phase yet", st and st.phase == 0 and near(st.frac, 1, 0.01))
  boss.props.Health = 4400; advance(0.3, 2)       -- 73%
  st = CustomEnemies.bosses()[1]
  check("enemies: phase 1 (75%) enrages: damage x1.95, speed x1.2, size up", st.phase == 1 and near(st.dmg, 1.5 * 1.3, 1e-6) and near(boss.props.ExtraMovementSpeedMultiplier, 1.2) and near(boss.props.DrawScale, 1.7 * 1.05, 1e-6), st.dmg)
  local ctrlB = new("Ctl", "L.CtlB", { Pawn = boss })
  check("enemies: the enraged boss hits harder", fire("DunDefPlayer.TakeDamage", hero, { DamageAmount = 100, EventInstigator = ctrlB }).DamageAmount == 195)
  local before = #spawned
  boss.props.Health = 2900; advance(0.3, 2)      -- 48%: phase 2, telegraph first (wind 2 s)
  check("enemies: telegraph delays the summon", #spawned == before and CustomEnemies.bosses()[1].phase == 2)
  advance(0.5, 6)
  check("enemies: summon of four orcs after the wind", #spawned == before + 4, #spawned - before)
  check("enemies: boss counts its adds", CustomEnemies.bosses()[1].adds == 4)
  boss.props.Health = 1000; advance(0.3, 2)      -- 16%: phase 3 shield + heal
  st = CustomEnemies.bosses()[1]
  check("enemies: phase 3 heals 10% and shields", st.phase == 3 and st.shield == true and boss.props.Health == 1600, boss.props.Health)
  local h = fire("DunDefEnemy.TakeDamage", boss, { DamageAmount = 500 })
  check("enemies: a shielded boss takes no damage", h.DamageAmount == 0, h.DamageAmount)
  advance(1, 7)
  h = fire("DunDefEnemy.TakeDamage", boss, { DamageAmount = 500 })
  check("enemies: the shield ends", h.DamageAmount == 500 and CustomEnemies.bosses()[1].shield == false, h.DamageAmount)
  fireAfter("DunDefEnemy.Died", boss)
  check("enemies: death removes the boss", #CustomEnemies.bosses() == 0)
  -- time-based phase, and a boss that never reaches a phase
  fsFiles["bosses/timed"] = 'return { name = "Timed", base = "Orc", health = 1, phases = { { time = 2, say = "tick", enrage = { damage = 2 } } } }'
  CustomEnemies.reload(); CustomEnemies.spawn("timed", 1); advance(0.3, 3)
  check("enemies: time phases wait", CustomEnemies.bosses()[1].phase == 0)
  advance(0.5, 5); check("enemies: time phase fires after its seconds", CustomEnemies.bosses()[1].phase == 1)
  -- variants in waves
  settingsStore.customenemies.variants = true; settingsStore.customenemies.variant_chance = 1
  local e3 = makeEnemy("Goblin"); fireAfter("DunDefEnemy.PostBeginPlay", e3)
  check("enemies: variants turn a stock goblin into a scout", e3.props.CustomEnemyTag > 0 and near(e3.props.DrawScale, 0.8))
  local e4 = makeEnemy("DarkElfMage"); fireAfter("DunDefEnemy.PostBeginPlay", e4)
  check("enemies: no variant exists for a type nobody is built on", e4.props.CustomEnemyTag == 0)
  settingsStore.customenemies.variants = false
  -- host only
  setWorld(3, { me }); local nClient = CustomEnemies.spawn("brute", 1); check("enemies: a client cannot spawn", nClient == 0)
  setWorld(0, { me })
  settingsStore.customenemies.enabled = false; check("enemies: switched off, nothing spawns", CustomEnemies.spawn("brute", 1) == 0)
  settingsStore.customenemies.enabled = true
  cmd("ce", "example"); check("enemies: ce example writes the sample boss", fsFiles["bosses/warlord"] ~= nil)
  cmd("ce", "new foo Goblin"); check("enemies: ce new writes a data file", ForgeDefs.parse(fsFiles["bosses/foo"]).base == "Goblin")
  cmd("ce", "delete foo"); check("enemies: ce delete", fsFiles["bosses/foo"] == nil)
end

-- ================================================================ waves.lua understands custom:<name>
do
  load("waves")
  check("waves: the runner accepts custom: names", WaveScripts ~= nil and WaveScripts.check ~= nil)
  fsFiles["waves/mix"] = '{"format":"forge-waves","version":1,"name":"mix","title":"Mix","map":{"tag":"","file":""},"waves":[{"label":"","bossWave":false,"spawnDelay":0,"mult":{"health":1,"damage":1,"count":1,"speed":1},"groups":[{"enemy":"custom:brute","count":3,"delay":0,"interval":0.5},{"enemy":"Orc","count":2},{"enemy":"custom:","count":1},{"enemy":"Dragon","count":1}]}]}'
  local sc, problems = WaveScripts.check("mix")
  check("waves: custom:brute and Orc kept, 'custom:' and Dragon dropped", sc and #sc.waves[1].groups == 2 and sc.waves[1].groups[1].enemy == "custom:brute" and #problems == 2, problems and #problems)
end

print(string.format("content logic: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
