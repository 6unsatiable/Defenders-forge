-- luasim entry point:  lua run.lua <suite> [args...]     suites: modcheck, behaviour, selftest
-- (tests/luasim-tests.js starts it with the right arguments; see docs/testing-mods.md)
local dir = (arg[0]:match("^(.*)[/\\]") or ".")
package.path = dir .. "/?.lua;" .. package.path
local suite = arg[1] or error("usage: lua run.lua <modcheck|behaviour|selftest> [args]")
local mod = dofile(dir .. "/" .. suite .. ".lua")
if type(mod) == "table" and mod.main then mod.main(table.unpack(arg, 2)) end
