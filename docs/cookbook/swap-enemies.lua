-- Title: Replace one enemy type with another
-- Level: advanced
-- What it does: while "swap" is on, every Goblin that would spawn becomes an Ogre. Edit `replace` for other pairs.
-- Uses: forge.hook, call:get, call:set, obj:name, forge.find, forge.command
local on = false
local replace = { Goblin = "Ogre" }

forge.hook("Main.WaveSpawnerCreateEnemy", function(call)
  if not on then return end
  local template = call:get("EnemyTemplate")
  if not template then return end
  local to = replace[(tostring(template:name()):gsub("^Enemy", ""))]
  local arch = to and forge.find("DunDefArchetypes.Enemy" .. to)
  if arch then call:set("EnemyTemplate", arch) end
end)

forge.command("swap", function()
  on = not on
  forge.log("enemy swap " .. (on and "ON" or "off"))
end)
