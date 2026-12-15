-- Title: Spawn enemies in front of you
-- Level: advanced
-- What it does: "spawn Ogre 3" spawns three ogres in front of your hero (Orc Goblin Kobold Ogre DarkElf DarkElfMage Skeleton Wyvern).
-- Uses: forge.command, forge.all, forge.find, forge.call (Spawn), obj:get
forge.command("spawn", function(args)
  local name, count = (args or ""):match("(%S+)%s*(%S*)")
  name = name or "Orc"
  count = math.max(1, math.min(tonumber(count) or 1, 10))
  local pc = forge.all("DunDefPlayerController")[1]
  local pawn = pc and pc:get("Pawn")
  local arch = forge.find("DunDefArchetypes.Enemy" .. name)
  if not pawn or not arch then forge.log("spawn: no such enemy or no hero in a level: " .. name) return end
  local loc, rot = pawn:get("Location"), pawn:get("Rotation")
  local a = rot.yaw * math.pi / 32768
  for i = 1, count do
    local at = { x = loc.x + math.cos(a) * (300 + i * 80), y = loc.y + math.sin(a) * (300 + i * 80), z = loc.z + 60 }
    forge.call(pawn, "Spawn", arch:get("Class"), nil, nil, at, { pitch = 0, yaw = rot.yaw + 32768, roll = 0 }, arch, true)
  end
  forge.log("spawned " .. count .. " x " .. name)
end)
