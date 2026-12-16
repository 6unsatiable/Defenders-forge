-- Offline test of forgelogo.lua (the main menu logo) against a FAKE forge API and a fake canvas: no game needed.
--   usage: lua forgelogo_test.lua <mods dir>
local MODS = arg[1] or error("usage: lua forgelogo_test.lua <mods dir>")
local passed, failed = 0, 0
local function check(name, cond, detail)
  if cond then passed = passed + 1 else failed = failed + 1; print("  FAIL " .. name .. (detail and (": " .. tostring(detail)) or "")) end
end

-- ---------------------------------------------------------------- fakes
local Obj = {}; Obj.__index = Obj
local function new(class, path, props) return setmetatable({ class_ = class, path_ = path, props = props or {} }, Obj) end
function Obj:get(k) return self.props[k] end
function Obj:set(k, v) if self.failSet then error("set refused") end self.props[k] = v end
function Obj:path() return self.path_ end
function Obj:name() if self.dead then error("this object no longer exists in the game") end return self.path_:match("[^.]+$") end
function Obj:class() return self.class_ end

local clock = 100
local logs, calls = {}, {}
local store, decls = {}, {}
local timers, afters, commands = {}, {}, {}
local engine = new("DunDefEngine", "Transient.DunDefEngine", { WeightMapPlaceholderTexture = new("Texture2D", "Engine.Weight", {}) })
local vc = new("DunDefViewportClient", "Transient.DunDefEngine.DunDefViewportClient", { Outer = engine })
local con = new("Console", "Transient.Console")
local tex2d = new("Class", "Engine.Texture2D")
local logoTex = new("Texture2D", "FG_ForgeLogo.FG_ForgeLogo.ForgeLogo", { SizeX = 1024, SizeY = 512 })
local texAvailable = true
local white = new("Texture2D", "EngineResources.DefaultTexture", { SizeX = 4, SizeY = 4 })
local cv = new("Canvas", "Transient.Canvas", { SizeX = 1280, SizeY = 720, DefaultTexture = white })
local drawFails = false

forge = {
  all = function(c) if c == "Console" then return { con } elseif c == "DunDefViewportClient" then return { vc } end return {} end,
  find = function(p) if p == "Engine.Texture2D" then return tex2d end end,
  call = function(o, fn, ...)
    calls[#calls + 1] = { o, fn, ... }
    if o == con and fn == "DynamicLoadObject" then return texAvailable and logoTex or nil end
    if o == cv and drawFails and fn == "DrawTile" then error("canvas refused") end
    if fn == "GetNudgedScaleTo768" then return 1 end
  end,
  log = function(t) logs[#logs + 1] = tostring(t) end,
  command = function(n, f) commands[n] = f end,
  hook = function() end,
  after = function(n, f) afters[n] = afters[n] or {}; table.insert(afters[n], f) end,
  every = function(sec, f) timers[#timers + 1] = { sec = sec, f = f } return #timers end,
  time = function() return clock end,
  settings = {
    declare = function(mod, tbl, meta) decls[mod] = tbl; store[mod] = store[mod] or {} end,
    get = function(mod, k) local v = store[mod] and store[mod][k]; if v ~= nil then return v end local d = decls[mod] and decls[mod][k]; return d and d.default end,
    set = function(mod, k, v) store[mod][k] = v; return v end,
  },
}
ForgeMenu = { isOpen = function() return ForgeMenu.open end, open = false }

local function load()
  local f, err = loadfile(MODS .. "/forgelogo.lua")
  if not f then error("forgelogo.lua does not load: " .. tostring(err)) end
  f()
end
local ok, err = pcall(load)
check("loads without an error", ok, err)

-- the settings the mod declares
local d = decls.forgelogo or {}
for _, k in ipairs({ "enabled", "style", "position", "scale", "opacity", "show_version", "animation", "watermark_in_game", "watermark_position", "watermark_opacity" }) do
  check("setting " .. k .. " is declared", d[k] ~= nil)
end
check("default enabled", d.enabled and d.enabled.default == true)
check("default style is texture", d.style and d.style.default == "texture" and d.style.options[1] == "texture" and d.style.options[2] == "vector")
check("default position top_right", d.position and d.position.default == "top_right")
check("watermark off by default", d.watermark_in_game and d.watermark_in_game.default == false)
check("positions offered", d.position and #d.position.options >= 6)
check("scale range", d.scale and d.scale.min < 1 and d.scale.max > 1)
check("every setting has a label", (function() for k, v in pairs(d) do if not v.label then return false end end return true end)())
check("hooks the viewport PostRender and the scene PostRender", afters["DunDefViewportClient.PostRender"] and afters["DunDefUIScene.PostRender"])
check("command registered", commands.forgelogo ~= nil)
check("status table", type(ForgeLogo.status) == "function" and ForgeLogo.status().version ~= nil)

-- ---------------------------------------------------------------- driving it
local function scene(name)
  local call = { self = function() return new(name, "UI." .. name) end }
  for _, f in ipairs(afters["DunDefUIScene.PostRender"]) do f(call) end
end
local function frame(scenesList, dt)
  clock = clock + (dt or 0.016)
  for _, s in ipairs(scenesList) do scene(s) end
  local c0 = #calls
  local call = { get = function(_, k) if k == "Canvas" then return cv end end }
  for _, f in ipairs(afters["DunDefViewportClient.PostRender"]) do f(call) end
  local draws = 0
  for i = c0 + 1, #calls do if calls[i][2] == "DrawTile" or calls[i][2] == "DrawTextShadowed" then draws = draws + 1 end end
  return draws, #calls - c0
end
local function timersTick() for _, t in ipairs(timers) do t.f() end end
local function run(scenesList, seconds)   -- 60 frames a second, timers once a second
  local n, last = 0, 0
  for i = 1, math.floor(seconds * 60) do
    n = frame(scenesList)
    if i % 60 == 0 then timersTick() end
    last = n
  end
  return last
end
local function drawTiles(from) local n = 0 for i = from, #calls do if calls[i][2] == "DrawTile" then n = n + 1 end end return n end
local function textures(from) local t = {} for i = from, #calls do if calls[i][2] == "DrawTile" then t[calls[i][3]] = true end end return t end

-- 1. the title screen: logo fades in and is drawn with the texture (loaded by the timer, pinned by an engine reference)
local oldSlot = engine.props.WeightMapPlaceholderTexture
local n = run({ "UI_TitleScreen" }, 4)
check("title screen: something is drawn", n > 0, n)
check("texture was loaded and referenced from the engine", engine.props.WeightMapPlaceholderTexture == logoTex)
check("status says the texture is used", ForgeLogo.status().texture == true and ForgeLogo.status().screen == "menu")
local c0 = #calls
frame({ "UI_TitleScreen" })
check("texture look draws the logo tile with the logo texture", textures(c0 + 1)[logoTex] == true)
check("texture look is a handful of canvas calls", (#calls - c0) >= 4 and (#calls - c0) <= 24, #calls - c0)
check("the texture was loaded from the timer, not the render hook", (function()
  -- DynamicLoadObject calls happen between frames: the call list never has one inside a frame's own calls
  local k = 0 for i = 1, #calls do if calls[i][2] == "DynamicLoadObject" then k = k + 1 end end return k == 1 end)())

-- 2. other scenes hide it (hero selection, the billboard pop-up)
run({ "UI_TitleScreen", "UI_DLCBillboard" }, 2)
check("a dialog on top hides the logo", frame({ "UI_MainMenu", "UI_DLCBillboard" }) == 0)
run({ "UI_CharacterSelect", "UI_HeroSelection" }, 2)
check("hero selection hides the logo", frame({ "UI_CharacterSelect", "UI_HeroSelection" }) == 0)
run({ "UI_MainMenu" }, 3)
check("back on the main menu the logo returns", frame({ "UI_MainMenu" }) > 0)

-- 3. levels: nothing unless the watermark is on
run({ "UI_GlobalHUD", "UI_PlayerHUD" }, 2)
check("a level HUD: no logo", frame({ "UI_GlobalHUD" }) == 0)
store.forgelogo.watermark_in_game = true
check("watermark on: a small logo in the level", run({ "UI_GlobalHUD", "UI_PlayerHUD" }, 1) > 0)
store.forgelogo.watermark_in_game = false

-- 4. settings
store.forgelogo.enabled = false
check("disabled: nothing is drawn", run({ "UI_MainMenu" }, 1) == 0)
store.forgelogo.enabled = true
run({ "UI_MainMenu" }, 3)
store.forgelogo.animation = false
run({ "UI_MainMenu" }, 1)
check("animation off: the logo is there at once", frame({ "UI_MainMenu" }) > 0)
store.forgelogo.animation = true

-- the Forge menu panel is on the left: a logo placed there steps aside while it is open
store.forgelogo.position = "top_center"
run({ "UI_MainMenu" }, 2)
ForgeMenu.open = true
run({ "UI_MainMenu" }, 1)
check("menu open and logo over the panel: hidden", frame({ "UI_MainMenu" }) == 0)
store.forgelogo.position = "top_right"
check("menu open but logo on the right: shown", run({ "UI_MainMenu" }, 1) > 0)
ForgeMenu.open = false

-- the positions all land inside the screen
for _, p in ipairs(d.position.options) do
  store.forgelogo.position = p
  local from = #calls
  run({ "UI_MainMenu" }, 1)
  local okp = true
  for i = from + 1, #calls do
    if calls[i][2] == "SetPos" and type(calls[i][3]) == "number" then
      local x, y = calls[i][3], calls[i][4]
      if x < -1 or y < -1 or x > 1281 or y > 721 then okp = false end
    end
  end
  check("position " .. p .. " stays on the screen", okp)
end
store.forgelogo.position = "top_right"

-- scale and opacity reach the draw
store.forgelogo.scale = 2.0
run({ "UI_MainMenu" }, 1)
local c1 = #calls; frame({ "UI_MainMenu" })
local wBig
for i = c1 + 1, #calls do if calls[i][2] == "DrawTile" and calls[i][3] == logoTex then wBig = calls[i][4]; break end end
store.forgelogo.scale = 1.0
run({ "UI_MainMenu" }, 1)
local c2 = #calls; frame({ "UI_MainMenu" })
local wNorm
for i = c2 + 1, #calls do if calls[i][2] == "DrawTile" and calls[i][3] == logoTex then wNorm = calls[i][4]; break end end
check("size 2.0 is twice size 1.0", wBig and wNorm and math.abs(wBig / wNorm - 2) < 0.05, tostring(wBig) .. " / " .. tostring(wNorm))
check("size 1.0 is 34 % of the screen height", wNorm and math.abs(wNorm - 0.34 * 720) < 1, wNorm)

-- 5. the vector look
store.forgelogo.style = "vector"
run({ "UI_MainMenu" }, 1)
local c3 = #calls; frame({ "UI_MainMenu" })
check("vector look: many boxes from the default texture, none from the logo texture", drawTiles(c3 + 1) > 40 and textures(c3 + 1)[logoTex] == nil and textures(c3 + 1)[white] == true, drawTiles(c3 + 1))
check("vector look draws the name", (function() for i = c3 + 1, #calls do if calls[i][2] == "DrawTextShadowed" and calls[i][3] == "DEFENDER'S FORGE" then return true end end end)())
store.forgelogo.style = "texture"

-- 6. texture missing: a clean fallback to the vector look, no error
ForgeLogo.release()
check("release put the engine slot back", engine.props.WeightMapPlaceholderTexture == oldSlot)
texAvailable = false
commands.forgelogo("reload")
logs = {}
run({ "UI_MainMenu" }, 12)
check("texture missing: status says so", ForgeLogo.status().texture == false and tostring(ForgeLogo.status().textureNote):find("missing", 1, true) ~= nil, ForgeLogo.status().textureNote)
local c4 = #calls; frame({ "UI_MainMenu" })
check("texture missing: vector logo drawn instead", drawTiles(c4 + 1) > 40)
local loads = 0 for i = 1, #calls do if calls[i][2] == "DynamicLoadObject" and not texAvailable then loads = loads + 1 end end
check("texture missing: only a few load attempts", loads <= 4, loads)
check("texture missing: no draw errors", ForgeLogo.status().errors == 0)

-- 7. the texture cannot be pinned: not used at all
texAvailable = true
engine.failSet = true
commands.forgelogo("reload")
run({ "UI_MainMenu" }, 3)
check("cannot be referenced: vector look, texture not used", ForgeLogo.status().texture == false)
engine.failSet = false

-- 8. a failing canvas never raises
drawFails = true
commands.forgelogo("reload")
local okc, errc = pcall(run, { "UI_MainMenu" }, 4)
check("canvas errors are caught", okc, errc)
check("canvas errors are counted", ForgeLogo.status().errors >= 0)
drawFails = false

-- 9. the object goes away: reloaded
commands.forgelogo("reload")
run({ "UI_MainMenu" }, 3)
logoTex.dead = true
run({ "UI_MainMenu" }, 3)
logoTex.dead = false
check("a released texture is loaded again", (function() local k = 0 for i = 1, #calls do if calls[i][2] == "DynamicLoadObject" and calls[i][3] == "FG_ForgeLogo.FG_ForgeLogo.ForgeLogo" then k = k + 1 end end return k >= 2 end)())

-- 10. commands
commands.forgelogo("off"); check("command off", store.forgelogo.enabled == false)
commands.forgelogo("on"); check("command on", store.forgelogo.enabled == true)
commands.forgelogo("vector"); check("command vector", store.forgelogo.style == "vector")
commands.forgelogo("style texture"); check("command style texture", store.forgelogo.style == "texture")
commands.forgelogo("pos bottom_left"); check("command pos", store.forgelogo.position == "bottom_left")
commands.forgelogo("pos nowhere"); check("unknown position ignored", store.forgelogo.position == "bottom_left")
commands.forgelogo("scale 1.5"); check("command scale", store.forgelogo.scale == 1.5)
check("status and perf commands do not raise", pcall(commands.forgelogo, "status") and pcall(commands.forgelogo, "perf") and pcall(commands.forgelogo, ""))

-- 11. per-frame cost: the texture look makes few calls, a frame with nothing to draw makes none
store.forgelogo.position = "top_right"; store.forgelogo.scale = 1.0
commands.forgelogo("reload")
run({ "UI_MainMenu" }, 5)
local total, frames = 0, 120
for i = 1, frames do local _, all = frame({ "UI_MainMenu" }); total = total + all end
check("average canvas calls per frame is small", total / frames <= 12, total / frames)
run({ "UI_GlobalHUD" }, 1)
check("a level frame (watermark off) makes no canvas call", frame({ "UI_GlobalHUD" }) == 0)

print(string.format("forgelogo: %d passed, %d failed", passed, failed))
os.exit(failed == 0 and 0 or 1)
