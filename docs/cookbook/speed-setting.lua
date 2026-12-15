-- Title: Run speed that is remembered
-- Level: intermediate
-- What it does: "speed 700" sets your run speed now and every 2 seconds (the game resets it), and remembers it between games.
-- Uses: forge.command, forge.every, forge.store, forge.recall, forge.all, obj:set
local cfg = forge.recall("speed", { value = 0 })

local function apply()
  if cfg.value <= 0 then return end
  for _, pc in ipairs(forge.all("DunDefPlayerController")) do
    local pawn = pc:get("Pawn")
    if pawn then pawn:set("GroundSpeed", cfg.value) end
  end
end

forge.every(2, apply)

forge.command("speed", function(args)
  local n = tonumber((args or ""):match("%S+"))
  if not n then forge.log("speed is " .. cfg.value .. " (0 = game default). Use: speed 700") return end
  cfg.value = math.max(0, math.min(n, 3000))
  forge.store("speed", cfg)
  apply()
  forge.log("speed set to " .. cfg.value)
end)
