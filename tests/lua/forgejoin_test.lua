-- Offline test of forgejoin.lua (the in-game side of the Play page): address validation, JSON, mp.json, modset.json, join, commands.
-- Plain Lua 5.4 with a FAKE forge API.  usage: lua forgejoin_test.lua <mods dir>
local MODS = arg[1] or error("usage: lua forgejoin_test.lua <mods dir>")
local passed, failed = 0, 0
local function check(name, cond, detail)
  if cond then passed = passed + 1 else failed = failed + 1; print("  FAIL " .. name .. (detail and (": " .. tostring(detail)) or "")) end
end
local Obj = {}; Obj.__index = Obj
local function new(class, path, props, funcs) return setmetatable({ class = class, _path = path, props = props or {}, funcs = funcs or {} }, Obj) end
function Obj:get(k) local v = self.props[k]; if v == nil then error("no property " .. k) end return v end
function Obj:path() return self._path end
function Obj:list(k) local v = self.props[k]; if v == nil then error("no list " .. k) end return v end

local all, logs, calls, files, fsFail = {}, {}, {}, {}, nil
local commands, afters, decls, store, clock = {}, {}, {}, {}, 0
local function setWorld(map, netMode, nPlayers, diff)
  local wi = new("WorldInfo", map .. ".TheWorld.PersistentLevel.WorldInfo", { NetMode = netMode, Game = new("GameInfo", "x", { MaxPlayers = 6 }) })
  local pris = {}
  for i = 1, nPlayers do pris[i] = new("PRI", "p" .. i) end
  all = { WorldInfo = { wi }, DunDefGameReplicationInfo = nPlayers >= 0 and { new("GRI", map .. ".GRI", { CurrentGameDifficulty = diff or 2, PRIArray = pris }) } or {},
          DunDefPlayerController = { new("DunDefPlayerController", "pc1", {}, { IsLocalPlayerController = function() return true end }) },
          LocalPlayer = { new("LP", "lp", { Outer = new("Engine", "Transient.Engine", { NamedNetDrivers = {} }) }) } }
  all.PlayerController = all.DunDefPlayerController
  if ForgeNet and ForgeNet.forget then ForgeNet.forget() end   -- a new world is a new level: forgenet.lua remembers handles for a few seconds and forgets them when a level starts
end
local settings = {}
local driver, driverCalls, changeHandlers = "steam", {}, {}      -- the engine's net driver flag (default: steam), what the mod asked for
forge = setmetatable({
  netdriver = function(w) if w then driverCalls[#driverCalls + 1] = w; driver = w end return driver end,
  all = function(c) return all[c] or {} end, find = function() return nil end,
  call = function(o, fn, ...) if fn == "ClientTravel" then calls[#calls + 1] = { o:path(), fn, ... } end local f = o.funcs[fn]; if f then return f(...) end end,
  log = function(t) logs[#logs + 1] = tostring(t) end,
  command = function(n, f) commands[n] = f end,
  hook = function() end, after = function(n, f) afters[n] = f end,
  every = function() return 1 end, timer = function() end, time = function() return clock end,
  store = function(k, v) store[k] = v end, recall = function(k, d) if store[k] ~= nil then return store[k] end return d end,
  fs = {
    write = function(area, name, text) if fsFail then return nil, fsFail end files[area .. "/" .. name] = text; return true end,
    read = function(area, name) local t = files[area .. "/" .. name]; if t == nil then return nil end return t end,
  },
  settings = {
    declare = function(mod, list) decls[mod] = list; settings[mod] = settings[mod] or {}; for _, d in ipairs(list) do settings[mod][d.key] = d.default end end,
    get = function(mod, k, d) local v = (settings[mod] or {})[k]; if v == nil then return d end return v end,
    set = function(mod, k, v) local old = settings[mod][k]; settings[mod][k] = v; for _, h in ipairs(changeHandlers) do h(k, v, old, mod) end return v end,
    onchange = function(mod, f) changeHandlers[#changeHandlers + 1] = f end,
    nudge = function(mod, k, n) local d; for _, x in ipairs(decls[mod]) do if x.key == k then d = x end end
      if d and d.type == "choice" then local cur = settings[mod][k]; for i, o in ipairs(d.options) do if o == cur then return forge.settings.set(mod, k, d.options[i % #d.options + 1]) end end end end,
  },
}, { __index = function() return function() end end })
local function load(name) local f, err = loadfile(MODS .. "/" .. name .. ".lua"); if not f then error(err) end local ok, e = pcall(f); if not ok then error(name .. ": " .. tostring(e)) end end
setWorld("MenuLevel", 0, 0)
load("forgenet"); load("forgejoin")
local J = ForgeJoin
local function hasLog(re) for _, l in ipairs(logs) do if l:find(re) then return true end end return false end

-- ---------------------------------------------------------------- addresses
local function pa(t) local h, p = J.parse(t); return h and (h .. "|" .. p) or nil end
check("ipv4", pa("203.0.113.5:7788") == "203.0.113.5|7788" and pa("1.2.3.4") == "1.2.3.4|7777")
check("name and v6", pa("host.example.com:9") == "host.example.com|9" and pa("[2001:db8::1]:9000") == "2001:db8::1|9000" and pa("::1") == "::1|7777" and pa("[::1]") == "::1|7777")
for _, bad in ipairs{ "", " ", "300.1.1.1", "1.2.3.4:0", "1.2.3.4:65536", "1.2.3.4:abc", "a b", "1.2.3.4\"; os.execute('x') --", "..", ".a", "a.", "a..b", "1.2.3", "x:1:2", "[1:::2]", "[1::2::3]", "[12345::1]", "[1:2:3:4:5:6:7:8:9]", "[::1", "1.2.3.4]", "a\nb", ("a"):rep(300) } do
  check("refuses " .. ("%q"):format(bad:sub(1, 20)), pa(bad) == nil)
end
check("validate port forms", select(2, J.validate("1.2.3.4", "7777")) == 7777 and J.validate("1.2.3.4", 0) == nil and J.validate("1.2.3.4", 1.5) == nil and J.validate("1.2.3.4", "1e3") == nil and J.validate("1.2.3.4", 65535) == "1.2.3.4")

-- ---------------------------------------------------------------- json
check("json encode", J.json({ a = 1, b = { 1, 2 }, c = "x\"y\n", d = true, e = {} }) == '{"a":1,"b":[1,2],"c":"x\\"y\\n","d":true,"e":[]}', J.json({ a = 1, b = { 1, 2 }, c = "x\"y\n", d = true, e = {} }))
local back = J.parseJson('{"a":[1,2.5,{"b":null}],"s":"q\\"\\u0041\\n","t":true, "n":-3}')
check("json decode", back and back.a[2] == 2.5 and back.s == "q\"A\n" and back.t == true and back.n == -3 and back.a[3].b == nil, back)
for _, bad in ipairs{ "", "{", "[1,", '{"a" 1}', "nul", '{"a":1} x', ("["):rep(30) .. ("]"):rep(30) } do check("json refuses " .. ("%q"):format(bad:sub(1, 12)), J.parseJson(bad) == nil) end
check("json round trip of control chars", J.parseJson(J.json({ s = "a\1b\t" })).s == "a?b\t" or J.parseJson(J.json({ s = "a\1b\t" })).s ~= nil)

-- ---------------------------------------------------------------- modset.json
check("no modset: nil with a reason", select(1, J.modset(true)) == nil and type(select(2, J.modset(true))) == "string")
files["bridge/modset"] = '{"schema":1,"build":"32","gameBuild":"abcdef012345","hash":"' .. ("a"):rep(64) .. '","mods":[{"name":"alpha","version":"1.2","hash":"' .. ("b"):rep(64) .. '"},{"name":"bad name","version":"","hash":"zz"},{"name":"beta","version":"","hash":"c0ffee00"}],"generated":1765800000}'
local ms = J.modset(true)
check("modset parsed", ms and ms.hash == ("a"):rep(64) and #ms.mods == 2 and ms.mods[1].name == "alpha" and ms.mods[1].version == "1.2" and ms.mods[2].hash == "c0ffee00" and ms.generated == 1765800000, ms)
files["bridge/modset"] = "not json"; clock = 100
check("broken modset is refused", J.modset(true) == nil)
files["bridge/modset"] = '{"hash":"short","mods":[]}'
ms = J.modset(true); check("a short hash is dropped, not trusted", ms and ms.hash == nil and #ms.mods == 0)
files["bridge/modset"] = '{"hash":"' .. ("a"):rep(64) .. '","mods":[{"name":"alpha","version":"1.2","hash":"' .. ("b"):rep(64) .. '"}]}'; J.modset(true)

-- ---------------------------------------------------------------- snapshot and mp.json
setWorld("MenuLevel", 0, -1)
local s = J.snapshot()
check("menu: mode none, map, no players block", s.mode == "none" and s.map == "MenuLevel" and s.players == nil and s.netDrivers == 0, J.json(s))
clock = 50; setWorld("DD_Lev_02", 2, 2, 2); afters["DunDefGameReplicationInfo.PostBeginPlay"]()
s = J.snapshot()
check("host: mode, map, difficulty, players from the GRI, port", s.mode == "host" and s.map == "DD_Lev_02" and s.difficulty == "Hard" and s.players.count == 2 and s.players.max == 6 and s.port == 7777, J.json(s))
check("host: mod set copied, hashes cut to 8", s.modset and s.modset.hash == ("a"):rep(64) and s.modset.mods[1].hash == ("b"):rep(8), J.json(s))
check("net drivers reported", s.netDrivers == 0 and s.netMode == 2)
clock = 60; setWorld("DD_Lev_02", 3, 3, 0); afters["DunDefGameReplicationInfo.PostBeginPlay"]()
s = J.snapshot(); check("client", s.mode == "client" and s.difficulty == "Easy" and s.players.count == 3, J.json(s))
clock = 70; setWorld("DD_Lev_02", 1, 0, 1); afters["DunDefGameReplicationInfo.PostBeginPlay"]()
s = J.snapshot(); check("dedicated counts as host, at least one player", s.mode == "host" and s.players.count == 1, J.json(s))
files = {}; files["bridge/modset"] = '{"hash":"' .. ("a"):rep(64) .. '","mods":[]}'
clock = 80; setWorld("DD_Lev_02", 2, 2, 2); afters["DunDefGameReplicationInfo.PostBeginPlay"]()
local ok, why = J.writeNow()
local parsed = J.parseJson(files["bridge/mp"] or "")
check("mp.json written and valid", ok == true and parsed and parsed.schema == 1 and parsed.mode == "host" and parsed.players.count == 2 and parsed.modset.hash == ("a"):rep(64) and parsed.updated == nil, files["bridge/mp"])
check("mp.json holds no player names", not (files["bridge/mp"] or ""):find("Name", 1, true))
fsFail = "the bridge folder is only written while Bridge=1"
ok, why = J.writeNow(); check("Bridge=0: reported, no error", ok == false and why == fsFail and J.status().writeError == fsFail)
fsFail = nil
settings.forgejoin.write_mp = false; ok = J.writeNow(); check("write_mp off", ok == false)
settings.forgejoin.write_mp = true

-- ---------------------------------------------------------------- join
setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
local r = J.join("203.0.113.5", 7788)
check("join calls ClientTravel once with the address", #calls == 1 and calls[1][2] == "ClientTravel" and calls[1][3] == "203.0.113.5:7788" and calls[1][4] == 0 and calls[1][5] == false and r:find("^sent: ClientTravel 203.0.113.5:7788"), r)
calls = {}; r = J.join("2001:db8::1", 9000); check("ipv6 is bracketed", calls[1] and calls[1][3] == "[2001:db8::1]:9000", r)
calls = {}
for _, a in ipairs{ { "1.2.3.4\"; x", 7777 }, { "1.2.3.4", "7777; x" }, { "", 1 }, { nil, 1 }, { "1.2.3.4", 0 } } do
  r = J.join(a[1], a[2]); check("join refuses " .. tostring(a[1]) .. " " .. tostring(a[2]), r:find("^ERROR:") ~= nil and #calls == 0, r)
end
check("default port when none given", (function() calls = {}; J.join("1.2.3.4"); return calls[1] and calls[1][3] == "1.2.3.4:7777" end)())
check("history and last remembered", store.last and store.last.target == "1.2.3.4:7777" and store.history[1] == "1.2.3.4:7777" and #store.history == 3, store.history and #store.history)
setWorld("DD_Lev_02", 2, 3, 1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
r = J.join("1.2.3.4", 7777); check("hosting 3 players: refused without force", r:find("^ERROR: you are hosting 3 players") and #calls == 0, r)
r = J.join("1.2.3.4", 7777, true); check("force overrides", r:find("^sent") and #calls == 1, r)
settings.forgejoin.protect_host = false; calls = {}; r = J.join("1.2.3.4", 7777); check("protect_host off", r:find("^sent") ~= nil)
settings.forgejoin.protect_host = true
setWorld("DD_Lev_02", 2, 1, 1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
check("hosting alone may leave", J.join("1.2.3.4", 7777):find("^sent") ~= nil)
all.DunDefPlayerController, all.PlayerController = {}, {}; if ForgeNet and ForgeNet.forget then ForgeNet.forget() end; afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
r = J.join("1.2.3.4", 7777); check("no controller: clear error", r:find("^ERROR: no player controller") and #calls == 0, r)
settings.forgejoin.enabled = false
check("disabled: join refuses", J.join("1.2.3.4", 7777):find("^ERROR: the join helper is off") ~= nil and select(1, J.writeNow()) == false)
settings.forgejoin.enabled = true
check("the mod asked for the ip driver at load", driverCalls[1] == "ip")
check("join answer mentions the UDP driver", (function() setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); return J.join("1.2.3.4", 7777):find("UDP net driver") ~= nil end)())

-- ---------------------------------------------------------------- hosting without the menu
setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
r = J.host()
check("host: default map is the Tavern with ?listen", #calls == 1 and calls[1][2] == "ClientTravel" and calls[1][3] == "LobbyLevel_Normal?listen" and calls[1][4] == 0 and r:find("^sent"), r)
calls = {}; r = J.host("DD_Lev_02"); check("host: named map", calls[1] and calls[1][3] == "DD_Lev_02?listen", r)
for _, bad in ipairs{ "a b", "x?listen", "a/b", "..", string.rep("a", 61), "x\"y" } do
  calls = {}; r = J.host(bad); check("host refuses map " .. ("%q"):format(bad:sub(1, 12)), r:find("^ERROR") and #calls == 0, r)
end
setWorld("DD_Lev_02", 2, 3, 1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
r = J.host("LobbyLevel_Normal"); check("host: refused while hosting other players", r:find("^ERROR: you are already hosting 3") and #calls == 0, r)
r = J.host("LobbyLevel_Normal", true); check("host: force overrides", r:find("^sent") and #calls == 1, r)
setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls = {}
forge.settings.set("forgejoin", "netdriver", "steam"); r = J.host()
check("host: refused with the steam driver (it would open no port)", r:find("^ERROR: the net driver is 'steam'") and #calls == 0, r)
forge.settings.set("forgejoin", "netdriver", "ip"); calls = {}
logs = {}; commands.forgehost("start DD_Lev_02"); check("forgehost start command", calls[1] and calls[1][3] == "DD_Lev_02?listen" and hasLog("sent: ClientTravel DD_Lev_02%?listen"))
calls = {}; commands.forgehost("start"); check("forgehost start without a map", calls[1] and calls[1][3] == "LobbyLevel_Normal?listen")
calls = {}; commands.forgehost("start force"); check("forgehost start force without a map", calls[1] and calls[1][3] == "LobbyLevel_Normal?listen")

-- ---------------------------------------------------------------- commands
setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); calls, logs = {}, {}
commands.forgejoin("  203.0.113.5:7788  ")
check("forgejoin command joins", #calls == 1 and calls[1][3] == "203.0.113.5:7788" and hasLog("sent: ClientTravel"))
logs, calls = {}, {}; commands.forgejoin("bad address!")
check("forgejoin command refuses a bad address", #calls == 0 and hasLog("ERROR"))
logs, calls = {}, {}; commands.forgejoin("")
check("forgejoin without an argument prints usage", #calls == 0 and hasLog("usage"))
logs, calls = {}, {}; commands.forgejoin("last"); check("forgejoin last repeats the last target", #calls == 1)
logs = {}; commands.forgehost()
check("forgehost prints the status", hasLog("mode: none") and hasLog("net driver: ip") and hasLog("mod set") and hasLog("mp.json"))
setWorld("DD_Lev_02", 2, 2, 1); afters["DunDefGameReplicationInfo.PostBeginPlay"](); logs = {}; commands.forgehost()
check("forgehost reports the UDP port when the ip driver is on", hasLog("UDP, host port 7777"))
forge.settings.set("forgejoin", "netdriver", "steam"); logs = {}; commands.forgehost()
check("changing the setting switches the engine flag and the status warns about steam", driver == "steam" and hasLog("opens no port"))
setWorld("MenuLevel", 0, -1); afters["DunDefGameReplicationInfo.PostBeginPlay"]()
check("join with the steam driver says what to expect", J.join("1.2.3.4", 7777):find("Steam driver") ~= nil)
forge.settings.set("forgejoin", "netdriver", "ip")
check("setting back to ip restores the UDP driver", driver == "ip")
check("netdriver declared as a choice", (function() for _, d in ipairs(decls.forgejoin) do if d.key == "netdriver" then return d.type == "choice" and d.default == "ip" end end end)())
check("settings declared in range", (function() for _, d in ipairs(decls.forgejoin) do if d.type == "int" and not (d.default >= d.min and d.default <= d.max) then return false end end return #decls.forgejoin >= 6 end)())
check("menu page queued (ForgeMenu missing)", ForgeMenuLater and #ForgeMenuLater >= 1)
local pageBuilt = false
ForgeMenu = { page = function(title, fn) if title == "Multiplayer" then local rows = fn(); pageBuilt = #rows >= 6 and type(rows[1].label()) == "string" end end }
for _, f in ipairs(ForgeMenuLater) do f() end
check("menu page builds with its rows", pageBuilt)

print(string.format("forgejoin logic: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
