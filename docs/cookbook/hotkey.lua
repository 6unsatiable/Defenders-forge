-- Title: A hotkey the player can rebind
-- Level: intermediate
-- What it does: registers "Say hello" on the Key bindings page (default key F8). The action flashes a message; returning false would let the key through to the game. "keyinfo" prints the binding, its conflicts and every registered id.
-- Uses: forge.timer, forge.command, forge.log, ForgeKeys.register, ForgeKeys.get, ForgeKeys.matches, ForgeKeys.isBinding, ForgeKeys.ids, ForgeKeys.conflicts, ForgeKeys.capturing, ForgeKeys.set, ForgeKeys.reset
local ID = "hello_key"

-- forgekeys.lua may load after this file: register a moment later, when every mod exists
forge.timer(0.1, function()
  if not (ForgeKeys and ForgeKeys.register) then return end
  ForgeKeys.register(ID, {
    label = "Say hello", default = "F8", desc = "Flashes a greeting",
    action = function() return "hello from the hotkey" end,   -- text to flash; false = the key was not used
  })
end)

forge.command("keyinfo", function(args)
  if not ForgeKeys or not ForgeKeys.isBinding(ID) then forge.log("the hotkey is not registered (forgekeys.lua missing?)") return end
  if args == "bind" then ForgeKeys.set(ID, "F9") elseif args == "reset" then ForgeKeys.reset(ID) end
  local key = ForgeKeys.get(ID)
  forge.log("bound to " .. key .. ", F9 matches: " .. tostring(ForgeKeys.matches(ID, "F9")) .. ", capturing: " .. tostring(ForgeKeys.capturing()))
  for _, c in ipairs(ForgeKeys.conflicts(key, ID)) do forge.log("  conflict: " .. c) end
  forge.log("all bindings: " .. table.concat(ForgeKeys.ids(), ", "))
end)
