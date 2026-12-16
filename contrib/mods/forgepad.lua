-- Gamepad support for the Forge menu and for draft picks.   Tested in the game with injected keys only, no physical controller yet (see docs/accessibility.md).
--   Console: forgepad [status|on|off|keys|reset]
--   Forge menu: "Gamepad" page (what each button does, switches)
-- The game reports a controller button through Console.InputKey like a key, with a key name. The names (checked against the name tables of Engine.upk,
-- see docs/accessibility.md) are:
--   XboxTypeS_A B X Y Start Back LeftShoulder RightShoulder LeftTrigger RightTrigger LeftThumbstick RightThumbstick DPad_Up DPad_Down DPad_Left DPad_Right
--   Gamepad_LeftStick_Up/Down/Left/Right and Gamepad_RightStick_Up/Down/Left/Right (the engine's digital version of the sticks)
-- Default buttons (every one is a setting, "a|b" = either button):
--   open / close the menu   hold Left shoulder, press Back          up / down  D-pad or left stick
--   change a value          D-pad left / right or left stick        select     A        back  B (at the top level it closes the menu)
--   page up / down          Left / Right trigger                    close      Back
--   draft picks (menu closed, only while a draft is open)  D-pad Left / Up / Right / Down = choice 1 / 2 / 3 / 4
-- How a button reaches the menu: forgemenu.lua keeps its movement function private. If it offers ForgeMenu.act(action) this mod calls that; otherwise it sends the
-- keyboard key the menu is bound to (ForgeKeys.get("menu_up") ...) through Console.InputKey ("keyboard injection", the fallback; needs the game to run the hooks on a
-- call made from Lua, which only the game can confirm).
-- Other mods:  ForgePad.addDraft("name", { count = function() return numberOfChoicesOpen end, pick = function(i) ... return true end })
--   ForgePad.label(key) -> "A", "D-pad up" ...   ForgePad.isPad(key)   ForgePad.bindings()   ForgePad.lastUsed() -> forge.time() of the last pad button
-- Cost: the Console.InputKey hook returns after one string byte for every key that is not a pad name; a held-button repeat is one comparison per frame while nothing is held.
local S = forge.settings
local MOD = "forgepad"
local floor = math.floor

S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Gamepad support", desc = "Master switch: the controller can drive the Forge menu and pick drafts", order = 1 },
  { key = "menu", type = "bool", default = true, label = "Gamepad drives the Forge menu", desc = "The controller moves through the Forge menu pages and rows", order = 2 },
  { key = "draft", type = "bool", default = true, label = "Gamepad picks drafts", desc = "While a draft is open and the menu is closed the draft buttons pick a choice", order = 3 },
  { key = "swallow", type = "bool", default = true, label = "Hide these buttons from the game while they are used here", desc = "Off: the game also sees the button (it may jump or attack as well)", order = 4 },
  { key = "hints", type = "bool", default = true, label = "Button hints under the menu", desc = "A line of button names under the menu panel (after you used the pad)", order = 5 },
  { key = "hints_always", type = "bool", default = false, label = "Show the button hints even before the pad was used", desc = "Show the hint line whenever the menu is open", order = 6 },
  { key = "repeat_delay", type = "number", default = 0.45, min = 0.15, max = 1.2, step = 0.05, label = "Hold to repeat: first delay (s)", desc = "How long a held direction waits before it starts repeating", order = 7 },
  { key = "repeat_rate", type = "number", default = 0.12, min = 0.04, max = 0.5, step = 0.02, label = "Hold to repeat: interval (s)", desc = "Time between repeats while a direction is held", order = 8 },
  { key = "hint_scale", type = "number", default = 1.0, min = 0.6, max = 2.0, step = 0.1, label = "Hint text size", desc = "Size of the button hint line under the menu", order = 9 },
  { key = "b_open", type = "string", default = "XboxTypeS_LeftShoulder+XboxTypeS_Back", label = "Open / close the menu", desc = "Hold the first button(s), press the last one: a+b+c. Several choices: x|y. None = no button", order = 11 },
  { key = "b_up", type = "string", default = "XboxTypeS_DPad_Up|Gamepad_LeftStick_Up", label = "Menu: up", desc = "Button names separated by |, for example XboxTypeS_DPad_Up|Gamepad_LeftStick_Up (list: console forgepad keys)", order = 12 },
  { key = "b_down", type = "string", default = "XboxTypeS_DPad_Down|Gamepad_LeftStick_Down", label = "Menu: down", desc = "Button names separated by |", order = 13 },
  { key = "b_left", type = "string", default = "XboxTypeS_DPad_Left|Gamepad_LeftStick_Left", label = "Menu: value down (left)", desc = "Button names separated by |", order = 14 },
  { key = "b_right", type = "string", default = "XboxTypeS_DPad_Right|Gamepad_LeftStick_Right", label = "Menu: value up (right)", desc = "Button names separated by |", order = 15 },
  { key = "b_select", type = "string", default = "XboxTypeS_A", label = "Menu: select", desc = "Button name, for example XboxTypeS_A", order = 16 },
  { key = "b_back", type = "string", default = "XboxTypeS_B", label = "Menu: back", desc = "Button name, for example XboxTypeS_B", order = 17 },
  { key = "b_pgup", type = "string", default = "XboxTypeS_LeftTrigger", label = "Menu: page up", desc = "Button name; jumps a page up in a long list", order = 18 },
  { key = "b_pgdn", type = "string", default = "XboxTypeS_RightTrigger", label = "Menu: page down", desc = "Button name; jumps a page down in a long list", order = 19 },
  { key = "b_close", type = "string", default = "XboxTypeS_Back", label = "Menu: close", desc = "Button name that closes the menu from anywhere", order = 20 },
  { key = "b_pick1", type = "string", default = "XboxTypeS_DPad_Left", label = "Draft: choice 1", desc = "Button for the first choice while a draft is open (menu closed)", order = 31 },
  { key = "b_pick2", type = "string", default = "XboxTypeS_DPad_Up", label = "Draft: choice 2", desc = "Button for the second choice while a draft is open", order = 32 },
  { key = "b_pick3", type = "string", default = "XboxTypeS_DPad_Right", label = "Draft: choice 3", desc = "Button for the third choice while a draft is open", order = 33 },
  { key = "b_pick4", type = "string", default = "XboxTypeS_DPad_Down", label = "Draft: choice 4", desc = "Button for the fourth choice while a draft is open", order = 34 },
  { key = "b_pick5", type = "string", default = "None", label = "Draft: choice 5", desc = "Button for the fifth choice (some drafts offer five); None = unused", order = 35 },
  { key = "pick_hold", type = "string", default = "None", label = "Draft: hold this button to pick", desc = "None = the draft buttons work alone. Set e.g. XboxTypeS_LeftShoulder if the D-pad is needed in the game while a draft is open", order = 36 },
}, { label = "Gamepad" })
local function opt(k) return S.get(MOD, k) end

ForgePad = ForgePad or {}
local NAMES = {   -- display names; also the list of key names this mod knows (all of them exist in Engine.upk)
  XboxTypeS_A = "A", XboxTypeS_B = "B", XboxTypeS_X = "X", XboxTypeS_Y = "Y", XboxTypeS_Start = "Start", XboxTypeS_Back = "Back",
  XboxTypeS_LeftShoulder = "LB", XboxTypeS_RightShoulder = "RB", XboxTypeS_LeftTrigger = "LT", XboxTypeS_RightTrigger = "RT",
  XboxTypeS_LeftThumbstick = "L3", XboxTypeS_RightThumbstick = "R3",
  XboxTypeS_DPad_Up = "D-pad up", XboxTypeS_DPad_Down = "D-pad down", XboxTypeS_DPad_Left = "D-pad left", XboxTypeS_DPad_Right = "D-pad right",
  Gamepad_LeftStick_Up = "left stick up", Gamepad_LeftStick_Down = "left stick down", Gamepad_LeftStick_Left = "left stick left", Gamepad_LeftStick_Right = "left stick right",
  Gamepad_RightStick_Up = "right stick up", Gamepad_RightStick_Down = "right stick down", Gamepad_RightStick_Left = "right stick left", Gamepad_RightStick_Right = "right stick right",
}
function ForgePad.isPad(key) return NAMES[key] ~= nil end
function ForgePad.label(key) return NAMES[key] or tostring(key) end
function ForgePad.keyNames() local l = {}; for k in pairs(NAMES) do l[#l + 1] = k end table.sort(l) return l end

-- ------------------------------------------------------------------ binding tables (rebuilt when a setting changes)
local ACTIONS = { "up", "down", "left", "right", "select", "back", "pgup", "pgdn", "close" }
local ACTION_SETTING = { up = "b_up", down = "b_down", left = "b_left", right = "b_right", select = "b_select", back = "b_back", pgup = "b_pgup", pgdn = "b_pgdn", close = "b_close" }
local REPEATS = { up = true, down = true, left = true, right = true }
local ACTION_TEXT = { up = "up", down = "down", left = "value -", right = "value +", select = "select", back = "back", pgup = "page up", pgdn = "page down", close = "close menu" }
local menuMap = {}      -- key -> action (the first binding of a key wins)
local openChord = {}    -- { keys = {...}, last = key } list of chords
local pickMap = {}      -- key -> choice number
local pickHold
local hintText = ""
local function parseKeys(v)   -- "a|b" -> { "a", "b" } (names that are not made of letters, digits and _ are dropped)
  local l = {}
  if type(v) ~= "string" or v == "" or v:lower() == "none" then return l end
  for part in v:gmatch("[^|,]+") do
    part = part:gsub("%s+", "")
    if part:match("^[%w_]+$") then l[#l + 1] = part end
  end
  return l
end
local function parseChords(v)   -- "a+b|c" -> { { "a", "b" }, { "c" } }
  local out = {}
  if type(v) ~= "string" or v == "" or v:lower() == "none" then return out end
  for alt in v:gmatch("[^|,]+") do
    local keys = {}
    for k in alt:gmatch("[^+]+") do k = k:gsub("%s+", ""); if k:match("^[%w_]+$") then keys[#keys + 1] = k end end
    if #keys > 0 then out[#out + 1] = keys end
  end
  return out
end
local function chordLabel(v)
  local alts = {}
  for _, c in ipairs(parseChords(v)) do local p = {}; for i, k in ipairs(c) do p[i] = ForgePad.label(k) end alts[#alts + 1] = table.concat(p, " + ") end
  return #alts > 0 and table.concat(alts, " or ") or "(none)"
end
local function rebuild()
  menuMap, pickMap = {}, {}
  for _, a in ipairs(ACTIONS) do
    for _, k in ipairs(parseKeys(opt(ACTION_SETTING[a]))) do if not menuMap[k] then menuMap[k] = a end end
  end
  openChord = parseChords(opt("b_open"))
  for i = 1, 5 do for _, k in ipairs(parseKeys(opt("b_pick" .. i))) do if not pickMap[k] then pickMap[k] = i end end end
  local h = parseKeys(opt("pick_hold")); pickHold = h[1]
  -- the hint line under the menu
  local parts = {}
  local function add(a, text) local keys = parseKeys(opt(ACTION_SETTING[a])); if #keys > 0 then parts[#parts + 1] = ForgePad.label(keys[1]) .. " " .. text end end
  add("select", "select"); add("back", "back")
  local u, d = parseKeys(opt("b_up"))[1], parseKeys(opt("b_down"))[1]
  if u and d then table.insert(parts, 1, ForgePad.label(u) .. " / " .. ForgePad.label(d) .. " move") end
  local l, r = parseKeys(opt("b_left"))[1], parseKeys(opt("b_right"))[1]
  if l and r then table.insert(parts, 2, ForgePad.label(l) .. " / " .. ForgePad.label(r) .. " change") end
  add("pgup", "page up"); add("pgdn", "page down"); add("close", "close")
  hintText = table.concat(parts, "   ")
end
function ForgePad.bindings()
  local m = {}
  for k, a in pairs(menuMap) do m[k] = a end
  return m
end
function ForgePad.hint() return hintText end
rebuild()
forge.settings.onchange(MOD, function() rebuild() end)

-- ------------------------------------------------------------------ draft sources
local drafts = {}   -- name -> { count = fn, pick = fn }
function ForgePad.addDraft(name, def)
  if type(name) ~= "string" or type(def) ~= "table" or type(def.count) ~= "function" or type(def.pick) ~= "function" then return false end
  drafts[name] = def
  return true
end
function ForgePad.removeDraft(name) drafts[name] = nil end
local function openDraft()   -- name, count of the first draft that is open
  for name, d in pairs(drafts) do
    local ok, n = pcall(d.count)
    if ok and type(n) == "number" and n > 0 then return name, n end
  end
end
function ForgePad.draftOpen() return openDraft() end
-- the drafts of the bundled mods (looked up when asked, so the load order does not matter)
ForgePad.addDraft("runmods", {
  count = function()
    if not (RunMods and RunMods.draft) then return 0 end
    local d = RunMods.draft()
    return (d and not d.picked and d.options and #d.options) or 0
  end,
  pick = function(i) local ok = RunMods.pick(i); return ok and true or false end,
})
ForgePad.addDraft("roguelike", {
  count = function()
    if not (Rogue and Rogue.run) then return 0 end
    local r = Rogue.run()
    return (r and r.phase == "draft" and r.draft and #r.draft) or 0
  end,
  pick = function(i)
    local c = ForgeNet and ForgeNet.first and ForgeNet.first("Console", 30) or forge.all("Console")[1]
    if not c then return false end
    forge.call(c, "ConsoleCommand", "rogue pick " .. i)   -- the Roguelike mod's own command (needs the game to route Forge commands from ConsoleCommand, which the Forge menu already relies on)
    return true
  end,
})

-- ------------------------------------------------------------------ pressing
local held = {}        -- pad key -> true while down
local taken = {}       -- pad key -> true while its press was used here (repeats and the release are swallowed too)
local rep              -- { key, action, at } a held direction that repeats
local lastUsed = -1000
local injecting = false
local stats = { menu = 0, picks = 0, injected = 0, opened = 0 }
function ForgePad.lastUsed() return lastUsed end
function ForgePad.stats() return stats end

local KEY_OF = { up = "menu_up", down = "menu_down", left = "menu_left", right = "menu_right", select = "menu_select", back = "menu_back" }
local DEFAULT_KEY = { menu_up = "NumPadEight", menu_down = "NumPadTwo", menu_left = "NumPadFour", menu_right = "NumPadSix", menu_select = "NumPadFive", menu_back = "NumPadZero" }
local ALT_KEY = { pgup = "PageUp", pgdn = "PageDown" }   -- fixed keys the menu always knows (while "also accept arrows ..." is on)
local function injectKey(key)
  local c = ForgeNet and ForgeNet.first and ForgeNet.first("Console", 30) or forge.all("Console")[1]
  if not c then return false end
  injecting = true
  local ok, err = pcall(forge.call, c, "InputKey", 0, key, 0, 1.0, true)
  injecting = false
  if not ok then forge.log("forgepad: could not send " .. key .. ": " .. tostring(err)); return false end
  stats.injected = stats.injected + 1
  return true
end
local function menuAct(action)
  if not (ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen()) then return false end
  if action == "close" then ForgeMenu.setOpen(false); return true end
  if ForgeMenu.act then local ok, err = pcall(ForgeMenu.act, action); if not ok then forge.log("forgepad: menu action failed: " .. tostring(err)) end return true end
  local id = KEY_OF[action]
  local key = id and ((ForgeKeys and ForgeKeys.get and ForgeKeys.get(id)) or DEFAULT_KEY[id])
  key = key or ALT_KEY[action]
  if not key or key == "None" then return false end
  injectKey(key)
  return true
end

local function chordPressed(key)   -- a chord whose last key is `key` and whose other keys are held
  for _, c in ipairs(openChord) do
    if c[#c] == key then
      local all = true
      for i = 1, #c - 1 do if not held[c[i]] then all = false; break end end
      if all then return c end
    end
  end
end

local function menuOpen() return ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() end
local function stopRepeat() rep = nil end

forge.hook("Console.InputKey", function(call)
  if injecting then return end
  local key = tostring(call:get("Key"))
  local b = key:byte(1)
  if b ~= 88 and b ~= 71 then return end             -- "X" or "G": only XboxTypeS_* and Gamepad_* names go further
  if not NAMES[key] then return end
  if not opt("enabled") then return end
  local ev = tonumber(call:get("Event")) or 0
  local now = forge.time()
  if ev == 1 then
    held[key] = nil
    if rep and rep.key == key then rep = nil end
    if taken[key] then taken[key] = nil; if opt("swallow") then call:block(true) end end
    return
  end
  if ev == 2 then   -- the engine's own repeat: ours replaces it; only keep the game from seeing a taken button
    if taken[key] and opt("swallow") then call:block(true) end
    return
  end
  if ev ~= 0 then return end
  held[key] = true
  lastUsed = now
  local isOpen = menuOpen()
  local used = false
  -- 1. the menu open / close chord (also closes the menu)
  if opt("menu") and chordPressed(key) then
    if ForgeMenu and ForgeMenu.setOpen then ForgeMenu.setOpen(not isOpen); stats.opened = stats.opened + 1; used = true; stopRepeat() end
  -- 2. an open menu: movement
  elseif isOpen and opt("menu") then
    local a = menuMap[key]
    if a then
      used = menuAct(a); stats.menu = stats.menu + 1
      if used and REPEATS[a] then rep = { key = key, action = a, at = now + opt("repeat_delay") } else rep = nil end
    end
  -- 3. a draft is open (menu closed)
  elseif not isOpen and opt("draft") and pickMap[key] and (not pickHold or held[pickHold]) then
    local name = openDraft()
    if name then
      local ok, picked = pcall(drafts[name].pick, pickMap[key])
      if ok and picked then used = true; stats.picks = stats.picks + 1 end
    end
  end
  if used then
    taken[key] = true
    if opt("swallow") then call:block(true) end
  end
end)

forge.tick(function()
  if not rep then return end
  local now = forge.time()
  if now < rep.at then return end
  if not (held[rep.key] and menuOpen() and opt("enabled")) then rep = nil; return end
  rep.at = now + opt("repeat_rate")
  menuAct(rep.action)
end)

-- a draft that just opened: a one-time notice when the pad was used lately
local lastDraft = false
forge.every(0.5, function()
  if not opt("enabled") or not opt("draft") then lastDraft = false; return end
  local open = openDraft() ~= nil
  if open and not lastDraft and forge.time() - lastUsed < 300 and ForgeMenu and ForgeMenu.flash then
    local p = {}
    for i = 1, 4 do local k = parseKeys(opt("b_pick" .. i))[1]; if k then p[#p + 1] = ForgePad.label(k) .. " = " .. i end end
    if #p > 0 then pcall(ForgeMenu.flash, "Draft: " .. table.concat(p, ", ")) end
  end
  lastDraft = open
end)

-- ------------------------------------------------------------------ button hints under the menu
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not (opt("enabled") and opt("hints") and hintText ~= "" and menuOpen()) then return end
  if not opt("hints_always") and forge.time() - lastUsed > 20 then return end
  local st = ForgeMenu.state and ForgeMenu.state()
  local l = st and st.layout
  if not l then return end
  local cv = call:get("Canvas"); if not cv then return end
  local tex = cv:get("DefaultTexture"); if not tex then return end
  local T = (ForgeMenu.theme and ForgeMenu.theme()) or { bg = { 12, 10, 8 }, accent = { 230, 190, 90 }, text = { 215, 205, 170 } }
  local sc = (l.sc or 1) * opt("hint_scale")
  local ch = cv:get("SizeY") or 768
  local h = 22 * sc
  local y = l.y + l.h + 4 * sc
  if y + h > ch then y = l.y - h - 4 * sc end
  if y < 0 then y = 0 end
  forge.call(cv, "SetDrawColor", floor(T.bg[1]), floor(T.bg[2]), floor(T.bg[3]), 215)
  forge.call(cv, "SetPos", l.x, y)
  forge.call(cv, "DrawTile", tex, l.w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))
  forge.call(cv, "SetDrawColor", floor(T.text[1]), floor(T.text[2]), floor(T.text[3]), 255)
  forge.call(cv, "SetPos", l.x + 8 * sc, y + 3 * sc)
  local ts = sc * 0.62   -- the line is as long as the bindings are: shrink it to the width of the menu panel
  if HudLayout and HudLayout.measure then
    local ok, w = pcall(HudLayout.measure, cv, hintText, ts)
    if ok and type(w) == "number" and w > l.w - 16 * sc then ts = ts * (l.w - 16 * sc) / w end
  end
  forge.call(cv, "DrawTextShadowed", hintText, false, ts, ts, false, false, WHITE, -1, -1, -1, -1)
end)

-- ------------------------------------------------------------------ command and menu
local function clear() held, taken, rep = {}, {}, nil end
forge.settings.onchange(MOD, function(key, new) if key == "enabled" and not new then clear() end end)
forge.command("forgepad", function(args)
  local a = tostring(args or ""):lower():match("%S+") or "status"
  if a == "on" or a == "off" then S.set(MOD, "enabled", a == "on"); forge.log("forgepad " .. a)
  elseif a == "keys" then
    forge.log("forgepad: button names the game reports (XboxTypeS_ ... = buttons):")
    forge.log(table.concat(ForgePad.keyNames(), " "))
  elseif a == "reset" then
    for _, d in ipairs(S.declared()) do if d.mod == MOD then for _, s in ipairs(d.settings) do S.reset(MOD, s.key) end end end
    forge.log("forgepad: every binding is back to its default")
  else
    local n, c = openDraft()
    forge.log(string.format("forgepad: %s; menu %s, draft %s; last pad button %s; menu actions %d, draft picks %d, keys sent %d%s", opt("enabled") and "ON" or "off",
      opt("menu") and "on" or "off", opt("draft") and "on" or "off", lastUsed > 0 and string.format("%.0f s ago", forge.time() - lastUsed) or "never", stats.menu, stats.picks, stats.injected,
      n and (" (a " .. n .. " draft with " .. c .. " choices is open)") or ""))
    forge.log("forgepad: " .. (ForgeMenu and ForgeMenu.act and "the menu offers ForgeMenu.act (direct)" or "ForgeMenu.act is missing: using keyboard injection"))
  end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function() ForgeMenu.page("Gamepad", function()
  local rows = {
    { label = function() return "Gamepad support: " .. (opt("enabled") and "ON" or "off") end, kind = "bool", name = "Gamepad support", on = function() return opt("enabled") end,
      enter = function() S.nudge(MOD, "enabled", 1) end, hint = function() return "Switch off if the controller does something else you need" end },
    { label = function() return "Menu: " .. (opt("menu") and "ON" or "off") end, kind = "bool", name = "Menu", on = function() return opt("menu") end, enter = function() S.nudge(MOD, "menu", 1) end },
    { label = function() return "Draft picks: " .. (opt("draft") and "ON" or "off") end, kind = "bool", name = "Draft picks", on = function() return opt("draft") end, enter = function() S.nudge(MOD, "draft", 1) end },
    { header = "What the buttons do", label = function() return "What the buttons do" end },
    { label = function() return "Open / close: " .. chordLabel(opt("b_open")) end, kind = "info" },
  }
  for _, a in ipairs(ACTIONS) do
    rows[#rows + 1] = { label = function()
      local p = {}; for _, k in ipairs(parseKeys(opt(ACTION_SETTING[a]))) do p[#p + 1] = ForgePad.label(k) end
      return (ACTION_TEXT[a]:gsub("^%l", string.upper)) .. ": " .. (#p > 0 and table.concat(p, " or ") or "(none)")
    end, kind = "info" }
  end
  rows[#rows + 1] = { header = "Drafts", label = function() return "Drafts" end }
  rows[#rows + 1] = { label = function()
    local p = {}
    for i = 1, 5 do local k = parseKeys(opt("b_pick" .. i))[1]; if k then p[#p + 1] = i .. " = " .. ForgePad.label(k) end end
    return (#p > 0 and table.concat(p, ", ") or "(none)") .. ((pickHold and (" while holding " .. ForgePad.label(pickHold))) or "")
  end, kind = "info" }
  rows[#rows + 1] = { label = function() return "Change the buttons: Mod settings > Gamepad (type the key names, 'forgepad keys' lists them)" end, kind = "action", chev = true,
    enter = function() ForgeMenu.goto_("ms:forgepad") end }
  return rows
end, { group = "Screen", info = "Controller buttons for the menu and draft picks" }) end)
