-- luasim test helpers: counters, assertions and a one-line summary. Output and exit code follow the other Lua tests of the project:
--   FAIL <name>: <detail>   per failure, then  "<label>: N passed, M failed"  and a non-zero exit when something failed.
-- Everything is captured at load time (before Sim.install removes io/os.exit for the mods).
local print_, write_, exit_, tostring_ = print, io.write, os.exit, tostring
local T = {}
T.__index = T

function T.new(label)
  return setmetatable({ label = label or "luasim", passed = 0, failed = 0, fails = {}, infos = {}, quietPass = true }, T)
end
function T:out(s) if not T.silent then write_(s, "\n") end end
function T:info(s) self.infos[#self.infos + 1] = s; self:out("  info " .. s) end
function T:ok(name) self.passed = self.passed + 1 end
function T:fail(name, detail)
  self.failed = self.failed + 1
  self.fails[#self.fails + 1] = name
  self:out("  FAIL " .. name .. (detail ~= nil and (": " .. tostring_(detail)) or ""))
end
function T:check(name, cond, detail) if cond then self:ok(name) else self:fail(name, detail) end return cond and true or false end
local function show(v)
  if type(v) == "string" then return string.format("%q", v) end
  if type(v) == "table" and getmetatable(v) == nil then
    local p = {}
    for k, x in pairs(v) do p[#p + 1] = tostring_(k) .. "=" .. show(x); if #p >= 8 then p[#p + 1] = "..."; break end end
    return "{" .. table.concat(p, ", ") .. "}"
  end
  return tostring_(v)
end
T.show = show
function T:eq(name, got, want) return self:check(name, got == want, "got " .. show(got) .. ", expected " .. show(want)) end
function T:near(name, got, want, tol)
  tol = tol or 1e-6
  return self:check(name, type(got) == "number" and math.abs(got - want) <= tol, "got " .. show(got) .. ", expected " .. show(want) .. " (+/- " .. tol .. ")")
end
function T:truthy(name, v, detail) return self:check(name, v ~= nil and v ~= false, detail or ("got " .. show(v))) end
function T:falsy(name, v) return self:check(name, v == nil or v == false, "got " .. show(v)) end
function T:contains(name, text, sub) return self:check(name, type(text) == "string" and text:find(sub, 1, true) ~= nil, "'" .. tostring_(sub) .. "' not found in " .. show(text)) end
-- the sim recorded no mod error (optionally only for one mod); prints the first errors when it did
function T:noErrors(name, sim, mod)
  local e = sim:errors(mod)
  if #e == 0 then self:ok(name); return true end
  local p = {}
  for i = 1, math.min(3, #e) do p[#p + 1] = e[i].mod .. " (" .. e[i].what .. "): " .. e[i].msg end
  self:fail(name, #e .. " error(s): " .. table.concat(p, " | "))
  return false
end
-- the call raises an error whose text contains `sub`
function T:raises(name, fn, sub)
  local ok, err = pcall(fn)
  if ok then return self:fail(name, "no error was raised") end
  if sub and not tostring_(err):find(sub, 1, true) then return self:fail(name, "error was " .. show(tostring_(err)) .. ", expected it to contain " .. show(sub)) end
  self:ok(name); return true
end
function T:group(title) self:out("# " .. title) end
function T:summary()
  self:out(string.format("%s: %d passed, %d failed", self.label, self.passed, self.failed))
  return self.failed == 0
end
function T:finish() local ok = self:summary(); exit_(ok and 0 or 1) end
-- sub-reporter that shares counters (a section of one run)
function T:merge(o) self.passed = self.passed + o.passed; self.failed = self.failed + o.failed; for _, f in ipairs(o.fails) do self.fails[#self.fails + 1] = f end end

return T
