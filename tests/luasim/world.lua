-- luasim world builder: a small fake game world with the objects the Forge mods look for.
--   hero pawn + controller + PRI, a second (remote) player in host mode, enemies, towers, dropped items, item box (hero manager),
--   Main (the enemy multipliers), GameReplicationInfo (waves), WorldInfo (NetMode), HUD canvas that records its draw calls, archetypes.
-- Everything is plain data: tests change props directly (s.w.pawn.props.Health = 10) or through the helpers at the bottom.
local W = {}

local MODE_NET = { single = 0, dedicated = 1, host = 2, client = 3 }
W.MODE_NET = MODE_NET

local function v3(x, y, z) return { x = x or 0, y = y or 0, z = z or 0 } end

function W.build(s)
  local w = {}
  s.w = w
  local mode = s.opts.mode
  local net = MODE_NET[mode]
  if net == nil then error("luasim: unknown mode '" .. tostring(mode) .. "' (single, host, client, dedicated)") end
  local o = function(class, props, opts) return s:new_obj(class, props, opts) end

  w.gi = o("GameInfo", { MaxPlayers = 4 }, { path = "TheWorld.Game" })
  w.wi = o("WorldInfo", { NetMode = net, TimeSeconds = 0, WorldGravityZ = -520, Game = w.gi }, { path = "TheWorld.WorldInfo_0" })
  w.main = o("Main", {
    GlobalEnemyHealthMultiplier = 1.0, GlobalEnemyDamageMultiplier = 1.0, GlobalEnemySpeedMultiplier = 1.0, NumberOfLivingEnemies = 0,
    CurrentGameSettings = nil,
  }, { path = "Transient.Main_0" })
  w.gs = { GameDifficulty = 1, CurrentCampaignEntryTag = "Tutorial", bIsHardcoreMode = false, PureStrategyMode = false, MixMode = false, MayhemMode = false, InfiniteWaveMode = false }
  w.gri = o("DunDefGameReplicationInfo", {
    WaveNumber = 1, FinalWaveNumber = 25, IsInCombatPhase = false, bDoLevelVictory = false, CurrentGameDifficulty = 1, IsInfiniteWaveMode = false,
    LastItemDropQuality = 0, CurrentGameSettings = w.gs,
  }, { path = "TheWorld.DunDefGameReplicationInfo_0", funcs = {
    GetGameDifficultyAsInt = function(self) return self.props.CurrentGameDifficulty end,
    GetMaxTowerUnits = function() return 100 end, GetCurrentTowerUnits = function() return 0 end,
    LoadMission = function() end, LoadLevel = function() end,
  } })

  -- the HUD canvas records every draw call (SetPos/SetDrawColor/DrawTile/DrawTextShadowed...) of the current frame in cv.draws
  w.texture = o("Texture2D", { SizeX = 64, SizeY = 64 }, { path = "Engine.WhiteSquareTexture" })
  w.canvas = o("Canvas", { SizeX = 1280, SizeY = 720, ClipX = 1280, ClipY = 720, DefaultTexture = w.texture }, { path = "Transient.Canvas_0" })
  w.canvas.draws = {}
  for _, fn in ipairs({ "SetPos", "SetDrawColor", "DrawTile", "DrawTextShadowed", "DrawText", "DrawBox", "SetOrigin", "SetClip", "DrawTexture", "DrawRect" }) do
    s:defineFunc("Canvas", fn, function(self, ...) self.draws[#self.draws + 1] = { fn = fn, args = table.pack(...) } end)
  end
  s:defineFunc("Canvas", "GetNudgedScaleTo768", function() return 1.0 end)
  s:defineFunc("Canvas", "Project", function(self, loc) return { x = 640 + (loc.x or 0) * 0.1, y = 360 + (loc.y or 0) * 0.1, z = 0 } end)
  s:defineFunc("Canvas", "TextSize", function() return 80, 16 end)
  w.levels = {}
  for i, e in ipairs({ { "CAMPDW", "Dungeon_Defenders_Wave", "The Deeper Well" }, { "CAMPFF", "Frostdale_Forest", "Frostdale Forest" }, { "CAMPTS", "Throne_Sanctum", "Throne Sanctum" } }) do
    w.levels[i] = o("CampaignLevelEntry", { EntryIdentifierTag = e[1], LevelFileName = e[2], LevelFriendlyName = e[3] }, { path = "Transient.Level_" .. e[1] })
  end
  w.hm = o("HeroManager", { CurrentGameSettings = w.gs, ItemBox = {}, Heroes = {}, CampaignLevelEntryObjects = w.levels }, { path = "Transient.HeroManager_0" })
  s:defineFunc("HeroManager", "GetPrimaryUserID", function() return 1 end)
  s:defineFunc("HeroManager", "GetCurrentCampaignLevelObject", function() return nil end)
  s:defineFunc("HeroManager", "SetActiveHero", function() end)
  -- item box: hm.props.ItemBoxEquipments (a list of Equipment objects), the game's drop table (EquipmentDropEntries) and the functions that make/sell items
  w.templates = {}
  for _, p in ipairs({ "DunDefEquipment.Weapon_BroadswordStyle_01", "DunDefEquipment.Weapon_MagicStaff_01", "DunDefEquipment.Weapon_Crossbow_01", "DunDefEquipment.Weapon_MonkSpear_01",
    "DunDefEquipment.Armor_BootsArmor_01", "DunDefEquipment.Armor_GauntletArmor_01", "DunDefEquipment.Armor_HelmetArmor_01", "DunDefEquipment.Armor_TorsoArmor_01", "DunDefEquipment.Mask_01",
    "DunDefEquipment_Familiars.Equipment_Familiar_Fairy", "DunDefEquipment_Familiars.Equipment_Familiar_Giraffe", "DunDefEquipment_Familiars.Equipment_Familiar_Destructoid", "DunDefEquipment_Familiars.Equipment_Familiar_Hamster",
    "DunDefEquipment_Familiars.Equipment_Familiar_Chicken", "DunDefEquipment_Familiars.Equipment_Familiar_Chicken_Mega", "DunDefEquipment_Familiars.Equipment_Familiar_Robot", "DunDefEquipment_Familiars.Equipment_Familiar_Tiger2",
    "DunDefEquipment_Familiars.Equipment_Familiar_Genie", "DunDefEquipment_Familiars.Equipment_Familiar_Imp", "DunDefEquipment_Familiars.Equipment_Familiar_Dragon", "DunDefEquipment_Familiars.Equipment_Familiar_Griffon",
    "DunDefEquipment_Familiars.Equipment_Familiar_Hamster_Slappy", "DunDefEquipment_Familiars.Equipment_Familiar_Hawk", "DunDefEquipment_Familiars.Equipment_Familiar_JamBot", "DunDefEquipment_Familiars.Equipment_Familiar_Serpent" }) do
    w.templates[#w.templates + 1] = s:template(p, "Equipment", { EquipmentName = p:match("[^.]+$") })
  end
  w.hm.props.EquipmentDropEntries = {}
  for i, t in ipairs(w.templates) do w.hm.props.EquipmentDropEntries[i] = { EquipmentTemplate = t, AbsoluteWeighting = 1, RelativeWeighting = 1 } end
  w.hm.props.ItemBoxEquipments = {}
  local function equipFuncs()
    return {
      GetEquipmentRating = function(self) return math.floor((self.props.Quality or 1) * 400 + (self.props.WeaponDamageBonus or 0) / 10) end,
      GetEquipmentWorth = function(self) return math.floor((self.props.Quality or 1) * 100) end,
      AllowSelling = function() return true end, GetBaseArchetype = function(self) return self.props.EquipmentTemplate end,
      GetNameIndex_QualityDescriptor = function(self) return math.min(5, math.floor((self.props.Quality or 1) * 2)) end,
      AddRandomizeValues = function(self, q) self.props.WeaponDamageBonus = (self.props.WeaponDamageBonus or 0) + s.rnd(1, 50) end,
    }
  end
  w.newItem = function(props, tmpl)
    local p = props or {}
    p.EquipmentTemplate = p.EquipmentTemplate or tmpl
    p.StatModifiers = p.StatModifiers or { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }
    return s:new_obj("Equipment", p, { funcs = equipFuncs() })
  end
  s:defineFunc("HeroManager", "ServerCreateDroppedEquipment", function(hm, tmpl, pawn, quality)
    local item = w.newItem({ EquipmentName = tmpl:name(), UserEquipmentName = "", Level = 1, MaxEquipmentLevel = 30, Quality = quality, WeaponDamageBonus = math.floor(100 * quality), bIsLocked = false }, tmpl)
    local drop = s:new_obj("DunDefDroppedEquipment", { MyEquipmentObject = item, Location = v3() }, { register = false,
      funcs = { Server_Activate = function() table.insert(hm.props.ItemBoxEquipments, item) end } })
    return drop
  end)
  s:defineFunc("HeroManager", "SellEquipmentToBank", function(hm, pc, item)
    for i, it in ipairs(hm.props.ItemBoxEquipments) do if it == item then table.remove(hm.props.ItemBoxEquipments, i); w.sold = (w.sold or 0) + 1; return true end end
    return false
  end)
  w.viewport = o("DunDefViewportClient", { TheHeroManager = w.hm }, { path = "Transient.DunDefViewportClient_0" })
  w.hud = o("DunDefHUD", { Canvas = w.canvas }, { path = "TheWorld.DunDefHUD_0" })
  w.console = o("Console", { }, { path = "Transient.Console_0" })
  s:defineFunc("Console", "ConsoleCommand", function(self, text) s.consoleCommands = s.consoleCommands or {}; table.insert(s.consoleCommands, text) end)
  w.uiint = o("UIInteraction", {}, { path = "Transient.UIInteraction_0" })
  s:defineFunc("UIInteraction", "GetCursorPosition", function() return 640, 360 end)
  w.localPlayer = o("LocalPlayer", { Outer = w.viewport }, { path = "Transient.LocalPlayer_0" })

  -- templates ("archetypes") for enemy swaps
  w.archetypes = {}
  for _, e in ipairs({ { "Goblin", 100 }, { "Kobold", 80 }, { "Orc", 400 }, { "Ogre", 2000 }, { "DarkElf", 300 }, { "DarkElfWarrior", 600 }, { "Skeleton", 150 }, { "Wyvern", 900 } }) do
    w.archetypes[e[1]] = s:template("DunDefArchetypes.Enemy" .. e[1], "DunDef" .. e[1], { HealthMax = e[2], Health = e[2], DrawScale = 1.0 })
  end

  -- players
  w.players = {}
  function w:addPlayer(name, isLocal, props)
    local pri = o("DunDefPlayerReplicationInfo", { PlayerName = name, Ping = 30, ExactPing = 30, Kills = 0 }, { path = "TheWorld.PRI_" .. name })
    local hero = o("DunDefHero", { HeroName = name .. "Hero", HeroLevel = 50, HeroExperience = 1000, HeroClassDisplayName = "Squire", Location = v3(), Rotation = { pitch = 0, yaw = 0, roll = 0 } }, { path = "TheWorld.Hero_" .. name })
    local pawn = o("DunDefPlayer", {
      Health = 1000, HealthMax = 1000, Location = v3(100, 100, 0), Rotation = { pitch = 0, yaw = 0, roll = 0 }, GroundSpeed = 440,
      AdditionalSpeedMultiplier = 1.0, DrawScale = 1.0, Physics = 1, bEnabled = true,
      ManaPower = 100, MaxManaPower = 200, PlayerReplicationInfo = pri,
    }, { path = "TheWorld.DunDefPlayer_" .. name, funcs = {
      GetHealth = function(self) return self.props.Health end,
      HealDamage = function(self, amt) self.props.Health = math.min(self.props.HealthMax, self.props.Health + (amt or 0)) end,
      UpdateSpeed = function() end,
      GetHeroManager = function() return w.hm end,
    } })
    local pc = o("DunDefPlayerController", {
      Pawn = pawn, PlayerReplicationInfo = pri, myHero = hero, ManaPower = 100, MaxManaPower = 200, Score = 0,
      Rotation = { pitch = 0, yaw = 0, roll = 0 }, Location = v3(100, 100, 0), Spectatee = nil, PlayerInput = nil,
    }, { path = "TheWorld.DunDefPlayerController_" .. name, funcs = {
      IsLocalPlayerController = function() return isLocal and true or false end,
      NotifyManaChanged = function() end, GetBankedMana = function() return 0 end,
      GetHeroManager = function() return w.hm end,
    } })
    pawn.props.Controller = pc
    hero.props.Outer = pc
    if props then for k, v in pairs(props) do pawn.props[k] = v end end
    local p = { name = name, pc = pc, pawn = pawn, hero = hero, pri = pri, isLocal = isLocal }
    w.players[#w.players + 1] = p
    return p
  end
  if mode ~= "dedicated" then
    local me = w:addPlayer("Noah", true)
    w.pc, w.pawn, w.hero, w.pri = me.pc, me.pawn, me.hero, me.pri
    w.localPlayer.props.Actor = me.pc
  end
  if mode == "host" or mode == "dedicated" then
    local f = w:addPlayer("Friend", false)
    w.friend = f
  end
  w.enemies, w.towers, w.drops = {}, {}, {}

  s:defineFunc("DunDefPlayerController", "ConsoleCommand", function() end)

  -- ---- the enemy spawner of Main: Main.WaveSpawnerCreateEnemy(aSpawner, EnemyTemplate, SpawnLocation, SpawnRotation) -> enemy (fires the hooks like the game)
  s:defineFunc("Main", "WaveSpawnerCreateEnemy", function(main, spawner, template, loc, rot)
    return w:newEnemy(template, loc)
  end, { "aSpawner", "EnemyTemplate", "SpawnLocation", "SpawnRotation" })
  w.spawner = o("Actor", { Location = v3(1000, 0, 0) }, { path = "TheWorld.WaveSpawner_0" })

  -- ---- helpers
  -- a new enemy built from a template (reads the template's Health/HealthMax like the game's spawn), PostBeginPlay after-hooks fire
  function w:newEnemy(template, loc)
    template = template or w.archetypes.Goblin
    local mult = w.main.props.GlobalEnemyHealthMultiplier or 1
    local hm = (template.props.HealthMax or 100) * mult
    local e = s:new_obj(template._class or "DunDefEnemy", {
      Health = hm, HealthMax = hm, DrawScale = template.props.DrawScale or 1, Location = loc or v3(1000, 0, 0), ExtraMovementSpeedMultiplier = 1.0,
      EnemyTemplate = template, GroundSpeed = 300, DifficultyHealthMultiplier = 1.0, CurrentBreakpoint = 0,
    }, { path = "TheWorld.Enemy_" .. template:name() .. "_" .. (#w.enemies + 1), funcs = {
      SetGolded = function(self) self.props.Golded = true end, UpdateSpeed = function() end, ApplyEventModifierTint = function() end,
      GetDescriptiveName = function(self) return self.props.EnemyTemplate and self.props.EnemyTemplate:name() or "Enemy" end,
      TakeDamage = nil,
    } })
    w.enemies[#w.enemies + 1] = e
    w.main.props.NumberOfLivingEnemies = (w.main.props.NumberOfLivingEnemies or 0) + 1
    s:fire("DunDefEnemy.PostBeginPlay", e, {})
    return e
  end
  -- spawn through the hooks the way the wave spawner does (mods may swap EnemyTemplate); returns the enemy
  function w:spawnEnemy(name, loc)
    local tpl = type(name) == "string" and w.archetypes[name] or name or w.archetypes.Goblin
    local r = s:fire("Main.WaveSpawnerCreateEnemy", w.main, { aSpawner = w.spawner, EnemyTemplate = tpl, SpawnLocation = loc or v3(1000, 0, 0), SpawnRotation = { pitch = 0, yaw = 0, roll = 0 } },
      function(main, args) return w:newEnemy(args.EnemyTemplate, args.SpawnLocation) end)
    return r.result
  end
  function w:newTower(props)
    local t = s:new_obj("DunDefTower", s.copy(props or { Health = 500, UpgradeLevel = 1, Location = v3(200, 0, 0), TowerUnitCost = 4 }),
      { path = "TheWorld.Tower_" .. (#w.towers + 1), funcs = { GetCostToUpgradeTower = function() return 100 end } })
    w.towers[#w.towers + 1] = t
    s:fire("DunDefTower.PostBeginPlay", t, {})
    return t
  end
  -- damage with the hooks: Class.TakeDamage(DamageAmount, EventInstigator, DamageCauser); the original lowers Health and fires Died at 0
  function w:damage(target, amount, instigatorPC, causer)
    -- the function belongs to the base class (DunDefEnemy for every enemy kind); hero classes have their own (DunDefPlayer, DunDefPlayer_Summoner)
    local cls = s.isAClass(target._class, "DunDefEnemy") and "DunDefEnemy" or target._class
    return s:fire(cls .. ".TakeDamage", target, { DamageAmount = amount, EventInstigator = instigatorPC, DamageCauser = causer, Killer = instigatorPC }, function(self, args)
      self.props.Health = (self.props.Health or 0) - (args.DamageAmount or 0)
      if self.props.Health <= 0 then s:fire(cls .. ".Died", self, { Killer = args.EventInstigator, EventInstigator = args.EventInstigator, DamageCauser = args.DamageCauser }) end
    end)
  end
  function w:killEnemy(e, killerPC)
    e.props.Health = 0
    w.main.props.NumberOfLivingEnemies = math.max(0, (w.main.props.NumberOfLivingEnemies or 1) - 1)
    return s:fire("DunDefEnemy.Died", e, { Killer = killerPC or w.pc, EventInstigator = killerPC or w.pc })
  end
  -- a new level: the game resets everything and tells the mods (GameReplicationInfo.PostBeginPlay)
  function w:newLevel()
    w.gri.props.WaveNumber = 1; w.gri.props.IsInCombatPhase = false
    w.main.props.GlobalEnemyHealthMultiplier = 1.0; w.main.props.GlobalEnemyDamageMultiplier = 1.0
    for _, e in ipairs(w.enemies) do e:destroy() end
    w.enemies = {}
    w.main.props.NumberOfLivingEnemies = 0
    return s:fire("DunDefGameReplicationInfo.PostBeginPlay", w.gri, {})
  end
  function w:beginWave(n)
    if n then w.gri.props.WaveNumber = n end
    w.gri.props.IsInCombatPhase = true
    return s:fire("DunDefGameReplicationInfo.BeganCombatPhase", w.gri, { theWaveNumber = w.gri.props.WaveNumber })
  end
  function w:endWave()
    w.gri.props.IsInCombatPhase = false
    local r = s:fire("DunDefGameReplicationInfo.EndedCombatPhase", w.gri, {})
    s:fire("DunDefGameReplicationInfo.AwardWaveCompletion", w.gri, { theWaveNumber = w.gri.props.WaveNumber })
    return r
  end
  -- a full wave: begin, spawn `count` enemies of `kind`, kill them all, end (the wave number is then increased)
  function w:playWave(count, kind)
    w:beginWave()
    local list = {}
    for i = 1, count or 3 do list[i] = w:spawnEnemy(kind or "Goblin") end
    s:advance(1, { render = false })
    for _, e in ipairs(list) do w:killEnemy(e) end
    w:endWave()
    w.gri.props.WaveNumber = w.gri.props.WaveNumber + 1
    return list
  end
  function w:dropItem(props)
    local item = s:new_obj("Equipment", props or { UserEquipmentName = "Test Sword", EquipmentName = "Sword", Level = 10, MaxEquipmentLevel = 50, bIsLocked = false }, { path = "TheWorld.Item_" .. (#w.drops + 1) })
    local d = s:new_obj("DunDefDroppedEquipment", { MyEquipmentObject = item, Location = v3(50, 50, 0) }, { path = "TheWorld.Drop_" .. (#w.drops + 1), funcs = { Server_Activate = function() end } })
    w.drops[#w.drops + 1] = d
    s:fire("DunDefDroppedEquipment.PostBeginPlay", d, {})
    return d, item
  end
  function w:pressKey(key, event)  -- Console.InputKey hook: returns true if a mod blocked it
    local r = s:fire("Console.InputKey", w.console, { Key = key, Event = event or 0 })
    return r.blocked
  end
  s.startTime = s.startTime or s.now
  return w
end

return W
