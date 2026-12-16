-- offline harness: fake forge API + fake game objects, runs damagemeter.lua (file given as arg) and checks the attribution
local file = arg[1]
local hooks = { pre = {}, post = {} }
local now = 100
local settings = {}
local function addh(t, name, fn) t[name] = t[name] or {}; table.insert(t[name], fn) end
forge = {
  settings = { declare = function(mod, list) for _, d in ipairs(list) do settings[d.key] = d.default end end,
               get = function(mod, k) return settings[k] end, set = function(mod, k, v) settings[k] = v; return v end },
  hook = function(n, f) addh(hooks.pre, n, f) end,
  after = function(n, f) addh(hooks.post, n, f) end,
  tick = function() end, command = function() end, time = function() return now end,
  log = function(s) print("LOG " .. s) end, call = function() return nil end, all = function() return {} end,
}
local idc = 0
local function obj(class, props)
  idc = idc + 1
  local o = { _id = idc, _class = class, _props = props or {} }
  return setmetatable(o, {
    __index = {
      get = function(self, k) local v = self._props[k]; if v == nil and not self._props["_has_" .. k] then error("no property " .. k) end; if v == "nil" then return nil end; return v end,
      id = function(self) return self._id end, path = function(self) return class .. "_" .. self._id end, set = function(self, k, v) self._props[k] = v end,
    },
    __tostring = function(self) return class .. "'" .. class .. "_" .. self._id .. "'" end,
  })
end
local function fire(kind, name, call) for _, f in ipairs(hooks[kind][name] or {}) do f(call) end end
local function mkcall(self, args) return { get = function(_, k) local v = args[k]; if v == nil then if args["_has_" .. k] then return nil end error("no arg " .. k) end return v end, self = function() return self end } end

local function player(name)
  local pri = obj("DunDefPlayerReplicationInfo", { PlayerName = name })
  local pc = obj("DunDefPlayerController", { PlayerReplicationInfo = pri })
  local pawn = obj("DunDefPlayer", { Controller = pc, _has_Instigator = true, Instigator = "nil" })
  return pc, pawn
end
local function enemy(hp) return obj("DunDefOrc", { DifficultyHealthMultiplier = 1, Health = hp or 1000 }) end
local function hit(victim, amount, args, opts)    -- full sequence of one TakeDamage on an enemy
  opts = opts or {}
  args.DamageAmount = amount
  local c = mkcall(victim, args)
  if opts.swing then fire("pre", "UpdateAttackSwing", mkcall(nil, {})) end
  fire("pre", "DunDefEnemy.TakeDamage", c)
  local before = victim._props.Health
  victim._props.Health = before - amount
  if opts.kill then victim._props.Health = -5; fire("post", "DunDefEnemy.Died", mkcall(victim, { Killer = args.EventInstigator })) end
  fire("post", "DunDefEnemy.TakeDamage", c)
  if opts.swing then fire("post", "UpdateAttackSwing", mkcall(nil, {})) end
end

dofile(file)
local PM = settings
local function snap(split) return DamageMeter.snapshot("session", split) end
local fails = 0
local function check(name, cond) if not cond then fails = fails + 1 end print((cond and "PASS " or "FAIL ") .. name) end
local function rowOf(s, name) for _, r in ipairs(s.players) do if r.name == name then return r end end end

fire("post", "DunDefGameReplicationInfo.PostBeginPlay", mkcall(obj("DunDefGameReplicationInfo", {}), {}))
fire("post", "DunDefGameReplicationInfo.BeganCombatPhase", mkcall(nil, {}))
local pcA, pawnA = player("Aliz")
local pcB, pawnB = player("Bob")
local projHero = obj("DunDefProjectile_Arrow", { bIsPetOwned = false })
local projPet = obj("DunDefProjectile_PetShot", { bIsPetOwned = true })

-- a: hero's own projectile
hit(enemy(), 100, { EventInstigator = pcA, DamageCauser = pawnA, WhatHitMe = projHero })
-- b: pet projectile of the same hero (the real game: instigator = hero controller, causer = hero pawn, WhatHitMe = projectile)
hit(enemy(), 40, { EventInstigator = pcA, DamageCauser = pawnA, WhatHitMe = projPet })
-- c: melee pet swing
hit(enemy(), 25, { EventInstigator = pcA, DamageCauser = pawnA, _has_WhatHitMe = true }, { swing = true })
-- d: pet kills one in one hit (Died runs inside TakeDamage, before the after hook)
hit(enemy(50), 50, { EventInstigator = pcA, DamageCauser = pawnA, WhatHitMe = projPet }, { kill = true })
-- e: hero kills one
hit(enemy(50), 50, { EventInstigator = pcA, DamageCauser = pawnA, WhatHitMe = projHero }, { kill = true })
-- f: Bob has no pet
hit(enemy(), 70, { EventInstigator = pcB, DamageCauser = pawnB, WhatHitMe = projHero })
-- g: tower with no owner left
local tower = obj("DunDefTower_Fireball", { Instigator = "nil", Owner = "nil", InstigatorController = "nil" })
hit(enemy(), 33, { _has_EventInstigator = true, DamageCauser = tower, _has_WhatHitMe = true })

local f = snap(false)
local a, b, d = rowOf(f, "Aliz"), rowOf(f, "Bob"), rowOf(f, "Defenses")
check("fold: Aliz damage includes pet (100+40+25+50+50)", a and a.dmg == 265)
check("fold: Aliz pet damage = 40+25+50", a and a.pet == 115)
check("fold: Aliz kills 2, pet kills 1", a and a.kills == 2 and a.petKills == 1)
check("fold: Bob untouched by pets", b and b.dmg == 70 and b.pet == 0)
check("fold: Defenses row has the ownerless tower", d and d.dmg == 33 and d.pet == 0)
local s = snap(true)
local own, pet = rowOf(s, "Aliz"), rowOf(s, "Aliz (pet)")
check("split: own row 150 dmg 1 kill", own and own.dmg == 150 and own.kills == 1)
check("split: pet row 115 dmg 1 kill", pet and pet.dmg == 115 and pet.kills == 1 and pet.isPet)
check("split: team total unchanged", snap(true).total == f.total)
-- DamageMeter.snapshot default must stay folded for other mods
settings.pets = "fold"; check("default snapshot has no pet rows", rowOf(DamageMeter.snapshot("session"), "Aliz (pet)") == nil)
settings.pets = "split"; check("split setting: snapshot() stays folded for other mods", rowOf(DamageMeter.snapshot("session"), "Aliz (pet)") == nil)
settings.pets = "fold"

-- summoned ally: an enemy pawn on the players' side, hits come from its AI controller
local ally = obj("DunDefSkeleton", { DifficultyHealthMultiplier = 1, Health = 500, Instigator = "nil", Owner = "nil", InstigatorController = "nil", MyCreator = "nil" })
local allyC = obj("DunDefSkeletonController", { Pawn = ally })
ally._props.Controller = allyC
local sumTower = obj("DunDefTower_SummonEnemy", { CreatorHero = pawnB, myEnemyReference = ally, myEnemyControllerReference = allyC })
fire("post", "DunDefTower_SummonEnemy.SpawnMyEnemy", mkcall(sumTower, {}))
hit(enemy(), 60, { EventInstigator = allyC, DamageCauser = ally, _has_WhatHitMe = true })
local f2 = snap(false)
local b2 = rowOf(f2, "Bob")
check("ally: damage credited to the summoner (Bob 70+60), counted as pet", b2 and b2.dmg == 130 and b2.pet == 60)
-- enemy hitting enemy still ignored
local other = obj("DunDefOrc", { DifficultyHealthMultiplier = 1, Health = 10 }); local otherC = obj("DunDefOrcController", { Pawn = other })
local before = snap(false).total
hit(enemy(), 999, { EventInstigator = otherC, DamageCauser = other, _has_WhatHitMe = true })
check("enemy vs enemy still ignored", snap(false).total == before)
-- pets off: nothing is flagged
settings.pets = "off"
hit(enemy(), 10, { EventInstigator = pcA, DamageCauser = pawnA, WhatHitMe = projPet })
local a3 = rowOf(snap(false), "Aliz")
check("pets=off: no extra pet damage recorded", a3 and a3.pet == 115 and a3.dmg == 275)
settings.pets = "fold"
-- stuck swing flag cannot leak into the next hit
fire("pre", "UpdateAttackSwing", mkcall(nil, {})); fire("post", "UpdateAttackSwing", mkcall(nil, {}))
hit(enemy(), 5, { EventInstigator = pcB, DamageCauser = pawnB, WhatHitMe = projHero })
check("swing flag cleared after the swing", rowOf(snap(false), "Bob").pet == 60)
-- end of wave summary keeps pet info
fire("post", "DunDefGameReplicationInfo.EndedCombatPhase", mkcall(nil, {}))
local h = DamageMeter.history()[1]
check("wave summary rows carry the pet share", h and h.players[1] and h.players[1].pet ~= nil)
-- draw test in split mode with every column on
settings.pets = "split"; settings.col_pet = true; settings.col_max = true; settings.col_avg = true; settings.show = true
local tex = obj("Texture2D", { SizeX = 4, SizeY = 4 })
local cv = obj("Canvas", { SizeX = 1024, SizeY = 768, DefaultTexture = tex })
local logged = 0; local oldlog = forge.log; forge.log = function(s) if s:find("draw error") then logged = logged + 1; print(s) end end
fire("post", "DunDefViewportClient.PostRender", mkcall(nil, { Canvas = cv }))
check("overlay draws in split mode with all columns, no error", logged == 0)
forge.log = oldlog
print(fails == 0 and "ALL PASS" or ("FAILS: " .. fails))
os.exit(fails == 0 and 0 or 1)
