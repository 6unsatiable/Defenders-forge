-- Offline test of the multiplayer logic in the Lua mods (forgenet.lua and everything that uses ForgeNet).
-- Runs under a plain Lua 5.4 with a FAKE forge API: no game needed.  usage: lua forgenet_test.lua <mods dir>
local MODS = arg[1] or error("usage: lua forgenet_test.lua <mods dir>")
local passed, failed = 0, 0
local function check(name, cond, detail)
  if cond then passed = passed + 1 else failed = failed + 1; print("  FAIL " .. name .. (detail and (": " .. tostring(detail)) or "")) end
end

-- ---------------------------------------------------------------- fake world
local world
local logs, calls = {}, {}
local Obj = {}; Obj.__index = Obj
local function new(class, path, props, funcs) return setmetatable({ class = class, _path = path, props = props or {}, funcs = funcs or {} }, Obj) end
function Obj:get(k) local v = self.props[k]; if v == nil and self.props["?" .. k] == nil then return nil end return v end
function Obj:set(k, v) self.props[k] = v end
function Obj:path() return self._path end
function Obj:name() return self._path:match("[^.]+$") end
function Obj:list(k) return self.props[k] or {} end
local function pawnOf(path) return new("DunDefPlayer", path, { Health = 100, HealthMax = 100, Location = { x = 0, y = 0, z = 0 }, Rotation = { yaw = 0 } }) end

local function setWorld(netMode, players) -- players: { {name=, local=bool, pawn=} ... }
  world = { all = {}, wi = new("WorldInfo", "L.WorldInfo", { NetMode = netMode }) }
  world.all.WorldInfo = { world.wi }
  world.all.DunDefPlayerController = {}
  for _, p in ipairs(players or {}) do
    local pawn = p.pawn
    local pri = new("PRI", "L.PRI_" .. p.name, { PlayerName = p.name })
    local pc = new("DunDefPlayerController", "L.PC_" .. p.name, { Pawn = pawn, PlayerReplicationInfo = pri }, { IsLocalPlayerController = function() return p["local"] end })
    table.insert(world.all.DunDefPlayerController, pc)
  end
  if ForgeNet and ForgeNet.forget then ForgeNet.forget() end   -- a new world is a new level: forgenet.lua remembers handles for a few seconds and forgets them when a level starts
end

-- ---------------------------------------------------------------- fake forge
local settingsStore, commands, hooks, afters = {}, {}, {}, {}
local clock, timers, decls = 0, {}, {}
local function permissive() return setmetatable({}, { __index = function() return function() end end }) end
forge = setmetatable({
  all = function(c) return world.all[c] or {} end,
  find = function() return nil end,
  call = function(o, fn, ...) calls[#calls + 1] = { o and o:path() or "?", fn, ... }; local f = o and o.funcs and o.funcs[fn]; if f then return f(...) end end,
  callx = function() end,
  log = function(t) logs[#logs + 1] = tostring(t) end,
  command = function(n, f) commands[n] = f end,
  hook = function(n, f) hooks[n] = hooks[n] or {}; table.insert(hooks[n], f) end,
  after = function(n, f) afters[n] = afters[n] or {}; table.insert(afters[n], f) end,
  timer = function(d, f) timers[#timers + 1] = { at = clock + d, f = f } end, every = function() return 1 end, time = function() return clock end,
  store = function() end, recall = function(_, d) return d end,
  settings = {
    declared = function() local o = {} for mod, list in pairs(decls) do local e = { mod = mod, settings = {} } for _, d in ipairs(list) do local c = {} for k, v in pairs(d) do c[k] = v end c.value = settingsStore[mod][d.key] e.settings[#e.settings + 1] = c end o[#o + 1] = e end return o end,
    definition = function(mod, k) for _, d in ipairs(decls[mod] or {}) do if d.key == k then return d end end end,
    declare = function(mod, schema) local l = {} for k, v in pairs(schema) do if type(k) == "number" then l[#l + 1] = v else local c = { key = k }; for a, b in pairs(v) do c[a] = b end l[#l + 1] = c end end decls[mod] = l
      settingsStore[mod] = settingsStore[mod] or {}; for _, d in ipairs(l) do if settingsStore[mod][d.key] == nil then settingsStore[mod][d.key] = d.default end end end,
    get = function(mod, k, d) local v = (settingsStore[mod] or {})[k]; if v == nil then return d end return v end,
    set = function(mod, k, v) settingsStore[mod] = settingsStore[mod] or {}; for _, d in ipairs(decls[mod] or {}) do if d.key == k and type(v) == "number" then if d.min and v < d.min then v = d.min end if d.max and v > d.max then v = d.max end end end settingsStore[mod][k] = v; return v end,
    onchange = function() end,
  },
}, { __index = function() return function() end end })

local function load(name)
  local f, err = loadfile(MODS .. "/" .. name .. ".lua")
  if not f then error(err) end
  local ok, e = pcall(f)
  if not ok then error(name .. ": " .. tostring(e)) end
end
setWorld(0, {})
for _, m in ipairs{ "forgemult", "forgenet", "godmode", "cheats", "maps", "chaos", "bossevents", "loot" } do load(m) end

local function modeCase(m, players)
  setWorld(m, players)
  logs, calls = {}, {}
end
local function hasLog(re) for _, l in ipairs(logs) do if l:find(re) then return true end end return false end
local function callCount(fn) local n = 0 for _, c in ipairs(calls) do if c[2] == fn then n = n + 1 end end return n end

-- ---------------------------------------------------------------- ForgeNet basics
local me, friend = pawnOf("L.Me"), pawnOf("L.Friend")
local two = function(localFirst)
  local a = { name = "Me", ["local"] = true, pawn = me }
  local b = { name = "Friend", ["local"] = false, pawn = friend }
  return localFirst and { a, b } or { b, a }
end
for m, want in pairs{ [0] = "single player", [1] = "dedicated server", [2] = "hosting", [3] = "joined as client" } do
  modeCase(m, two(true))
  check("mode " .. m .. " name", ForgeNet.mode() == m and ForgeNet.modeName() == want, ForgeNet.modeName())
  check("mode " .. m .. " host/client flags", ForgeNet.isHost() == (m <= 2) and ForgeNet.isClient() == (m == 3))
  check("mode " .. m .. " hostOnly", ForgeNet.hostOnly("t") == (m <= 2))
end
modeCase(2, {})
check("no controllers: localPC nil, players empty", ForgeNet.localPC() == nil and #ForgeNet.players() == 0)
check("no controllers: isLocalPawn false", ForgeNet.isLocalPawn(me) == false)
world = nil; local okNoWorld, nm = pcall(function() world = { all = {} }; return ForgeNet.mode() end)
check("no WorldInfo (menu): mode 0, no error", okNoWorld and nm == 0, nm)
modeCase(2, two(false)) -- the remote player is listed first
check("host with 2 players: localPC is the local one, not the first", ForgeNet.localPC() and ForgeNet.localPC():path() == "L.PC_Me")
local pl = ForgeNet.players()
check("host with 2 players: players() lists both with names and pawns", #pl == 2 and pl[1].name == "Friend" and pl[2].name == "Me" and pl[2].pawn == me)
check("isLocalPawn: own pawn true, other player's false", ForgeNet.isLocalPawn(me) and not ForgeNet.isLocalPawn(friend))
check("isLocalPawn(nil) false", ForgeNet.isLocalPawn(nil) == false)
check("pawn identity is by path, a different object with the same path counts (old loader without obj:id)", ForgeNet.isLocalPawn(pawnOf("L.Me")))
do -- real game: every pawn and controller has the SAME path; obj:id() (address) tells them apart, == is object identity
  local function withId(o, id) o.id = function() return id end return o end
  local mine, other = withId(pawnOf("L.TheWorld.PersistentLevel.DunDefPlayer"), 1001), withId(pawnOf("L.TheWorld.PersistentLevel.DunDefPlayer"), 2002)
  modeCase(2, { { name = "Friend", ["local"] = false, pawn = other }, { name = "Me", ["local"] = true, pawn = mine } })
  check("same path, different ids: own pawn true, the other player's pawn false", ForgeNet.isLocalPawn(mine) and not ForgeNet.isLocalPawn(other))
  check("same id on a second handle counts as the same object", ForgeNet.isLocalPawn(withId(pawnOf("L.TheWorld.PersistentLevel.DunDefPlayer"), 1001)))
end
modeCase(3, { { name = "Me", ["local"] = true, pawn = me } })
check("client: hostOnly refuses and logs", ForgeNet.hostOnly("Thing") == false and hasLog("only works when you are the host"))
world.wi.props.NetMode = "x"
check("garbage NetMode does not crash mode()", select(1, pcall(ForgeNet.mode)))

-- ---------------------------------------------------------------- godmode per player
local function damage(pawn)
  local c = { amount = 50 }
  function c:self() return pawn end
  function c:get(k) return self.amount end
  function c:set(k, v) self.amount = v end
  for _, f in ipairs(hooks["DunDefPlayer.TakeDamage"]) do f(c) end
  return c.amount
end
settingsStore.godmode.enabled = true
modeCase(2, two(false))
check("god mode (host, 2 players): own hero takes no damage", damage(me) == 0)
check("god mode (host, 2 players): the other player is NOT protected", damage(friend) == 50)
modeCase(3, two(true))
check("god mode (client): own hero protected, other player not", damage(me) == 0 and damage(friend) == 50)
modeCase(0, { { name = "Me", ["local"] = true, pawn = me } })
check("god mode (single player): protected", damage(me) == 0)
settingsStore.godmode.enabled = false
check("god mode off: nothing changes", damage(me) == 50)
settingsStore.godmode.enabled = true
check("enemy pawn (not a player) is not touched", damage(pawnOf("L.Orc")) == 50)

-- ---------------------------------------------------------------- host-only commands
local function run(cmd, args) logs, calls = {}, {}; return pcall(commands[cmd], args) end
modeCase(3, { { name = "Me", ["local"] = true, pawn = me } })
settingsStore.chaos.enabled = false
run("chaos", "on");  check("client: chaos on refused", settingsStore.chaos.enabled == false and hasLog("only works when you are the host"))
run("chaos", "now"); check("client: chaos now rolls nothing", ChaosMods.current() == nil and hasLog("only works when you are the host"))
run("chaos", "2");   check("client: chaos <n> rolls nothing", ChaosMods.current() == nil)
settingsStore.bossevents.enabled = false
run("boss", "on");   check("client: boss on refused", settingsStore.bossevents.enabled == false)
run("boss", "now rush"); check("client: boss now starts nothing", BossEvents.current() == nil, BossEvents.current() and BossEvents.current().name)
run("spawn", "Orc"); check("client: spawn refused", hasLog("only works when you are the host") and callCount("Spawn") == 0)
run("drop", "legendary sword"); check("client: drop refused", hasLog("only works when you are the host") and callCount("ServerCreateDroppedEquipment") == 0)
local ok, res = pcall(function() return commands.map("CAMPDW") end); check("client: map refused (no LoadMission/LoadLevel)", callCount("LoadMission") == 0 and callCount("LoadLevel") == 0 and hasLog("only works when you are the host"))
run("mission", "quick_test"); check("client: mission refused", callCount("LoadMission") == 0 and callCount("LoadLevel") == 0)

modeCase(2, two(true))
run("chaos", "on");  check("host: chaos on accepted", settingsStore.chaos.enabled == true)
run("chaos", "off"); check("host: chaos off", settingsStore.chaos.enabled == false)
run("boss", "on");   check("host: boss on accepted", settingsStore.bossevents.enabled == true)
local okb, errb = run("boss", "now elite"); check("host: boss now not blocked by the host check", not hasLog("only works when you are the host"), errb)
run("spawn", "Orc"); check("host: spawn not blocked by the host check", not hasLog("only works when you are the host"))
run("map", "CAMPDW"); check("host: map reaches the loader (not blocked)", not hasLog("only works when you are the host"))

-- the wave hooks: on a client they do nothing (the host decides)
pcall(ChaosMods.clear); pcall(BossEvents.clear)
modeCase(3, two(true)); settingsStore.chaos.enabled = true; settingsStore.bossevents.enabled = true
for _, f in ipairs(afters["DunDefGameReplicationInfo.BeganCombatPhase"] or {}) do pcall(f) end
check("client: wave start does not roll chaos or boss events", ChaosMods.current() == nil and BossEvents.current() == nil)

-- ---------------------------------------------------------------- host panel
local function advance(dt) clock = clock + dt local due = {} for i = #timers, 1, -1 do if timers[i].at <= clock then table.insert(due, 1, timers[i]); table.remove(timers, i) end end for _, t in ipairs(due) do t.f() end end
local broadcasts = {}
local function hpWorld(mode, names)   -- names: list of { name, local }; the first local one is the host in mode 2
  local pl = {}
  for _, n in ipairs(names) do pl[#pl + 1] = { name = n[1], ["local"] = n[2], pawn = pawnOf("L.P_" .. n[1]) } end
  setWorld(mode, pl)
  broadcasts = {}
  local kicked = {}
  HPKICKED = kicked
  local ac = new("AccessControl", "L.AC", {}, { KickPlayer = function(pc, why) kicked[#kicked + 1] = pc:path() .. ":" .. tostring(why) return true end })
  local game = new("Game", "L.Game", { AccessControl = ac }, { Broadcast = function(sender, msg, ty) broadcasts[#broadcasts + 1] = msg end })
  world.wi.props.Game = game
  world.gri = new("DunDefGameReplicationInfo", "L.GRI", { CurrentGameDifficulty = 0, WaveNumber = 3 })
  world.all.DunDefGameReplicationInfo = { world.gri }
  world.all.Main = { new("Main", "L.Main", { GlobalEnemyHealthMultiplier = 1.0, GlobalEnemyDamageMultiplier = 1.0 }) }
  -- every PC records the messages sent to it
  for _, pc in ipairs(world.all.DunDefPlayerController) do pc.sent = {}; pc.funcs.ClientMessage = function(s, ty) pc.sent[#pc.sent + 1] = s end; pc.funcs.ServerWantToSkipBuildPhase = function() pc.skipped = true end end
  logs, calls = {}, {}
end
DamageMeter = { snapshot = function(sc) return { total = 2300, players = {
  { name = "Defenses", dmg = 900, kills = 5, max = 80, dps = 10, share = 40 },
  { name = "Me", dmg = 1000, kills = 20, max = 500, dps = 20, share = 43 },
  { name = "Friend", dmg = 400, kills = 60, max = 100, dps = 9, share = 17 } } } end, fmt = function(n) return tostring(n) end }
load("hostpanel")
local HP = HostPanel
settingsStore.damagemeter = { rows = 4, show = true, scope = "wave" }
settingsStore.combathud = { enabled = true }
forge.settings.declare("damagemeter", { { key = "rows", type = "int", default = 4, min = 1, max = 8 }, { key = "show", type = "bool", default = true }, { key = "scope", type = "choice", default = "wave", options = { "wave", "level", "session" } }, { key = "name", type = "string", default = "a|b" } })
forge.settings.declare("chaos", { { key = "enabled", type = "bool", default = false } })
local me2, friend2 = { "Me", true }, { "Friend", false }
local function say(pc, msg) for _, f in ipairs(hooks["PlayerController.ServerSay"]) do f({ self = function() return pc end, get = function(_, k) return msg end }) end end
local function pcOf(name) for _, p in ipairs(world.all.DunDefPlayerController) do if p:get("PlayerReplicationInfo"):get("PlayerName") == name then return p end end end

hpWorld(2, { friend2, me2 })
check("host panel: chat goes through GameInfo.Broadcast", HP.chat("hi") and broadcasts[1] == "[Forge] hi", broadcasts[1])
check("host panel: kick finds a player by part of the name and uses AccessControl.KickPlayer", select(1, HP.kick("frie")) and #HPKICKED == 1 and HPKICKED[1]:find("PC_Friend"), HPKICKED[1])
local okk, ek = HP.kick("Me"); check("host panel: the host's own player is never kicked", okk == false and #HPKICKED == 1, ek)
check("host panel: unknown name refused", select(1, HP.kick("nobody")) == false)
check("host panel: kick by list number", select(1, HP.kick("1")) and #HPKICKED == 2)
-- difficulty
check("host panel: difficulty change sets the replicated byte", HP.setDifficulty(3) and world.gri:get("CurrentGameDifficulty") == 3)
check("host panel: difficulty scales enemy health and damage through ForgeMult",
  math.abs(world.all.Main[1]:get("GlobalEnemyHealthMultiplier") - 1.25 ^ 3) < 1e-6 and math.abs(world.all.Main[1]:get("GlobalEnemyDamageMultiplier") - 1.15 ^ 3) < 1e-6, world.all.Main[1]:get("GlobalEnemyHealthMultiplier"))
check("host panel: back to the original difficulty restores the multipliers", HP.setDifficulty(0) and world.all.Main[1]:get("GlobalEnemyHealthMultiplier") == 1.0)
check("host panel: bad difficulty refused", select(1, HP.setDifficulty(9)) == false and world.gri:get("CurrentGameDifficulty") == 0)
-- vote: 2 players, more than 50 percent = both
check("host panel: vote starts and the host counts as yes", HP.vote("diff", 2) and HP.voteState() ~= nil)
say(pcOf("Friend"), "!no"); check("host panel: a no vote does not pass it", HP.voteState() ~= nil)
say(pcOf("Friend"), "!yes"); check("host panel: both yes: the vote passes at once and the difficulty changes", HP.voteState() == nil and world.gri:get("CurrentGameDifficulty") == 2 and HP.lastVote.passed)
HP.setDifficulty(0)
HP.vote("diff", 4); say(pcOf("Friend"), "!no"); advance(21)
check("host panel: a split vote that times out fails", HP.voteState() == nil and HP.lastVote.passed == false and world.gri:get("CurrentGameDifficulty") == 0, tostring(HP.lastVote and HP.lastVote.passed))
say(pcOf("Friend"), "!vote diff 5"); check("host panel: a player can start a vote with !vote", HP.voteState() ~= nil and HP.voteState().value == 5)
say(pcOf("Friend"), "!yes"); say(pcOf("Me"), "!yes")
check("host panel: ...and it passes with both yes", world.gri:get("CurrentGameDifficulty") == 5)
HP.setDifficulty(0)
-- chat commands: privileges
say(pcOf("Friend"), "!kick Me"); check("host panel: a client cannot !kick", #HPKICKED == 2 and broadcasts[#broadcasts]:find("only works for the host"), broadcasts[#broadcasts])
say(pcOf("Friend"), "!diff 4"); check("host panel: a client cannot !diff", world.gri:get("CurrentGameDifficulty") == 0)
say(pcOf("Me"), "!diff 4"); check("host panel: the host player can !diff", world.gri:get("CurrentGameDifficulty") == 4)
HP.setDifficulty(0)
say(pcOf("Friend"), "!ping"); check("host panel: !ping answers with player count and wave", broadcasts[#broadcasts]:find("pong Friend") and broadcasts[#broadcasts]:find("2 player") and broadcasts[#broadcasts]:find("wave 3"), broadcasts[#broadcasts])
local nb = #broadcasts; say(pcOf("Friend"), "hello there"); say(pcOf("Friend"), "!nonsense"); check("host panel: ordinary chat and unknown commands are ignored", #broadcasts == nb)
settingsStore.hostpanel.chat_commands = false; say(pcOf("Friend"), "!ping"); check("host panel: chat commands can be switched off", #broadcasts == nb)
settingsStore.hostpanel.chat_commands = true
-- ready check
check("host panel: ready check starts", HP.readyStart() and HP.readyState().ready == 1 and HP.readyState().total == 2)
say(pcOf("Friend"), "!ready"); check("host panel: all ready finishes the check", HP.readyState() == nil and broadcasts[#broadcasts] == "[Forge] Everyone is ready", broadcasts[#broadcasts])
HP.readyStart(); advance(31); check("host panel: a ready check that times out names who is missing", broadcasts[#broadcasts]:find("Not ready: Friend"), broadcasts[#broadcasts])
settingsStore.hostpanel.ready_skip = true; HP.readyStart(); say(pcOf("Friend"), "!ready")
check("host panel: ready_skip asks every player's controller to skip the build phase", pcOf("Friend").skipped and pcOf("Me").skipped)
settingsStore.hostpanel.ready_skip = false
-- scoreboard and MVP
local b = HP.scoreboard("level")
check("host panel: MVP is the best real player, never the Defenses row", b.mvp == "Me" or b.mvp == "Friend", b.mvp)
check("host panel: MVP score (1 per 1000 damage, 1 per 10 kills, 0.5 per 1000 best hit): Me 1.0+2.0+0.25 > Friend 0.4+6.0+0.05", b.mvp == "Friend", b.mvp)
settingsStore.hostpanel.mvp_kills = 0; check("host panel: MVP weights are settings", HP.mvp("level") == "Me")
settingsStore.hostpanel.mvp_kills = 1
HP.postBoard("level", "Run over"); check("host panel: the scoreboard and MVP go to the chat", broadcasts[#broadcasts]:find("MVP: Friend") and #broadcasts >= 4)
nb = #broadcasts; for _, f in ipairs(afters["Main.ShowGameOver"]) do f({}) end advance(1); check("host panel: run end posts the scoreboard once", #broadcasts > nb); nb = #broadcasts
for _, f in ipairs(afters["Main.ShowGameOver"]) do f({}) end advance(1); check("host panel: ...and not twice within a few seconds", #broadcasts == nb)
-- push
local n, t = HP.push()
local fr = pcOf("Friend")
check("host panel: push sends to the remote player only", t == 1 and #fr.sent >= 1 and #pcOf("Me").sent <= 1, tostring(t))
local longest = 0; for _, s in ipairs(fr.sent) do if s:sub(1, 7) == "FORGE1|" and #s > longest then longest = #s end end
check("host panel: pushed lines are short and carry several settings", longest > 0 and longest <= 210 and (fr.sent[#fr.sent]:find("~", 1, true) or #fr.sent == 1), longest)
local allText = table.concat(fr.sent, "\n")
check("host panel: push carries the whitelisted mods only and skips values with | in them", allText:find("damagemeter|rows", 1, true) and not allText:find("hostpanel|", 1, true) and not allText:find("damagemeter|name", 1, true))
-- client side: apply
hpWorld(3, { { "Me", true } })
settingsStore.damagemeter.rows = 4
check("host panel (client): a pushed line is applied", HP.applyLine("FORGE1|S|damagemeter|rows|n|6~S|damagemeter|show|b|0") and settingsStore.damagemeter.rows == 6 and settingsStore.damagemeter.show == false)
settingsStore.chaos.enabled = false
local okc, ec = HP.applyLine("FORGE1|S|chaos|enabled|b|1"); check("host panel (client): a mod that is not on the accept list is refused", okc == false and settingsStore.chaos.enabled ~= true, ec)
okc = HP.applyLine("FORGE1|S|hostpanel|accept_mods|s|chaos"); check("host panel (client): the host cannot change the accept list", okc == false and settingsStore.hostpanel.accept_mods ~= "chaos")
okc = HP.applyLine("FORGE1|S|forgekeys|menu_open|s|K"); check("host panel (client): forgekeys is never accepted", okc == false)
okc = HP.applyLine("FORGE1|S|damagemeter|rows|n|99"); check("host panel (client): values are clamped by the setting", settingsStore.damagemeter.rows == 8)
settingsStore.hostpanel.accept_push = false; okc = HP.applyLine("FORGE1|S|damagemeter|rows|n|2"); check("host panel (client): accepting can be switched off", okc == false and settingsStore.damagemeter.rows == 8)
settingsStore.hostpanel.accept_push = true
check("host panel (client): garbage and plain chat are ignored", HP.applyLine("hello") == false and HP.applyLine("FORGE1|zzz") == false)
local hooked = false; for _, f in ipairs(afters["PlayerController.ClientMessage"] or {}) do f({ get = function() return "FORGE1|S|damagemeter|rows|n|3" end }) hooked = true end
check("host panel (client): the ClientMessage hook applies it", hooked and settingsStore.damagemeter.rows == 3)
-- client: host-only things refuse
check("host panel (client): kick refused", select(1, HP.kick("x")) == false)
check("host panel (client): difficulty refused", select(1, HP.setDifficulty(1)) == false and world.gri:get("CurrentGameDifficulty") == 0)
check("host panel (client): push refused", HP.push() == 0)
check("host panel (client): vote and ready check refused", select(1, HP.vote("diff", 1)) == false and select(1, HP.readyStart()) == false)
nb = #broadcasts; HP.chat("x"); say(pcOf("Me"), "!ping"); check("host panel (client): chat commands and announcements do nothing", #broadcasts == nb)
-- a host's own apply is refused (pushes are for clients)
hpWorld(2, { me2 }); settingsStore.damagemeter.rows = 4
check("host panel (host): an incoming push line is ignored", HP.applyLine("FORGE1|S|damagemeter|rows|n|2") == false and settingsStore.damagemeter.rows == 4)
settingsStore.hostpanel.enabled = false; check("host panel: off switch stops commands", (HP.handleChat(pcOf("Me"), "!ping")) == false)
settingsStore.hostpanel.enabled = true

print(string.format("forgenet logic: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
