-- luasim suite B: behaviour tests of the most important mods, in the fake game. One file per mod in specs/.
--   lua run.lua behaviour <list file> [--only godmode,chaos] [--label NAME]
-- A spec is `return function(c) ... end` with  c.t (assertions: eq, near, truthy, contains, noErrors...), c.boot(mode[, opts]) -> a loaded Sim
-- (every mod of the list, a fresh level) and c.mods (the list).  Specs must not depend on each other.
local Sim = require("sim")
local T = require("t")
local loadfile_ = loadfile

local SPECS = { "godmode", "chaos", "forgemult", "bossevents", "runmods", "waves", "damagemeter", "loot", "perks", "forgejoin" }

local function execute(a)
  local listFile, label, only = a[1], "behaviour", nil
  local extra, builtin = {}, true
  local i = 2
  while a[i] do
    if a[i] == "--only" then only = {}; for n in a[i + 1]:gmatch("[^,]+") do only[n] = true end; i = i + 2
    elseif a[i] == "--label" then label = a[i + 1]; i = i + 2
    elseif a[i] == "--spec" then extra[#extra + 1] = a[i + 1]; i = i + 2
    elseif a[i] == "--no-builtin" then builtin = false; i = i + 1
    else error("behaviour: unknown option " .. tostring(a[i])) end
  end
  local mods = a.mods or Sim.listMods(listFile)
  local t = T.new("luasim behaviour [" .. label .. "]")
  local have = {}
  for _, m in ipairs(mods) do have[m.name] = true end
  local c = { t = t, mods = mods, Sim = Sim }
  function c.boot(mode, opts)
    if Sim.active then Sim.active:close() end
    local s = Sim.new{ mode = mode or "host", mods = mods, seed = (opts and opts.seed) or 3, data = opts and opts.data, off = opts and opts.off }
    s:load()
    for _, info in ipairs(s.loadInfo) do if info.state == "failed" then t:fail("boot: " .. info.name .. " failed to load", info.error) end end
    if not (opts and opts.keepLevel) then s.w:newLevel() end
    return s
  end
  local list = {}
  if builtin then for _, name in ipairs(SPECS) do list[#list + 1] = { name = name, path = Sim.HERE .. "specs/" .. name .. ".lua", mod = name } end end
  for _, p in ipairs(extra) do local n = p:match("([^/\\]+)%.lua$") or p; list[#list + 1] = { name = n, path = p, mod = n:gsub("%.spec$", "") } end
  for _, sp in ipairs(list) do
    local name = sp.name
    if (not only or only[name]) then
      if not have[sp.mod] then t:out("  skip " .. name .. " (mod file not in this list)")
      else
        t:group("spec " .. name)
        local chunk, err = loadfile_(sp.path)
        if not chunk then t:fail("spec " .. name .. " loads", err)
        else
          local fn = chunk()
          local ok2, err2 = pcall(fn, c)
          if not ok2 then t:fail("spec " .. name .. " ran to the end", err2) end
        end
        if Sim.active then Sim.active:close() end
      end
    end
  end
  return t
end

return { run = execute, main = function(...) execute({ ... }):finish() end }
