-- Title: A page in the Forge menu
-- Level: intermediate
-- What it does: adds a "Greeter" page to the Forge menu (Insert) with a switch and a number, and a "greet" console command that uses them.
-- Uses: forge.settings.declare, forge.settings.get, forge.settings.nudge, forge.command, forge.log, ForgeMenu.page, ForgeMenu.flash
local MOD = "greeter"
local S = forge.settings

S.declare(MOD, {
  loud  = { type = "bool", default = false, label = "Shout" },
  times = { type = "int", default = 1, min = 1, max = 5, label = "Repeat", desc = "how many log lines" },
}, { label = "Greeter" })

forge.command("greet", function()
  local text = S.get(MOD, "loud") and "HELLO!" or "hello"
  for _ = 1, S.get(MOD, "times") do forge.log(text) end
  if ForgeMenu then ForgeMenu.flash(text) end
end)

-- forgemenu.lua may load after this file (files load in name order): queue the page and it is added when the menu exists
local function onForgeMenu(fn)
  if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end
end

onForgeMenu(function()
  ForgeMenu.page("Greeter", function()
    return {
      { label = function() return "Shout: " .. (S.get(MOD, "loud") and "on" or "off") end,
        enter = function() S.nudge(MOD, "loud", 1) end,
        hint = function() return "Enter toggles" end },
      { label = function() return "Repeat: " .. S.get(MOD, "times") end,
        left = function() S.nudge(MOD, "times", -1) end,
        right = function() S.nudge(MOD, "times", 1) end },
      { label = function() return "Say it now" end,
        enter = function() ForgeMenu.flash(S.get(MOD, "loud") and "HELLO!" or "hello") end },
    }
  end)
end)
