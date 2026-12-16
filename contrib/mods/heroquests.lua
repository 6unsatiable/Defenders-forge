-- Hero quests: a short chain of four quests for every hero class (kills, waves, bosses, defenses, wins), each paying perk points and the last one a title. Console: quest | quest list | quest chain <class> | quest class <name|auto> | quest reset <class> confirm
-- Needs: forgeprogress (run events), forgenet (local hero), optional perks (points), achievements (title), forgemenu (page)
-- The hero class of the player (HeroClassDisplayName of the local hero) picks the chain; an unknown class gets the Wanderer chain, and 'quest class' can pick one by hand. Progress is kept per class
-- between games. It only reads what happens and pays rewards (nothing to restore); counted in single player and on the host only (checked in the game). Status: tested in the game (docs/feature-matrix.md).
-- (the class name is read from the hero object, which the game-less test world only imitates).
local S = forge.settings
local MOD = "heroquests"
S.declare(MOD, {
  { key = "enabled", type = "bool", default = true, label = "Hero quests on", desc = "Off: nothing is counted and nothing is paid (progress is kept)", group = "General" },
  { key = "points", type = "int", default = 1, min = 0, max = 5, step = 1, label = "Reward scale (perk points)", desc = "Step 1 pays this, step 2 twice this, and so on; the last step pays 2 more", group = "Rewards" },
  { key = "title", type = "bool", default = true, label = "Last quest pays a title", desc = "Needs the achievements mod", group = "Rewards" },
  { key = "target_scale", type = "number", default = 1.0, min = 0.5, max = 3, step = 0.25, label = "Quest size x", desc = "Scales kill, build and wave targets (new targets apply from the next step)", group = "Quests" },
  { key = "allow_skip", type = "bool", default = false, label = "Allow 'quest skip'", desc = "Debug: moves to the next step with no reward", group = "Quests" },
  { key = "flash", type = "bool", default = true, label = "Show messages", desc = "A message when a quest is done or a new one starts", group = "General" },
  { key = "hud", type = "bool", default = true, label = "Quest line on screen", desc = "One line with the current quest and its progress", group = "HUD" },
  { key = "hud_x", type = "int", default = 20, min = 0, max = 1100, step = 10, label = "Quest line: across", desc = "Distance from the left edge", group = "HUD" },
  { key = "hud_y", type = "int", default = 545, min = 0, max = 740, step = 10, label = "Quest line: down", desc = "Distance from the top edge", group = "HUD" },
  { key = "hud_scale", type = "number", default = 0.9, min = 0.5, max = 2, step = 0.1, label = "Quest line: size", desc = "Text size", group = "HUD" },
}, { label = "Hero quests" })
local function opt(k) return S.get(MOD, k) end
local floor = math.floor
local function try(f, d) local ok, v = pcall(f); if ok and v ~= nil then return v end return d end
local function say(t) forge.log("QUEST: " .. t); if opt("flash") and ForgeMenu and ForgeMenu.flash then ForgeMenu.flash(t) end end

HeroQuests = HeroQuests or {}

-- ------------------------------------------------------------------ the chains (invented sagas; kinds: kills waves flawless boss builds win rare)
local CHAINS = {
  squire     = { saga = "The Shieldwall Oath", title = "Oathkeeper", steps = { { "waves", 5, "Hold the Line" }, { "kills", 120, "Break the Vanguard" }, { "flawless", 6, "Unbroken" }, { "win", 1, "Swear the Oath" } } },
  apprentice = { saga = "The Ember Thesis", title = "Thesis Burner", steps = { { "kills", 150, "First Experiments" }, { "builds", 15, "Applied Wards" }, { "boss", 2, "Field Study" }, { "win", 2, "Defend the Thesis" } } },
  huntress   = { saga = "The Long Hunt", title = "Longbow Legend", steps = { { "kills", 200, "Mark the Quarry" }, { "boss", 1, "The Big Game" }, { "flawless", 5, "Silent Steps" }, { "rare", 3, "Trophy Wall" } } },
  monk       = { saga = "The Quiet Mile", title = "Mile Walker", steps = { { "waves", 8, "Breathe and Hold" }, { "flawless", 4, "Still Water" }, { "kills", 100, "Open Palm" }, { "win", 2, "The Last Step" } } },
  initiate   = { saga = "The Vigil Rites", title = "Vigil Bearer", steps = { { "builds", 10, "Lay the Wards" }, { "waves", 6, "Keep the Vigil" }, { "boss", 1, "Break the Siege" }, { "win", 1, "Dawn Comes" } } },
  adept      = { saga = "The Shadow Ledger", title = "Ledger Shade", steps = { { "kills", 130, "Quiet Debts" }, { "flawless", 5, "No Witnesses" }, { "rare", 2, "Pay in Kind" }, { "boss", 2, "Collect the Big One" } } },
  summoner   = { saga = "The Many Hands", title = "Hand of Many", steps = { { "kills", 180, "Call the Pack" }, { "builds", 12, "Anchor the Circle" }, { "waves", 7, "Never Alone" }, { "win", 2, "The Crowd Roars" } } },
  ["series ev"] = { saga = "The Calibration Run", title = "Fully Calibrated", steps = { { "builds", 20, "Deploy Units" }, { "kills", 160, "Live Fire Test" }, { "flawless", 6, "Zero Faults" }, { "win", 1, "Pass Inspection" } } },
  lavamancer = { saga = "The Slow Flow", title = "Flowmaster", steps = { { "kills", 140, "First Eruption" }, { "waves", 6, "Keep It Hot" }, { "boss", 2, "Melt the Giant" }, { "win", 1, "Cool Down" } } },
  ranger     = { saga = "The Pathfinder's Map", title = "Pathfinder", steps = { { "waves", 5, "Walk the Route" }, { "kills", 170, "Clear the Trail" }, { "rare", 3, "Gather the Finds" }, { "win", 1, "Chart the End" } } },
  countess   = { saga = "The Crimson Court", title = "Court Favourite", steps = { { "kills", 110, "Receive the Guests" }, { "flawless", 4, "Poise" }, { "boss", 1, "An Uninvited Titan" }, { "win", 2, "Close the Ball" } } },
  guardian   = { saga = "The Bulwark Vow", title = "Bulwark", steps = { { "waves", 6, "Stand Watch" }, { "kills", 140, "Shield the Gate" }, { "boss", 1, "Hold Against the Giant" }, { "win", 1, "The Vow Kept" } } },
  barbarian  = { saga = "The Red Road", title = "Road Breaker", steps = { { "kills", 160, "First Blood" }, { "flawless", 4, "Unbowed" }, { "boss", 2, "Fell the Giants" }, { "win", 1, "Rule the Field" } } },
  wanderer   = { saga = "The Open Road", title = "Road Warden", steps = { { "kills", 100, "First Miles" }, { "waves", 5, "Make Camp" }, { "boss", 1, "A Toll to Pay" }, { "win", 1, "Journey's End" } } },
}
local ORDER = { "squire", "apprentice", "huntress", "monk", "initiate", "adept", "summoner", "series ev", "lavamancer", "ranger", "countess", "guardian", "barbarian", "wanderer" }
HeroQuests.chains = CHAINS
HeroQuests.order = ORDER
local TEXT = { kills = "Defeat %d enemies", waves = "Clear %d waves in one run", flawless = "Clear %d waves in one run without a hero death", boss = "Kill %d boss(es)", builds = "Build %d defenses", win = "Win %d level(s)", rare = "See %d rare or better drops" }
local RUNSCOPED = { waves = true, flawless = true }

-- the target of a step, scaled (waves and flawless scale too, but never below 1; win stays as it is)
local function targetOf(step)
  local n = step[2]
  if step[1] == "win" then return n end
  return math.max(1, floor(n * opt("target_scale") + 0.5))
end
function HeroQuests.target(key, i) local c = CHAINS[key]; return c and c.steps[i] and targetOf(c.steps[i]) or nil end
function HeroQuests.text(key, i) local c = CHAINS[key]; local st = c and c.steps[i]; if not st then return "" end return string.format(TEXT[st[1]], targetOf(st)) end
local function rewardOf(key, i) local c = CHAINS[key]; local n = i * opt("points"); if i == #c.steps then n = n + 2 * (opt("points") > 0 and 1 or 0) end return n end
HeroQuests.reward = rewardOf

-- ------------------------------------------------------------------ state (stored from a timer: see MODDING.md "store")
local state = forge.recall("state", nil) or {}
state.chains = type(state.chains) == "table" and state.chains or {}
state.override = type(state.override) == "string" and state.override or nil
local dirty = false
local function touch() dirty = true end
forge.every(1, function() if dirty then dirty = false; forge.store("state", state) end end)
local function chainState(key) local s = state.chains[key]; if not s then s = { step = 1, prog = 0, done = false }; state.chains[key] = s end return s end
function HeroQuests.state() return state end
function HeroQuests.progress(key) return chainState(key) end

-- ------------------------------------------------------------------ which hero
local clsCache, clsT
local function keyOf(name)
  name = tostring(name or ""):lower():gsub("^%s+", ""):gsub("%s+$", "")
  if CHAINS[name] then return name end
  for _, k in ipairs(ORDER) do if k ~= "wanderer" and name:find(k, 1, true) then return k end end
  return "wanderer"
end
function HeroQuests.keyOf(name) return keyOf(name) end
local function detect()
  local pc = ForgeNet and ForgeNet.localPC and ForgeNet.localPC()
  local hero = pc and try(function() return pc:get("myHero") end)
  local name = hero and try(function() return hero:get("HeroClassDisplayName") end, "")
  return keyOf(name)
end
function HeroQuests.current()
  if state.override and CHAINS[state.override] then return state.override end
  if not clsCache or not clsT or forge.time() - clsT > 15 then clsCache = detect(); clsT = forge.time() end
  return clsCache
end
local function forgetClass() clsCache, clsT = nil, nil end

-- ------------------------------------------------------------------ progress
local run = { flawless = 0, clean = true }
local function resetRun() run = { flawless = 0, clean = true }; forgetClass() end
local function complete(key)
  local c, s = CHAINS[key], chainState(key)
  local i = s.step
  local pts = rewardOf(key, i)
  local parts = {}
  if pts > 0 and Perks and Perks.award then
    if pcall(Perks.award, pts, "a hero quest", true) then parts[#parts + 1] = "+" .. pts .. " perk points" end
  end
  local last = i == #c.steps
  if last then
    s.done = true
    if opt("title") and Ach and Ach.grantTitle then
      local ok, got = pcall(Ach.grantTitle, c.title, c.saga)
      if ok and got then parts[#parts + 1] = "title " .. c.title end
    end
  else s.step = i + 1; s.prog = 0 end
  touch()
  say(string.format("%s: \"%s\" done%s%s", c.saga, c.steps[i][3], #parts > 0 and (" (" .. table.concat(parts, ", ") .. ")") or "", last and " - the saga is complete" or ("; next: " .. c.steps[i + 1][3] .. " - " .. HeroQuests.text(key, i + 1))))
end
local function advance(kind, value)
  if not opt("enabled") then return end
  local key = HeroQuests.current()
  local c, s = CHAINS[key], chainState(key)
  if s.done then return end
  local st = c.steps[s.step]
  if not st or st[1] ~= kind then return end
  if RUNSCOPED[kind] then s.prog = math.max(s.prog, value)     -- (no early return: a smaller quest size set in between completes the step)
  else s.prog = s.prog + value end
  touch()
  if s.prog >= targetOf(st) then complete(key) end
end
HeroQuests.advance = advance
local function onProgress(ev, fn) if Progress then Progress.on(ev, fn, MOD) else ProgressLater = ProgressLater or {}; table.insert(ProgressLater, { ev, fn, MOD }) end end
onProgress("level", resetRun)
onProgress("runstart", resetRun)
onProgress("kill", function(r, boss) advance("kills", 1); if boss then advance("boss", 1) end end)
onProgress("tower", function() advance("builds", 1) end)
onProgress("death", function() run.clean = false; run.flawless = 0 end)
onProgress("wave", function(r)
  if not opt("enabled") then return end
  advance("waves", r.waves or 0)
  if run.clean then run.flawless = run.flawless + 1; advance("flawless", run.flawless) end
end)
onProgress("victory", function() advance("win", 1) end)
onProgress("drop", function(r, tier) if Progress and Progress.tierIndex and Progress.tierIndex(tier) >= 4 then advance("rare", 1) end end)

-- ------------------------------------------------------------------ console and menu
local function describe(key)
  local c, s = CHAINS[key], chainState(key)
  forge.log(string.format("%s (%s)%s", c.saga, key, s.done and "  COMPLETE" or ""))
  for i, st in ipairs(c.steps) do
    local mark = (s.done or i < s.step) and "[done]" or (i == s.step and string.format("[%d/%d]", s.prog, targetOf(st)) or "[ ]")
    forge.log(string.format("  %d. %s %s: %s  (reward %d pts%s)", i, mark, st[3], HeroQuests.text(key, i), rewardOf(key, i), i == #c.steps and ", title " .. c.title or ""))
  end
end
local resetAt, resetKey = 0, nil
forge.command("quest", function(args)
  local a, rest = tostring(args or ""):match("^%s*(%S*)%s*(.-)%s*$"); a = a:lower()
  if a == "" or a == "status" then
    local key = HeroQuests.current()
    local c, s = CHAINS[key], chainState(key)
    if s.done then forge.log(string.format("quest: %s is complete (%s). 'quest chain <class>' shows another saga", c.saga, key))
    else forge.log(string.format("quest [%s]: %s - %s: %d/%d", key, c.saga, c.steps[s.step][3], s.prog, targetOf(c.steps[s.step]))); forge.log("  " .. HeroQuests.text(key, s.step)) end
  elseif a == "list" then
    for _, k in ipairs(ORDER) do local s = chainState(k); forge.log(string.format("  %-12s %-24s step %d/%d%s", k, CHAINS[k].saga, s.done and #CHAINS[k].steps or s.step, #CHAINS[k].steps, s.done and " done" or "")) end
  elseif a == "chain" then describe(rest ~= "" and keyOf(rest) or HeroQuests.current())
  elseif a == "class" then
    if rest == "" or rest:lower() == "auto" then state.override = nil; forgetClass(); touch(); forge.log("quest: the hero class is read from your hero (current: " .. HeroQuests.current() .. ")")
    else state.override = keyOf(rest); touch(); forge.log("quest: using the " .. state.override .. " saga") end
  elseif a == "skip" then
    if not opt("allow_skip") then return forge.log("quest skip is switched off (setting 'Allow quest skip')") end
    local key = HeroQuests.current(); local s = chainState(key)
    if s.done then return forge.log("quest: the saga is complete") end
    if s.step >= #CHAINS[key].steps then s.done = true else s.step = s.step + 1 end
    s.prog = 0; touch(); forge.log("quest: skipped")
  elseif a == "reset" then
    local key = keyOf(rest:gsub(" confirm$", ""))
    if rest:find("confirm$") and resetKey == key and forge.time() - resetAt < 30 then state.chains[key] = nil; touch(); forge.log("quest: " .. key .. " saga restarted")
    else resetKey, resetAt = key, forge.time(); forge.log("quest reset " .. key .. " restarts that saga: type 'quest reset " .. key .. " confirm' within 30 seconds") end
  else forge.log("usage: quest [status|list|chain [class]|class <name|auto>|reset <class> confirm|skip]") end
end)

local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end
onForgeMenu(function()
  local st = { view = nil }
  ForgeMenu.page("Hero quests", function()
    local key = st.view or HeroQuests.current()
    local c, s = CHAINS[key], chainState(key)
    local rows = {
      { label = function() return "Hero quests: " .. (opt("enabled") and "ON" or "off") end, enter = function() S.set(MOD, "enabled", not opt("enabled")) end },
      { label = function() return "Saga: " .. CHAINS[st.view or HeroQuests.current()].saga end,
        left = function() local k = st.view or HeroQuests.current(); for i, x in ipairs(ORDER) do if x == k then st.view = ORDER[(i - 2) % #ORDER + 1]; break end end end,
        right = function() local k = st.view or HeroQuests.current(); for i, x in ipairs(ORDER) do if x == k then st.view = ORDER[i % #ORDER + 1]; break end end end,
        hint = function() return "Left and right look at another hero's saga; yours is " .. HeroQuests.current() end },
    }
    for i, step in ipairs(c.steps) do
      rows[#rows + 1] = { label = function()
          local ss = chainState(key)
          local mark = (ss.done or i < ss.step) and "done" or (i == ss.step and string.format("%d/%d", ss.prog, targetOf(step)) or "locked")
          return step[3] .. ": " .. mark
        end, hint = function() return HeroQuests.text(key, i) .. " - reward " .. rewardOf(key, i) .. " points" end }
    end
    return rows
  end, { group = "Gameplay", info = "A short saga for every hero class" })
end)

-- ------------------------------------------------------------------ the quest line
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  if not (opt("enabled") and opt("hud")) then return end
  if ForgeMenu and ForgeMenu.isOpen and ForgeMenu.isOpen() then return end
  local key = HeroQuests.current()
  local s = chainState(key)
  if s.done then return end
  local c = CHAINS[key]; local st = c.steps[s.step]
  local cv = call:get("Canvas"); if not cv then return end
  local base = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1
  local sc = base * opt("hud_scale")
  forge.call(cv, "SetDrawColor", 235, 225, 170, 255)
  forge.call(cv, "SetPos", opt("hud_x") * base, opt("hud_y") * base)     -- (position does not move when the text size changes)
  forge.call(cv, "DrawTextShadowed", string.format("Quest: %s  %d/%d", st[3], s.prog, targetOf(st)), false, sc, sc, false, false, WHITE, -1, -1, -1, -1)
end)
