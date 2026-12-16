-- Title: Spawn a custom enemy
-- Level: advanced
-- What it does: "foe" lists the custom enemy and boss definitions, "foe brute 3" spawns three of them in front of your hero (host only), "foe reload" reads the definition files again. Definitions are data files in ForgeMods\bosses; see the custom enemies guide.
-- Uses: forge.command, forge.log, CustomEnemies.list, CustomEnemies.def, CustomEnemies.spawn, CustomEnemies.reload, CustomEnemies.baseClass, CustomEnemies.bosses, CustomEnemies.errors, CustomEnemies.onEvent, ForgeNet.hostOnly
forge.command("foe", function(args)
  if not CustomEnemies then forge.log("customenemies.lua is not installed") return end
  local name, count = (args or ""):match("^(%S*)%s*(%S*)")
  if name == "reload" then forge.log(CustomEnemies.reload() .. " definitions read") return end
  if name == "" then
    for _, def in ipairs(CustomEnemies.list()) do forge.log(string.format("%s (built on %s)", def.name or def.id, tostring(CustomEnemies.baseClass(def.id)))) end
    for file, why in pairs(CustomEnemies.errors()) do forge.log("file " .. file .. " not usable: " .. why) end
    return
  end
  if ForgeNet and not ForgeNet.hostOnly("foe") then return end
  if not CustomEnemies.def(name) then forge.log("no custom enemy called " .. name) return end
  local made, why = CustomEnemies.spawn(name, tonumber(count) or 1)   -- how many were made, or 0 and the reason
  forge.log(made > 0 and (made .. " spawned, live bosses: " .. #CustomEnemies.bosses()) or ("nothing spawned: " .. tostring(why)))
end)

forge.timer(0.2, function()   -- customenemies.lua may load after this file
  if CustomEnemies then CustomEnemies.onEvent(function(event, record) forge.log("custom enemy event: " .. tostring(event)) end) end
end)
