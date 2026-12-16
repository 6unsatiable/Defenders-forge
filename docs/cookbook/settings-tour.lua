-- Title: Read and change any mod's settings
-- Level: advanced
-- What it does: "opts [mod]" lists every declared setting with its value, "optset <mod> <key> <value>" changes one (a wrong value is refused with the reason), "optnudge <mod> <key> <+|->" steps it and "optreset <mod> <key>" restores the default.
-- Uses: forge.settings.declared, forge.settings.definition, forge.settings.format, forge.settings.set, forge.settings.nudge, forge.settings.reset, forge.settings.get, forge.command
local S = forge.settings
S.declare("settingstour", {   -- something to look at
  enabled = { type = "bool", default = true, label = "Enabled" },
  speed   = { type = "number", default = 1, min = 0.5, max = 3, step = 0.25, label = "Speed" },
  mode    = { type = "choice", default = "a", options = { "a", "b", "c" }, label = "Mode" },
}, { label = "Settings tour" })

forge.command("opts", function(args)
  local only = (args or ""):match("%S+")
  for _, entry in ipairs(S.declared()) do
    if not only or entry.mod == only then
      for _, def in ipairs(entry.settings) do
        forge.log(string.format("%s.%s = %s (%s, default %s)", entry.mod, def.key, S.format(def, def.value), def.type, S.format(def)))
      end
    end
  end
end)

local function parse(args)
  local mod, key, value = (args or ""):match("^(%S+)%s+(%S+)%s*(.*)$")
  if not (mod and key) then forge.log("use: <mod> <key> [value]") return end
  if not S.definition(mod, key) then forge.log(mod .. "." .. key .. " is not a declared setting") return end
  return mod, key, value
end

forge.command("optset", function(args)
  local mod, key, value = parse(args)
  if not mod then return end
  local ok, result = pcall(S.set, mod, key, tonumber(value) or value)   -- an unfitting value raises an error
  forge.log(ok and (mod .. "." .. key .. " is now " .. tostring(result)) or ("refused: " .. tostring(result)))
end)

forge.command("optnudge", function(args)
  local mod, key, dir = parse(args)
  if not mod then return end
  forge.log(mod .. "." .. key .. " is now " .. tostring(S.nudge(mod, key, dir == "-" and -1 or 1)))
end)

forge.command("optreset", function(args)
  local mod, key = parse(args)
  if not mod then return end
  forge.log(mod .. "." .. key .. " is back to " .. tostring(S.reset(mod, key)) .. ", now reads " .. tostring(S.get(mod, key)))
end)
