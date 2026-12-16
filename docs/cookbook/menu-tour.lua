-- Title: Menu page with a group, a theme colour and a jump
-- Level: advanced
-- What it does: adds a "Tour" page to the Forge menu (group "Tools" on the More page) with rows that flash a message, open another page, show the current theme and open or close the menu. The page is queued when forgemenu.lua loads later than this file.
-- Uses: forge.command, forge.log, ForgeMenu.page, ForgeMenu.flash, ForgeMenu.isOpen, ForgeMenu.theme, ForgeMenu.themeByName, ForgeMenu.setOpen, ForgeMenu.goto_, ForgeMenu.state
local function onForgeMenu(fn)   -- files load in name order: queue the call when the menu does not exist yet
  if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end
end

local clicks = 0
onForgeMenu(function()
  ForgeMenu.page("Tour", function()
    return {
      { label = function() return "Clicked " .. clicks .. " times" end,   -- label must be a function: it is called every time the row is drawn
        enter = function() clicks = clicks + 1; ForgeMenu.flash("clicked " .. clicks) end,
        hint = function() return "Enter counts, Left resets" end,
        left = function() clicks = 0 end },
      { label = function() return "Open the main page" end, enter = function() ForgeMenu.goto_("main") end },
      { label = function() return "Menu open: " .. tostring(ForgeMenu.isOpen()) end, enter = function() ForgeMenu.setOpen(false) end },
    }
  end, { group = "Tools", info = "A tour of the menu functions" })
end)

forge.command("tour", function()
  if not ForgeMenu then forge.log("forgemenu.lua is not installed") return end
  local theme = ForgeMenu.theme()                  -- colours of the theme in use
  local ocean = ForgeMenu.themeByName("ocean")     -- or a named one; nil for an unknown name
  forge.log("theme colours: " .. tostring(theme ~= nil) .. ", ocean: " .. tostring(ocean ~= nil))
  ForgeMenu.setOpen(true)
  ForgeMenu.goto_("main")
  local st = ForgeMenu.state()
  forge.log("menu open " .. tostring(st.open) .. " on page " .. tostring(st.page))
end)
