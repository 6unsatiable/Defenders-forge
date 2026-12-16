-- VENDORED COPY of SettingsPrelude from loader/proxy.cpp (the Lua part of forge.settings). sim.lua prefers the live text from proxy.cpp
-- when it can find it; this copy is the fallback. Refresh with: node tests/luasim-tests.js --update-prelude
local forge = forge
local S = forge.settings
local rawget_, rawset_, rawkeys = S._get, S._set, S._keys
S._get, S._set, S._keys = nil, nil, nil
local schema = {}     -- mod -> { label, list = {def...}, by = {key -> def} }
local handlers = {}   -- mod ("*" = every mod) -> { fn... }
local TYPES = { bool = "bool", boolean = "bool", int = "int", integer = "int", number = "number", float = "number",
                string = "string", text = "string", choice = "choice", enum = "choice" }
local function isnum(v) return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge end
local function norm(def, v)   -- the value as the setting's type allows it, or nil and why not
  local t = def.type
  if t == "bool" then
    if type(v) == "boolean" then return v end
    if v == 1 or v == "true" then return true end
    if v == 0 or v == "false" then return false end
    return nil, "needs true or false"
  elseif t == "int" or t == "number" then
    if type(v) == "string" then v = tonumber(v) end
    if not isnum(v) then return nil, "needs a number" end
    if def.min and v < def.min then v = def.min end
    if def.max and v > def.max then v = def.max end
    if t == "int" then return math.floor(v + 0.5) end
    return v + 0.0
  elseif t == "string" then
    if type(v) == "number" or type(v) == "boolean" then v = tostring(v) end
    if type(v) ~= "string" then return nil, "needs text" end
    if #v > 200 then v = v:sub(1, 200) end
    return v
  elseif t == "choice" then
    v = tostring(v)
    for _, o in ipairs(def.options) do if o == v then return v end end
    return nil, "is not one of the options"
  end
  return nil, "unknown type"
end
local function niceStep(lo, hi)
  local raw = (hi - lo) / 20
  if raw <= 0 then return 1 end
  local p = 10 ^ math.floor(math.log(raw, 10))
  local m = raw / p
  return p * (m >= 5 and 5 or m >= 2 and 2 or 1)
end

-- forge.settings.declare("mymod", { key = { type="bool|int|number|string|choice", default=, min=, max=, step=, label=, options={...}, desc= } })
-- A setting can also be given as just its default value (the type follows), or the table can be a list of { key="x", ... }.
function S.declare(mod, defs, opts)
  if type(mod) ~= "string" or not mod:match("^[%w_%-]+$") or #mod > 60 then error("forge.settings.declare: the mod name may use letters, digits, - and _", 2) end
  if type(defs) ~= "table" then error("forge.settings.declare: the second argument is a table of settings", 2) end
  local list, by = {}, {}
  local function add(key, d, seq)
    if type(key) ~= "string" or not key:match("^[%w_%.%-]+$") or #key > 60 then error("forge.settings.declare: bad setting name '" .. tostring(key) .. "'", 3) end
    if type(d) ~= "table" then d = { default = d } end
    local def = { key = key, label = d.label ~= nil and tostring(d.label) or key, desc = d.desc ~= nil and tostring(d.desc) or nil, order = tonumber(d.order), seq = seq }
    local t = d.type ~= nil and TYPES[tostring(d.type):lower()]
    if d.type ~= nil and not t then error("forge.settings.declare: " .. key .. ": unknown type '" .. tostring(d.type) .. "' (use bool, int, number, string or choice)", 3) end
    if not t then
      local dv = d.default
      if type(dv) == "boolean" then t = "bool"
      elseif math.type(dv) == "integer" then t = "int"
      elseif type(dv) == "number" then t = "number"
      elseif type(dv) == "string" then t = d.options and "choice" or "string"
      else error("forge.settings.declare: " .. key .. " needs a type or a default value", 3) end
    end
    def.type = t
    if t == "choice" then
      if type(d.options) ~= "table" or #d.options == 0 then error("forge.settings.declare: " .. key .. ": a choice needs a list of options", 3) end
      def.options = {}
      for i, o in ipairs(d.options) do def.options[i] = tostring(o) end
    end
    if t == "int" or t == "number" then
      def.min, def.max = tonumber(d.min), tonumber(d.max)
      def.step = tonumber(d.step)
      if not def.step or def.step <= 0 then def.step = t == "int" and 1 or (def.min and def.max and niceStep(def.min, def.max) or 0.1) end
    end
    local dv = d.default
    if dv == nil then dv = (t == "bool" and false) or (t == "string" and "") or (t == "choice" and def.options[1]) or (def.min or 0) end
    local nv, why = norm(def, dv)
    if nv == nil then error("forge.settings.declare: " .. key .. ": the default " .. why, 3) end
    def.default = nv
    list[#list + 1] = def; by[key] = def
  end
  for i, d in ipairs(defs) do
    if type(d) == "table" and type(d.key) == "string" then add(d.key, d, i) end
  end
  for k, d in pairs(defs) do if type(k) == "string" then add(k, d, nil) end end
  table.sort(list, function(a, b)
    local ao, bo = a.order or math.huge, b.order or math.huge
    if ao ~= bo then return ao < bo end
    local as, bs = a.seq or math.huge, b.seq or math.huge
    if as ~= bs then return as < bs end
    return a.key < b.key
  end)
  schema[mod] = { label = opts and opts.label and tostring(opts.label) or mod, list = list, by = by }
end

function S.get(mod, key, default)
  local v = rawget_(mod, key)
  local sc = schema[mod]
  local def = sc and sc.by[key]
  if def then
    if v ~= nil then local nv = norm(def, v); if nv ~= nil then return nv end end
    if default ~= nil then return default end
    return def.default
  end
  if v == nil then return default end
  return v
end

local function fire(mod, key, new, old)
  for _, who in ipairs({ mod, "*" }) do
    for _, fn in ipairs(handlers[who] or {}) do
      local ok, err = pcall(fn, key, new, old, mod)
      if not ok then forge.log("settings handler: " .. tostring(err)) end
    end
  end
end

-- forge.settings.set(mod, key, value) stores it (checked against the declaration if there is one) and returns what was stored.
-- set(mod, key, nil) removes the stored value (back to the default).
function S.set(mod, key, value)
  local def = schema[mod] and schema[mod].by[key]
  if value ~= nil then
    if def then
      local nv, why = norm(def, value)
      if nv == nil then error(("forge.settings.set(%s, %s): the value %s"):format(tostring(mod), tostring(key), why), 2) end
      value = nv
    elseif type(value) ~= "boolean" and type(value) ~= "number" and type(value) ~= "string" then
      error("forge.settings.set: a setting can hold a boolean, a number or text", 2)
    end
  end
  local old = S.get(mod, key)
  rawset_(mod, key, value)
  local new = S.get(mod, key)
  if new ~= old then fire(mod, key, new, old) end
  return new
end
function S.reset(mod, key) return S.set(mod, key, nil) end

-- forge.settings.onchange("mymod", function(key, new, old, mod) ... end)   ("*" = every mod). Runs when a setting changes through set / the menu.
function S.onchange(mod, fn)
  if type(fn) ~= "function" then error("forge.settings.onchange needs a function", 2) end
  handlers[mod] = handlers[mod] or {}
  table.insert(handlers[mod], fn)
end

-- the declared settings of every mod, with their current values: { { mod=, label=, settings = { { key, type, default, min, max, step, label, options, value } } } }
function S.declared()
  local out = {}
  for mod, sc in pairs(schema) do
    local entry = { mod = mod, label = sc.label, settings = {} }
    for i, def in ipairs(sc.list) do
      local c = {}
      for k, v in pairs(def) do c[k] = v end
      c.value = S.get(mod, def.key)
      entry.settings[i] = c
    end
    out[#out + 1] = entry
  end
  table.sort(out, function(a, b) return a.label:lower() < b.label:lower() end)
  return out
end
function S.definition(mod, key) local sc = schema[mod]; return sc and sc.by[key] end

-- one step up (dir = 1) or down (dir = -1): toggles a bool, cycles a choice, moves a number by its step and keeps it inside min/max
function S.nudge(mod, key, dir)
  local def = schema[mod] and schema[mod].by[key]
  if not def then error("forge.settings.nudge: " .. tostring(mod) .. "." .. tostring(key) .. " is not declared", 2) end
  local cur = S.get(mod, key)
  if def.type == "bool" then return S.set(mod, key, not cur) end
  if def.type == "choice" then
    local idx = 1
    for i, o in ipairs(def.options) do if o == cur then idx = i end end
    idx = ((idx - 1 + (dir < 0 and -1 or 1)) % #def.options) + 1
    return S.set(mod, key, def.options[idx])
  end
  if def.type == "int" or def.type == "number" then
    local v = cur + (dir < 0 and -1 or 1) * def.step
    if def.type == "number" then v = math.floor(v * 1e6 + 0.5) / 1e6 end
    return S.set(mod, key, v)
  end
  return cur
end

-- how a value is shown: ON / off, numbers without trailing zeros, text as is
function S.format(def, v)
  if v == nil then v = def.default end
  if def.type == "bool" then return v and "ON" or "off" end
  if def.type == "int" then return tostring(math.floor(v)) end
  if def.type == "number" then return (string.format("%.4f", v):gsub("0+$", ""):gsub("%.$", "")) end
  return tostring(v)
end
