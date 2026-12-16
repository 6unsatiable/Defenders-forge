-- Title: Watch settings change
-- Level: intermediate
-- What it does: logs every setting that changes (through the menu, the tool or another mod) and counts the changes in its own setting. Handlers are the way to react to a change without polling.
-- Uses: forge.settings.declare, forge.settings.onchange, forge.settings.get, forge.settings.set, forge.command, forge.log
forge.settings.declare("settingswatch", {
  changes = { type = "int", default = 0, min = 0, max = 1000000, label = "Changes seen" },
}, { label = "Settings watch" })

forge.settings.onchange("*", function(key, new, old, mod)   -- "*" = every mod; a mod name watches one mod
  if mod == "settingswatch" then return end   -- do not react to our own counter
  forge.log(string.format("setting %s.%s: %s -> %s", mod, key, tostring(old), tostring(new)))
  forge.settings.set("settingswatch", "changes", forge.settings.get("settingswatch", "changes") + 1)
end)

forge.command("watchcount", function() forge.log("settings changed " .. forge.settings.get("settingswatch", "changes") .. " times") end)
