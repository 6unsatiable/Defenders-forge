# Proposed patch: pet and summoned-ally attribution in damagemeter.lua (NOT applied)

Target: `Binaries\Win32\ForgeMods\mods\damagemeter.lua` and the identical `Binaries\Win64\ForgeMods\mods\damagemeter.lua`
(both were byte-identical when this was written). Why and how it was derived: `research/limits/pets.md`.

Files next to this one:
* `damagemeter.pets.patched.lua`  the complete patched file (original + this diff). Copy it over both builds' file to apply.
* `damagemeter.pets.harness.lua`  offline test (fake `forge` API and fake game objects), run with the project's plain Lua 5.4:
  `loader\build\test\lua.exe research\limits\proposed\damagemeter.pets.harness.lua <path to damagemeter lua file>`
  Result here: the ORIGINAL file fails 10 of its 17 checks (no pet fields, summoned-ally damage dropped), the patched file prints `ALL PASS` (17 checks,
  including drawing the overlay in split mode with every column on).
* `pets-tools/`  the package scanners used for the research (node, no dependencies, read-only on the game packages).

## What it does

New settings (Forge menu > Mod settings > Damage meter):
* `pets` = `fold` (default) | `split` | `off`.
  * `fold`: nothing changes on screen; pet damage still counts for the owner. The data now also knows which part was the pet's.
  * `split`: a player with pet damage gets a second overlay row `Name (pet)` (own damage, kills, DPS, biggest hit on the first row; the pets' on the second). Team total and share are unchanged (no double count).
  * `off`: the old behaviour exactly (no pet detection, no extra work in the hooks except two cheap flag writes).
* `col_pet` (default off): a "Pets" column with the damage done by the row's pets.

Data: every stats table gets `pdmg`, `pkills`, `pmax`, `omax`; `p.pdps` is the pets' rolling DPS. Stored numbers always include the pet (folded), the split rows are
built on the fly in `sortedPlayers(sc, split)`, so `DamageMeter.snapshot()` (used by pvpscore, hostpanel, spectate, dashboard) keeps returning ONE row per player and
only gains the fields `pet` (pet damage), `petKills`, `isPet`. `DamageMeter.snapshot(scope, true)` returns the split rows. The wave summary rows carry `pet` / `petKills`
and the log line says `pets N`.

How a pet hit is recognised (all three work on the `DunDefEnemy.TakeDamage` pre-hook, because `DunDefEnemy.Died` runs INSIDE TakeDamage, before the after-hook, so the flag of a killing blow must exist before):
1. `WhatHitMe` (or `DamageCauser`) is a `DunDefProjectile` whose `bIsPetOwned` is true (projectile pets: the game's own enemy TakeDamage reads exactly this flag).
2. The hit happens inside a melee familiar's `UpdateAttackSwing` (bare-name hook: the base `HeroEquipment_Familiar_Melee` and CDT7 `Melee_TowerScaling` both define one; a hook on the exact class name would miss the override).
3. The hit comes from a summoned ally: `DunDefTower_SummonEnemy.SpawnMyEnemy` (after-hook) remembers the tower for the ally's pawn and controller; the owner is that tower's `CreatorHero`. These hits were DROPPED before ("enemies hurting each other"), now they count for the summoner as pet damage.

Also: `resolve()` tries two more links, `CreatorHero` (towers, summoning towers) and `MyCreator` (enemies), after `Instigator`, `Owner`, `InstigatorController`.

Kill credit: the kill is a pet kill when the blow that killed the enemy was a pet hit (`lastPet[enemyId]`, written by the pre-hook of that blow).

## Cost

Pre-hook: one `pcall(call:get("WhatHitMe"))`, one for `DamageCauser`, two table lookups. `petCapable` caches per class whether `bIsPetOwned` exists so the error path of a missing property is paid once per class.
`UpdateAttackSwing` hooks: two tiny Lua calls per swing update of a worn melee pet (nothing when no melee pet is worn). Check with `meter perf` before and after.

## Known weak spots (need the game, see pets.md test plan)

* The melee pet's `DamageCauser` / `WhatHitMe` could not be decoded from the bytecode (the arguments after the name are expression tokens); detection does not depend on them (flag 2).
* `DunDefTower_SummonEnemy.CreatorHero` may be set after `SpawnMyEnemy` ran; the owner is read at hit time for that reason, but whether the property is non-nil by then is unverified.
* Damage done by a pet through a buff (`BuffsToApplyOnMeleeHit`, AoeBuffer guardians) is attributed to the owner but cannot be told apart from the hero's own buffs.
* Hooks for classes in `Startup_INT` (`DunDefTower_SummonEnemy`) are resolved by name like every other hook; nothing here checks that the class is loaded in a menu level (the hook just never fires).

## Unified diff (original -> patched)

```diff
--- damagemeter.lua	2026-12-15 20:50:33.366848000 -0500
+++ damagemeter.lua	2026-12-15 20:51:32.099582000 -0500
@@ -34,6 +34,8 @@
   { key = "summary_seconds", type = "int", default = 12, min = 3, max = 60, step = 1, label = "Wave summary stays (seconds)" },
   { key = "summary_log", type = "bool", default = true, label = "Wave summary line in the log" },
   { key = "exact", type = "bool", default = true, label = "Ignore overkill", desc = "Count the health the enemy really lost, not the full hit" },
+  { key = "pets", type = "choice", default = "fold", options = { "fold", "split", "off" }, label = "Pets and summoned allies", desc = "fold: counted for the owner (the Pets column shows their share); split: own row under the owner; off: not told apart" },
+  { key = "col_pet", type = "bool", default = false, label = "Column: damage done by pets" },
   { key = "count_defenses", type = "bool", default = true, label = "Count towers and pets as 'Defenses'", desc = "Damage that cannot be traced to a player" },
   { key = "reset_level", type = "bool", default = false, label = "Reset the session totals on a new level" },
   { key = "trace", type = "bool", default = false, label = "Log how damage is attributed (debug)" },
@@ -50,15 +52,19 @@
 local summary                 -- the panel being shown { t0, data }
 local lastHit = 0
 local lastHitBy = {}          -- enemy path -> player key (for kills without a killer)
+local lastPet = {}            -- enemy id -> true when the hit that is being applied to it (or the last one) came from a pet
+local allyTower = {}          -- id of a summoned ally (an enemy pawn or its controller that fights for a player) -> its DunDefTower_SummonEnemy
+local petSwing = false        -- true while a melee familiar runs UpdateAttackSwing (its TakeDamage calls happen inside)
+local hitPet = false          -- the hit between the TakeDamage hook and its after-hook is a pet's
 local nLast = 0
 local seenDead = {}
 local perf = { calls = 0, t = 0, draws = 0, drawT = 0, maxDraw = 0 }
 
-local function newStats() return { dmg = 0, hits = 0, kills = 0, max = 0 } end
+local function newStats() return { dmg = 0, hits = 0, kills = 0, max = 0, pdmg = 0, pkills = 0, pmax = 0, omax = 0 } end   -- p* = done by the owner's pets, omax = biggest non-pet hit
 local function getPlayer(key, name)
   local p = players[key]
   if not p then
-    p = { key = key, name = name or key, stats = { wave = newStats(), level = newStats(), session = newStats() }, log = {}, dps = 0 }
+    p = { key = key, name = name or key, stats = { wave = newStats(), level = newStats(), session = newStats() }, log = {}, dps = 0, pdps = 0 }
     players[key] = p
     plist[#plist + 1] = key
   elseif name and name ~= "" then p.name = name end
@@ -109,7 +115,7 @@
     local ok, c = pcall(function() return o:get("Controller") end)
     if ok and c then key = resolve(c, depth + 1) end
   elseif depth < 2 then                         -- a projectile, tower or pet: whoever owns / fired it
-    for _, prop in ipairs({ "Instigator", "Owner", "InstigatorController" }) do
+    for _, prop in ipairs({ "Instigator", "Owner", "InstigatorController", "CreatorHero", "MyCreator" }) do
       local ok, c = pcall(function() return o:get(prop) end)
       if ok and c and tostring(c) ~= tostring(o) then
         local k = resolve(c, depth + 1)
@@ -134,34 +140,89 @@
   enemyCache[path] = r and true or false
   return enemyCache[path]
 end
+-- Pets. A worn pet is NOT an actor: it is a HeroEquipment_Familiar* object attached to the hero (its mesh is a component of the hero pawn).
+-- Projectile pets spawn a DunDefProjectile with bIsPetOwned = true (the enemy's own TakeDamage reads that flag from its WhatHitMe argument);
+-- melee pets call TakeDamage from inside UpdateAttackSwing with the hero's controller as instigator.
+local petCapable = {}           -- class name -> the class has the bIsPetOwned flag
+local function petProjectile(o)
+  if o == nil then return false end
+  local cn = className(o)
+  local c = petCapable[cn]
+  if c == nil then c = pcall(function() return o:get("bIsPetOwned") end) and true or false; petCapable[cn] = c end
+  if not c then return false end
+  local ok, v = pcall(function() return o:get("bIsPetOwned") end)
+  return ok and v == true
+end
+-- a summoned ally (Summoner hero's units, the "Summon Allies" familiar) is an enemy pawn on the players' side: its owner is its summoning tower's CreatorHero
+local function allyOwner(o)
+  local id = o ~= nil and oid(o)
+  local tw = id and allyTower[id]
+  if not tw then return nil end
+  local ok, hero = pcall(function() return tw:get("CreatorHero") end)
+  if not ok or not hero then return nil end
+  return resolve(hero)
+end
+local function isPetHit(call)
+  if petSwing then return true end
+  local ok, wh = pcall(function() return call:get("WhatHitMe") end)
+  if ok and petProjectile(wh) then return true end
+  local ok2, ca = pcall(function() return call:get("DamageCauser") end)
+  if ok2 and petProjectile(ca) then return true end
+  if next(allyTower) then
+    local ok3, ei = pcall(function() return call:get("EventInstigator") end)
+    if allyOwner(ca) or allyOwner(ei) then return true end
+  end
+  return false
+end
 local function attribute(inst, causer)
   local key = resolve(inst)
   if not key then key = resolve(causer) end
   if key then return key, nameCache[key] end
+  if opt("pets") ~= "off" then
+    key = allyOwner(causer) or allyOwner(inst)
+    if key then return key, nameCache[key] end
+  end
   if isEnemy(causer) or isEnemy(inst) then return nil end      -- enemies hurting each other
   if opt("count_defenses") then nameCache["defenses"] = "Defenses"; return "defenses", "Defenses" end
   return nil
 end
 
-local function addTo(p, what, amount)
+local function addTo(p, what, amount, pet)
   for _, sc in ipairs(SCOPES) do
     local st = p.stats[sc]
-    if what == "dmg" then st.dmg = st.dmg + amount; st.hits = st.hits + 1; if amount > st.max then st.max = amount end
-    else st.kills = st.kills + 1 end
+    if what == "dmg" then
+      st.dmg = st.dmg + amount; st.hits = st.hits + 1; if amount > st.max then st.max = amount end
+      if pet then st.pdmg = st.pdmg + amount; if amount > st.pmax then st.pmax = amount end
+      elseif amount > st.omax then st.omax = amount end
+    else
+      st.kills = st.kills + 1
+      if pet then st.pkills = st.pkills + 1 end
+    end
   end
 end
 
-local function logHit(p, t, d)
+local function logHit(p, t, d, pet)
   local log = p.log
   local last = log[#log]
-  if last and t - last[1] < 0.25 then last[2] = last[2] + d
-  else log[#log + 1] = { t, d } end
+  if last and t - last[1] < 0.25 and (last[3] or false) == (pet or false) then last[2] = last[2] + d
+  else log[#log + 1] = { t, d, pet or false } end
 end
 
 -- ------------------------------------------------------------------ hooks
 local hpBefore
+-- melee familiars hit from inside UpdateAttackSwing (bare name: the base class and CDT7's Melee_TowerScaling both have one)
+forge.hook("UpdateAttackSwing", function() petSwing = true end)
+forge.after("UpdateAttackSwing", function() petSwing = false end)
 forge.hook("DunDefEnemy.TakeDamage", function(call)
-  if not opt("enabled") or not opt("exact") then hpBefore = nil; return end
+  hpBefore, hitPet = nil, false
+  if not opt("enabled") then return end
+  -- DunDefEnemy.Died runs INSIDE TakeDamage, before the after-hook below: the flag for a killing blow has to be written here
+  if opt("pets") ~= "off" then
+    hitPet = isPetHit(call)
+    local id = oid(call:self())
+    if id then lastPet[id] = hitPet or nil end
+  end
+  if not opt("exact") then return end
   local ok, hp = pcall(function() return call:self():get("Health") end)
   hpBefore = ok and tonumber(hp) or nil
 end)
@@ -179,17 +240,21 @@
     end
   end
   hpBefore = nil
+  local pet = hitPet
+  hitPet = false
   if amount <= 0 then return end
   local inst, causer = call:get("EventInstigator"), call:get("DamageCauser")
   local key, name = attribute(inst, causer)
+  if key == "defenses" or opt("pets") == "off" then pet = false end
   if opt("trace") and nLast < 25 then
     nLast = nLast + 1
-    forge.log(string.format("damagemeter: %d damage, instigator %s, causer %s -> %s", amount, tostring(inst), tostring(causer), tostring(key)))
+    local okw, wh = pcall(function() return call:get("WhatHitMe") end)
+    forge.log(string.format("damagemeter: %d damage, instigator %s, causer %s, whatHitMe %s -> %s%s", amount, tostring(inst), tostring(causer), okw and tostring(wh) or "?", tostring(key), pet and " [pet]" or ""))
   end
   if not key then return end
   local p = getPlayer(key, name)
-  addTo(p, "dmg", amount)
-  logHit(p, t0, amount)
+  addTo(p, "dmg", amount, pet)
+  logHit(p, t0, amount, pet)
   lastHit = t0
   local path = oid(call:self())
   if path then lastHitBy[path] = key end
@@ -200,7 +265,18 @@
 -- a new enemy may sit at the address of a dead one: forget what we knew about that address
 forge.after("DunDefEnemy.PostBeginPlay", function(call)
   local p = oid(call:self())
-  if p then seenDead[p] = nil; lastHitBy[p] = nil end
+  if p then seenDead[p] = nil; lastHitBy[p] = nil; lastPet[p] = nil; allyTower[p] = nil end
+end)
+
+-- summoned allies (the Summoner hero's units, the "Summon Allies" familiar): the tower DunDefTower_SummonEnemy owns the enemy pawn and its controller
+forge.after("DunDefTower_SummonEnemy.SpawnMyEnemy", function(call)
+  if not opt("enabled") or opt("pets") == "off" then return end
+  local tw = call:self()
+  for _, prop in ipairs({ "myEnemyReference", "myEnemyControllerReference" }) do
+    local ok, e = pcall(function() return tw:get(prop) end)
+    local id = ok and e and oid(e)
+    if id then allyTower[id] = tw end
+  end
 end)
 
 forge.after("DunDefEnemy.Died", function(call)
@@ -213,21 +289,23 @@
   local key, name = resolve(call:get("Killer"))
   key = key or lastHitBy[path]
   lastHitBy[path] = nil
+  local pet = lastPet[path] and opt("pets") ~= "off"      -- written by the TakeDamage hook of the blow that is killing it
+  lastPet[path] = nil
   if not key then return end                      -- killed by something we never saw hit it (fall, wave end): nobody's kill
-  addTo(getPlayer(key, name), "kills")
+  addTo(getPlayer(key, name), "kills", nil, pet and key ~= "defenses")
 end)
 
 local function resetScope(sc)
   for _, p in pairs(players) do
     p.stats[sc] = newStats()
-    if sc == "session" then p.log = {}; p.dps = 0 end
+    if sc == "session" then p.log = {}; p.dps = 0; p.pdps = 0 end
   end
   combat[sc] = 0
 end
 function DamageMeter.reset(sc)
   if sc == nil or sc == "all" then for _, s in ipairs(SCOPES) do resetScope(s) end; history = {}; summary = nil
   else resetScope(sc) end
-  for _, p in pairs(players) do p.log = {}; p.dps = 0 end
+  for _, p in pairs(players) do p.log = {}; p.dps = 0; p.pdps = 0 end
 end
 
 local function gri() return forge.all("DunDefGameReplicationInfo")[1] end
@@ -237,12 +315,19 @@
   return ok and tonumber(w) or 0
 end
 
-local function sortedPlayers(sc)
+-- split: a player with pet damage becomes two rows, "Name" (own damage) and "Name (pet)"; the rows are plain copies, the stored numbers never change
+local function sortedPlayers(sc, split)
+  if split == nil then split = opt("pets") == "split" end
   local list = {}
   for _, key in ipairs(plist) do
     local p = players[key]
     local st = p.stats[sc]
-    if st.dmg > 0 or st.kills > 0 then list[#list + 1] = p end
+    if split and (st.pdmg > 0 or st.pkills > 0) then
+      local own = { dmg = st.dmg - st.pdmg, hits = st.hits, kills = st.kills - st.pkills, max = st.omax, pdmg = 0, pkills = 0, pmax = 0, omax = st.omax }
+      local pet = { dmg = st.pdmg, hits = 0, kills = st.pkills, max = st.pmax, pdmg = st.pdmg, pkills = st.pkills, pmax = st.pmax, omax = 0 }
+      if own.dmg > 0 or own.kills > 0 then list[#list + 1] = { key = key, name = p.name, stats = { [sc] = own }, dps = math.max(0, p.dps - p.pdps), pet = false } end
+      list[#list + 1] = { key = key, name = string.sub(p.name, 1, 6) .. " (pet)", stats = { [sc] = pet }, dps = p.pdps, pet = true }
+    elseif st.dmg > 0 or st.kills > 0 then list[#list + 1] = p end
   end
   table.sort(list, function(a, b) return a.stats[sc].dmg > b.stats[sc].dmg end)
   return list
@@ -250,13 +335,13 @@
 local function teamTotal(sc) local n = 0; for _, p in pairs(players) do n = n + p.stats[sc].dmg end return n end
 
 local function buildSummary()
-  local list = sortedPlayers("wave")
+  local list = sortedPlayers("wave", false)
   local total = teamTotal("wave")
   local dur = math.max(1, waveDur)
   local s = { wave = waveNo, duration = math.floor(dur * 10) / 10, total = total, dps = math.floor(total / dur), players = {} }
   for _, p in ipairs(list) do
     local st = p.stats.wave
-    s.players[#s.players + 1] = { name = p.name, dmg = st.dmg, kills = st.kills, max = st.max, dps = math.floor(st.dmg / dur), share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
+    s.players[#s.players + 1] = { name = p.name, dmg = st.dmg, kills = st.kills, max = st.max, dps = math.floor(st.dmg / dur), pet = st.pdmg, petKills = st.pkills, share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
   end
   return s
 end
@@ -270,7 +355,9 @@
   for _, p in pairs(players) do p.log = {} end
   seenDead = {}
   lastHitBy = {}
+  lastPet, allyTower, petSwing = {}, {}, false
   keyCache, enemyCache, pcOwner = {}, {}, {}
+  petCapable = {}
   summary = nil
 end)
 forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function()
@@ -284,20 +371,21 @@
     if opt("summary") then summary = { t0 = forge.time(), data = s } end
     if opt("summary_log") then
       local parts = {}
-      for _, p in ipairs(s.players) do parts[#parts + 1] = string.format("%s %d (%d%%, %d kills)", p.name, p.dmg, math.floor(p.share + 0.5), p.kills) end
+      for _, p in ipairs(s.players) do parts[#parts + 1] = string.format("%s %d (%d%%, %d kills%s)", p.name, p.dmg, math.floor(p.share + 0.5), p.kills, p.pet > 0 and (", pets " .. p.pet) or "") end
       forge.log(string.format("[damagemeter] Wave %d: %d damage in %.0fs (%d dps) | %s", s.wave, s.total, s.duration, s.dps, table.concat(parts, " | ")))
     end
   end
-  for _, p in pairs(players) do p.dps = 0; p.log = {} end
+  for _, p in pairs(players) do p.dps = 0; p.pdps = 0; p.log = {} end
 end)
 forge.after("DunDefGameReplicationInfo.PostBeginPlay", function()
   -- a new level: the old controllers are gone
   keyCache, nameCache, seenDead, lastHitBy, enemyCache, pcOwner = {}, {}, {}, {}, {}, {}
+  lastPet, allyTower, petSwing, petCapable = {}, {}, false, {}
   inCombat = false
   resetScope("level")
   resetScope("wave")
   if opt("reset_level") then resetScope("session") end
-  for _, p in pairs(players) do p.log = {}; p.dps = 0 end
+  for _, p in pairs(players) do p.log = {}; p.dps = 0; p.pdps = 0 end
   summary = nil
 end)
 
@@ -313,24 +401,27 @@
   acc = 0
   local now, w = forge.time(), opt("window")
   for _, p in pairs(players) do
-    local log, keep, sum = p.log, {}, 0
-    for _, e in ipairs(log) do if now - e[1] <= w then keep[#keep + 1] = e; sum = sum + e[2] end end
+    local log, keep, sum, psum = p.log, {}, 0, 0
+    for _, e in ipairs(log) do if now - e[1] <= w then keep[#keep + 1] = e; sum = sum + e[2]; if e[3] then psum = psum + e[2] end end end
     p.log = keep
     local oldest = keep[1] and keep[1][1] or now
-    p.dps = sum / math.max(1, math.min(w, now - oldest))
+    local span = math.max(1, math.min(w, now - oldest))
+    p.dps = sum / span
+    p.pdps = psum / span
   end
 end)
 
 -- ------------------------------------------------------------------ queries
 local function scopeLabel(sc) return sc == "wave" and (waveNo > 0 and ("Wave " .. waveNo) or "Wave") or sc == "level" and "Level" or "Session" end
-function DamageMeter.snapshot(scopeOverride)
+-- Rows are one per player with the pets folded in (pet = the part done by pets). snapshot(scope, true) gives the split rows the overlay shows in "split" mode.
+function DamageMeter.snapshot(scopeOverride, split)
   local sc = scopeOverride or opt("scope")
   local total = teamTotal(sc)
   local snap = { scope = sc, wave = waveNo, combat = inCombat, total = total, dps = 0, players = {} }
-  for _, p in ipairs(sortedPlayers(sc)) do
+  for _, p in ipairs(sortedPlayers(sc, split == true)) do
     local st = p.stats[sc]
     snap.dps = snap.dps + p.dps
-    snap.players[#snap.players + 1] = { name = p.name, dmg = st.dmg, dps = math.floor(p.dps), kills = st.kills, max = st.max, share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
+    snap.players[#snap.players + 1] = { name = p.name, pet = st.pdmg, petKills = st.pkills, isPet = p.pet or false, dmg = st.dmg, dps = math.floor(p.dps), kills = st.kills, max = st.max, share = total > 0 and math.floor(st.dmg * 1000 / total) / 10 or 0 }
   end
   snap.dps = math.floor(snap.dps)
   return snap
@@ -360,7 +451,7 @@
     for _, sc in ipairs(SCOPES) do
       local total = teamTotal(sc)
       local parts = {}
-      for _, p in ipairs(sortedPlayers(sc)) do local st = p.stats[sc]; parts[#parts + 1] = string.format("%s %d dmg %d kills (max %d)", p.name, st.dmg, st.kills, st.max) end
+      for _, p in ipairs(sortedPlayers(sc, false)) do local st = p.stats[sc]; parts[#parts + 1] = string.format("%s %d dmg %d kills (max %d)%s", p.name, st.dmg, st.kills, st.max, st.pdmg > 0 and string.format(" [pets %d dmg %d kills]", st.pdmg, st.pkills) or "") end
       forge.log(string.format("[meter %s] total %d | %s", sc, total, #parts > 0 and table.concat(parts, " | ") or "nothing yet"))
     end
   end
@@ -398,6 +489,7 @@
   { "col_damage", "Damage", 66, function(p, st) return fmt(st.dmg) end },
   { "col_kills", "Kills", 44, function(p, st) return tostring(st.kills) end },
   { "col_share", "%", 42, function(p, st, total) return total > 0 and string.format("%d%%", math.floor(st.dmg * 100 / total + 0.5)) or "-" end },
+  { "col_pet", "Pets", 56, function(p, st) return (st.pdmg or 0) > 0 and fmt(st.pdmg) or "-" end },
   { "col_max", "Max hit", 60, function(p, st) return fmt(st.max) end },
   { "col_avg", "Avg", 54, function(p, st, total, sc) local d = combat[sc]; return d > 1 and fmt(st.dmg / d) or "-" end },
 }
```
