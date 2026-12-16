# Pet / familiar damage attribution, and the other "Defenses" gaps

Status: research from the cooked packages (read-only, decompressed in memory, scratch under `D:\ddlimits\pets`) plus an offline test of the proposed Lua patch.
Nothing was run in the game and nothing in the game folder or in any mod was changed. The proposed change is in
`research/limits/proposed/damagemeter.pets.patch.md` (full patched file and offline harness next to it).

## 1. The short answer

* **A worn pet is not an actor.** Every pet is a `HeroEquipment_Familiar*` object (a plain `UObject`, class chain `HeroEquipment_Familiar* < HeroEquipment < HeroEquipmentNative < Object`)
  that the hero wears like a weapon. Its mesh is a component attached to the hero pawn (`AttachedComponent`, `GetMeshComponent`). There is no pet pawn, no pet controller and
  no pet `Owner`/`Instigator` chain to follow. That is why the earlier session "found no pet actor to inspect" (PROJECT_STATUS line 97).
* **The meter already credits pet damage to the owner.** Both damage paths hand the hero's controller to `TakeDamage` as `EventInstigator` (details in 3). So pets are never in the "Defenses" row; they are
  silently folded into the owner. What is missing is a way to tell pet damage apart, and **summoned allies** (a different thing, see 4) which are currently *dropped*.
* **Telling a pet hit apart is possible without any actor.** Projectile pets set `DunDefProjectile.bIsPetOwned = true` on the projectile (the game's own `DunDefEnemy.TakeDamage` reads that flag
  through its `WhatHitMe` argument for `bImmuneToPetDamage`). Melee pets call `TakeDamage` from inside `HeroEquipment_Familiar_Melee.UpdateAttackSwing`, so a pre/post hook pair on that function brackets the hit.
* The proposed patch adds a `pets` setting (`fold` default, `split` = an own `Name (pet)` row, `off`), a "Pets" column, pet fields in `DamageMeter.snapshot()` rows (still one row per player, so pvpscore / hostpanel /
  spectate / dashboard are untouched), pet kills, and credit for summoned-ally damage. It passes the offline harness (17 checks); the original file fails 10 of them.

## 2. The classes (package `UDKGame.upk`, CDT additions in `Startup_INT.upk`)

Base game (`UDKGame.upk`):

| class | parent | what it does |
|---|---|---|
| `HeroEquipment_Familiar` | `HeroEquipment` | base: `AddedToHero`, `RemovedFromHero`, `TickedByPawn` (called every tick by the wearing pawn), `AttachedComponent` (creates the mesh component), `DoFamiliarAbilities`, `NotifyEquipment_PawnTookDamage`, `GetPetHealingAmount` |
| `HeroEquipment_Familiar_WithProjectileAI` | `_Familiar` | shoots: `UpdateAI`, `GetBestTarget`, `ShootProjectile`, `GetProjectileDamage`, `UpdateDelayedShots`, `OnDunDefProjectileImpacted`, `ProjectileTemplate(s)` |
| `HeroEquipment_Familiar_Melee` | `_WithProjectileAI` | swings: `UpdateAI`, `UpdateAttackSwing` (the damage), `AddToSwingHurtList`, `isEnemyInRange`; can also shoot (`AlsoShootProjectileAnimation`) |
| `HeroEquipment_Familiar_TADPS` | `_WithProjectileAI` | DPS-display familiar (no damage of its own found) |
| `HeroEquipment_Familiar_PlayerHealer`, `_TowerHealer` | `_Familiar` | heal (no enemy damage) |
| `HeroEquipment_Familiar_PawnBooster`, `_TowerBooster` | `_Familiar` | boost pawns / towers |
| `HeroEquipment_Familiar_MoneyGiver` | `_Familiar` | gold on damage dealt (`NotifyEquipment_WeaponDidDamage`) |
| `HeroEquipment_Familiar_Buff_Spawner` | `_Familiar` | spawns mana/buff tokens every `SpawnInterval`; no damage |
| `DunDefCagedPet` | | the caged pet in a level (pickup), not a worn pet |

Other relevant hero-side properties: `DunDefPlayer.HeroBonusPetDamageMultiplier`, `PetStackCount`, `bPetStartedSpawningInitialMinion`, `ReducePetDamageOnStance`,
`DunDefPlayerAbility_Apprentice_Overcharge.SetPlayerBonusPetMultiplier`; `DunDefEnemy.bImmuneToPetDamage`; `DunDefProjectile.bIsPetOwned` (reset by `ResetPooledActor`).

Startup_INT (community "CDT" content merged into the game) adds subclasses: `CDT.HeroEquipment_Familiar_SheepPet` (melee), `CDT4.._MiniQueen` (melee + web projectile), `CDT4.._CoreHealer`,
`CDT7.._TowerDamageScaling` and `CDT7.._Melee_TowerScaling` (**Review [E]:** its parent is `CDT7.HeroEquipment_Familiar_TowerDamageScaling` < `HeroEquipment_Familiar`, NOT `_Melee`; it has its **own** `UpdateAttackSwing`, 987 bytes, so a hook that matches on `HeroEquipment_Familiar_Melee` can never see it), `CDT8.._AoeBuffer` (guardians, apply `BuffTemplates`), `CDT8.._SummonAllies` (melee that summons a minion, see 4).

Archetypes (the item templates): the 16 base ones are `DunDefEquipment_Familiars.Equipment_Familiar_*`:
projectile = Destructoid, Hamster, Hamster_Slappy, Dragon, Griffon, Hawk, JamBot, Serpent; melee = Giraffe, Chicken, Chicken_Mega, Robot, Tiger2; Fairy = PlayerHealer; Imp = TowerHealer; Genie = MoneyGiver.
Startup_INT also holds about 200 more familiar archetypes (`DunDef_CDT_*`, `BossPets.*`, `CDT_*` ...). **Review correction [E]** (the first draft said "about 70: ~55 Melee, 12 WithProjectileAI"): counting archetype objects of the `HeroEquipment_Familiar*` classes in `Startup_INT.upk` (no `Default__` objects) gives 220 in total, including the 16 base ones: `Melee` 86, `WithProjectileAI` 76, `TowerBooster` 21, `PlayerHealer` 11, `PawnBooster` 7, `Melee_TowerScaling` 3, 2 each of `AoeBuffer`, `CoreHealer`, `MiniQueen`, `SheepPet`, `Buff_Spawner`, `TowerHealer`, and 1 each of `SummonAllies`, `TowerDamageScaling`, `MoneyGiver`, `TADPS`. Examples: `DunDef_CDT_Update7.SnowmanPet`, `FamGuardians.Equipment_Animus_Base`. Almost all damaging pets are still plain `_Melee` or `_WithProjectileAI`.

## 3. How a pet deals damage (from the function bytecode)

All of the following was read from the compiled bytecode (`research/limits/proposed/pets-tools/`: object references and virtual-function names inside each function export; not a full decompiler, so argument order of calls
is inferred from the neighbouring tokens).

**Projectile pets** (`WithProjectileAI.ShootProjectile`, 2278 bytes): `myPlayer = the hero pawn; SpawnedProjectile = myPlayer.Spawn(projectileArch.Class, myPlayer, , loc, rot, projectileArch)`, then sets
`ProjDamage`, `ProjectileSpeed`, `AdditionalDamage*`, the impact delegate, `OtherActorToIgnore`, the scale-with-hero-damage fields and finally **`SpawnedProjectile.bIsPetOwned = true`** (offsets 1344/1351).
The projectile is a normal pooled `DunDefProjectile`. When it hits, `DunDefProjectile.ProcessTouch` / `HurtRadius` / `DunDefProjHurtRadius` call `TakeDamage` with `Instigator.GetTrueController()` as the
instigator controller. The measured in-game values (PROJECT_STATUS line 97) agree: instigator = the hero's controller, causer = the hero's pawn. The projectile arrives as the **extra `WhatHitMe` argument** that
DunDef's `TakeDamage` has after `DamageCauser` (`DunDefEnemy.TakeDamage` params: `DamageAmount, EventInstigator, HitLocation, Momentum, DamageType, HitInfo, DamageCauser, WhatHitMe`).
`DunDefEnemy.TakeDamage` itself does `if Cast<DunDefProjectile>(WhatHitMe).bIsPetOwned && bImmuneToPetDamage ...` (bytes 1862-1905) and `DunDefPlayer.TakeDamage` / `DunDefDamageableTarget.TakeDamage` read the same flag.
Radius (splash) hits go through the native `TakeRadiusDamage`; there the causer is probably the projectile itself, which is why the patch also tests `DamageCauser`.

**Melee pets** (`Familiar_Melee.UpdateAttackSwing`, 2216 bytes (review: the first draft said ~2.6 KB)): `OwnerPlayer` = the hero pawn; every enemy in the swing sphere (`OverlappingActors`, `MeleeHitRadius`) gets
`Traced.TakeDamage(Damage, OwnerPlayer.Controller, loc, momentum, MeleeDamageType, ...)` (the controller expression at byte 488 is `Engine.Pawn.Controller` of `OwnerPlayer`). Damage is scaled by
`ScaleMeleeDamageForHero`, nightmare multipliers and `EquipmentHero` stat modifiers. The `DamageCauser` / `WhatHitMe` arguments could not be decoded; the patch does not rely on them. It also adds mana
(`bAddManaForDamage`), heals the owner (`bDoMeleeHealing`) and applies `BuffsToApplyOnMeleeHit`.

Because `ProcessInternal` is hooked, a hook on `UpdateAttackSwing` fires for the nested `TakeDamage` calls too (the loader hooks every script function; hooks match by the function's OWNING class, so a hook on
`HeroEquipment_Familiar_Melee.UpdateAttackSwing` would NOT fire for the CDT7 override; a bare-name hook does).

## 4. Summoned allies (a different mechanism, currently invisible)

`CDT8.HeroEquipment_Familiar_SummonAllies` (a `Melee` familiar) and the Summoner hero (`DunDefPlayer_Summoner`, `DunDefPlayerAbility_SummonCommand`) create a `DunDefSpecial.DunDefTower_SummonEnemy` tower
(`SpawnMinion` sets `tower.CreatorHero = playerHero`). The tower spawns a real enemy pawn (`SpawnMyEnemy`: `myEnemyReference`, `myEnemyControllerReference`, `bIsMinion = true`, `TargetingTeam` set to the players' team). That pawn
attacks with the normal enemy AI (`DunDef*Controller.MeleeAttacking.DoMeleeSwingTrace` ...), so `EventInstigator` = the ally's AI controller and `DamageCauser` = the ally pawn. Both are enemy classes
(`DifficultyHealthMultiplier` exists), so today `attribute()` returns nil ("enemies hurting each other") and **the damage is not counted at all**. The patch remembers the tower per ally and credits `CreatorHero`'s owner (as pet damage).
Related unverified detail: damage done TO an ally (it is also a `DunDefEnemy`, property `IsPlayerAlly`) goes through the same hook and is counted if the attacker is a player's tower or trap; see 7.

## 5. What the damage meter sees now (`damagemeter.lua`)

* Hook: `forge.hook/after("DunDefEnemy.TakeDamage")` (exact class: subclasses that override `TakeDamage` all call `Super`, checked: Boss, Kobold, Skeleton, PhoenixMiniV2, GoblinMech->Boss, PhoenixV3->Boss, Djinn, GoblinCopter, SpiderQueen, Kraken, GenieBoss; so they still pass through the hooked function).
* `attribute(inst, causer)`: `resolve(inst)`; else `resolve(causer)`; a controller -> its key by player name; a hero pawn -> its controller; anything else -> first of `Instigator`, `Owner`, `InstigatorController` that resolves (depth 2).
  A pet hit has `inst` = the hero controller, so it resolves on the first step: **pet damage = owner damage, indistinguishable**.
* Nothing is written for pets in the data; kills come from `DunDefEnemy.Died` (`Killer` = the same controller, fallback `lastHitBy`).
* One real ordering fact the old code does not account for: `Died` runs inside `TakeDamage`, so the after-hook (where `lastHitBy` is written) runs AFTER `Died`. For a one-shot kill `lastHitBy` is not set yet; `Killer` covers it.

## 6. The change (summary; exact text in the patch file)

1. Settings `pets` (fold / split / off) and `col_pet`.
2. Stats get `pdmg`, `pkills`, `pmax`, `omax`; players get `pdps`; log entries carry a pet flag (hits of different kind are not coalesced).
3. `DunDefEnemy.TakeDamage` PRE hook computes `hitPet` = (inside a melee `UpdateAttackSwing`) or (`WhatHitMe` / `DamageCauser` is a projectile with `bIsPetOwned`) or (attacker is a summoned ally), stores it for the after-hook
   AND in `lastPet[enemyId]` (so `Died` of a killing blow sees it).
4. After hook: `addTo(p, "dmg", amount, pet)`, `logHit(..., pet)`; `Died`: `addTo(..., "kills", nil, pet)`.
5. `sortedPlayers(sc, split)` builds `Name` and `Name (pet)` rows when `pets = split`; `snapshot(scope, true)` returns them, plain `snapshot()` stays one row per player with extra fields.
6. `forge.after("DunDefTower_SummonEnemy.SpawnMyEnemy")` records ally -> tower; the owner is `tower.CreatorHero`, read at hit time.
7. `resolve()` also tries `CreatorHero` and `MyCreator`.

Verified offline only: syntax, the 17 harness checks (hero hit not flagged, projectile pet, melee pet, pet one-shot kill, hero kill, ownerless tower still "Defenses", summoned ally credited, enemy vs enemy still ignored,
`pets=off` unchanged, swing flag cleared, wave summary fields, split rows sum to the folded row, overlay draw with all columns in split mode). These use fake objects built from the findings above, so they prove the logic, not the game's real values.

## 7. Other "Defenses" attribution gaps (completeness)

Every tower, trap, aura, bolt and ability found calls `TakeDamage` with `Instigator.GetTrueController()` (or `Pawn.Controller`) as the instigator and `Instigator` (the owner's pawn) as the causer, so they are credited to the owner as long as that
controller exists. Checked by the instigator expression in the bytecode:

* Towers: `Tower_AuraDeathlyHallows.TimedEffect(DT)`, `BlockadeShooter.DoMelee`, `BouncyBlockade.DoBounce`, `SpikyBlockade.DoSpikyDamage`, `SliceNDice.UpdateAI` / `Suction`, `ChainLightning.Attacking.UpdateAttackDamage` (the bolt),
  projectile towers through `DunDefProjectile*` (`Bouncing`, `Harpoon`, `BowlingBolt`, `Homing*` `ProcessTouch`, `HurtRadius`), `DunDefGasCloud.EffectTimer/HurtRadius` (gas trap), `DunDefManaBomb`, `DunDefPlayerClone.DealDamageToHurtList`,
  `DunDefPlayerAbility_DetonateTraps.OnActivate`, `DunDefWeapon_*` (hero weapons). CDT/special: `DunDefTower_TripWire.DoTracing`, `DunDefEmitterDamage/RadialForce/Shockwave`, `DunDefPurifyingBomb`, `DunDefPlayerAbility_WhirlWind/WheeloFortuna/StanceLightning/SlamDash/ManaCharge`.
* Buff damage: `DunDefBuff_Damage/DamageRing/DamageBeam/ExplosionDamage/Curse/Harbinger/OnHit` use `BuffNativeObject.Instigator` / `Owner`. Credited to whoever applied the buff; cannot be told from the hero's own damage.

Real gaps (all untested in the game):

1. **Owner has no controller at the moment of the hit** (hero dead / waiting to respawn, or left): `Instigator.GetTrueController()` is None, so `EventInstigator` is nil; `resolve(causer)` falls through `Instigator`
   (pawn with no controller, nothing cached after the per-wave cache reset) -> `Owner` -> `InstigatorController`. `DunDefTower.InstigatorController` exists (used by `SummonEnemy.SetUpEnemyValues`), so it probably still resolves; if the game does not set it
   the damage lands in "Defenses". Test: kill the owner while its towers keep fighting.
2. **Ownerless sources count as "Defenses"**: `attribute(nil, nil)` (kismet `KillAllEnemies`, `DunDefDemonElectricPylon.SuperCharged.Tick`, `DunDef_DamagingInterpActor`, falling, `DunDefEnemy.EnemyExpired`) falls to the `count_defenses` branch,
   so map hazards and script kills are labelled "Defenses". Suggestion (not in the patch): if BOTH instigator and causer are nil, count under a separate "Environment" key or ignore it.
3. **Damage to enemies that bypasses `DunDefEnemy.TakeDamage`**: `KrakenTentacle.TakeDamage` calls `Engine.Actor.TakeDamage` (the tentacles of the Kraken boss), `DemonElectricPylon.TakeDamage` calls `DunDefDamageableTarget.TakeDamage`. Not metered (bosses/objects, minor).
4. **Summoned allies** (4 above): dropped before, fixed in the patch.
5. **Damage dealt TO a player's ally** (a minion is a `DunDefEnemy` with `IsPlayerAlly`): if a player's own tower or trap hits it, the meter counts it as player damage. Cheap fix if it shows up: skip when `call:self():get("IsPlayerAlly")` is true.
6. Pooled projectile flag: `bIsPetOwned` is reset in `ResetPooledActor`; reading it in the after-hook could race with a return to the pool, which is why the patch reads it in the PRE hook.
7. Per-hit cost: `resolve()` now tries 5 properties on a non-player attacker (each missing property is a failed `pcall`); an optional per-class "has property" cache (like `petCapable`) would remove that. Measure with `meter perf` first.

## 8. Game test plan (needs the game; do not run while the QA worker is using it)

Preparation: 64-bit or 32-bit build with the patched file; level with a hero and enemies (any survival map), `meter debug` on (trace lines now also show `whatHitMe` and `[pet]`), setting `pets = split`, `col_pet` on, `meter reset`.

How to spawn a pet: `give DunDefEquipment_Familiars.Equipment_Familiar_<Name>` (cheats.lua; `ServerCreateDroppedEquipment` + `Server_Activate`) then equip it in the pet slot (inventory screen, or the Forge menu item box editor; a worn pet is what PROJECT_STATUS line 48 calls "the worn item").
Confirm it is attached with a Lua probe in the Dev tools console:
`for _, c in ipairs({"HeroEquipment_Familiar_Melee","HeroEquipment_Familiar_WithProjectileAI"}) do for _, e in ipairs(forge.all(c)) do forge.log(c .. " " .. tostring(e) .. " hero=" .. tostring(select(2, pcall(function() return e:get("EquipmentHero") end)))) end end`
(`forge.all` may or may not include subclasses; probe each class name you expect, e.g. `HeroEquipment_Familiar_Melee_TowerScaling`). Alternative signal: `forge.after("HeroEquipment_Familiar.AddedToHero", ...)` logging `call:self()`.

| # | setup | expected |
|---|---|---|
| 1 | no pet; hero shoots an enemy | `[pet]` never in the trace; pet column `-`; no `Name (pet)` row |
| 2 | projectile pet (Hamster or Destructoid); hero idle, no towers, an enemy walks into range | trace shows `whatHitMe DunDefProjectile...` and `[pet]`; `Name (pet)` row grows, owner row stays 0 (this is the 2447-damage case of PROJECT_STATUS). Record the class names of `inst`, `causer`, `whatHitMe`. |
| 3 | melee pet (Giraffe, Tiger2) same way | `[pet]` in the trace for every pet hit; the trace's `whatHitMe` / `causer` values for a melee hit are new information, write them into `research/limits/pets.md` |
| 4 | CDT melee override (a `Melee_TowerScaling` pet) | `[pet]` too (proves the bare-name `UpdateAttackSwing` hook) |
| 5 | hero hits an enemy while the pet is also hitting it | hero hits never flagged; `own + pet = folded total`; no double count in `Team` |
| 6 | pet one-shots an enemy / pet last hit | `pkills` +1 (`snapshot().players[1].petKills`), owner kills total +1 |
| 7 | pet and a Fireball Tower together | tower damage not flagged as pet |
| 8 | `pets = off` | exactly the old numbers; `meter perf` per hit not higher |
| 9 | Summoner hero, or a pet from `SummonAllies` if an archetype of that class exists in a map package | ally hits appear as `Name (pet)`; before the patch `meter debug` shows the line with `-> nil` |
| 10 | owner dies (or leaves) while towers fight | does damage go to the owner's row or "Defenses"? (gap 1) |
| 11 | two heroes (32-bit host + 64-bit client), each with a pet | each pet row follows its own owner; a client's pet damage is only visible where the hit is processed (host) |
| 12 | `meter perf` after a minute of pet fighting | cost per hit stays within the usual few hundredths of a ms |

If test 2 shows `whatHitMe` is nil or not a projectile for pet shots, the flag read (`bIsPetOwned`) can be moved to `forge.hook("DunDefProjectile.OnProjectileImpacted")` or to a hook on `HeroEquipment_Familiar_WithProjectileAI.ShootProjectile` (after) that records
the new projectile id; the structure of the patch (flag written in the pre-hook, consumed in the after-hook and `Died`) does not change.

## 9. Not verified

* Everything about real argument values at run time (`DamageCauser`, `WhatHitMe` for melee and splash hits), that `bIsPetOwned` is still true when the pre-hook reads it, and that the hook on `UpdateAttackSwing` fires in both builds.
* `CreatorHero` / `myEnemyReference` being set when read; whether the `SummonAllies` archetype works as intended. **Review correction [E]:** one exists in `Startup_INT`: `CDT_Familiar_SummonerPet.Equipment_Familiar_SummonerPet` (class `CDT8.HeroEquipment_Familiar_SummonAllies`; the draft said none exists), so test 9 can use `give CDT_Familiar_SummonerPet.Equipment_Familiar_SummonerPet` instead of waiting for a map package.
* **Review [E] re-verified:** the class chain, all listed function names, `DunDefProjectile.bIsPetOwned`, `DunDefEnemy.bImmuneToPetDamage` / `IsPlayerAlly`, `DunDefSpecial.DunDefTower_SummonEnemy` (super `UDKGame.DunDefTower`, with `SpawnMyEnemy`, `SetUpEnemyValues`, `myEnemyReference`, `myEnemyControllerReference`; `CreatorHero` / `InstigatorController` are inherited from `DunDefTower`), the `TakeDamage` parameter list, and the 16 base archetypes. `SpawnMinion` belongs to the `SummonAllies` familiar, not to the tower. The bytecode-level claims (offsets 1344/1351, instigator expressions, `Cast<>` at 1862-1905) were not re-derived.
* Multiplayer: hooks run where the function runs (the host for damage); a client sees no pet hits it did not simulate.

## 10. Method and files

* Scanners (node, read-only, decompress in memory): `research/limits/proposed/pets-tools/` (`fn.js` class chain, `fn2.js` filtered object references of a function, `refs.js` who references a property, `ctx.js` ordered references with the preceding token,
  `names.js` / `near.js` / `who.js` virtual-function-by-name calls and what instigator expressions surround them, `supercall.js` Super calls of every `TakeDamage`, `hexr.js` raw bytes). They are heuristics over the bytecode (object references appear as 4-byte package indexes behind opcode bytes), good enough to
  read property access and call targets, not argument order of a call.
* Scratch (not part of the repo): `D:\ddlimits\pets\` (export lists of `UDKGame.upk` and `Startup_INT.upk`, working copy of the patch).
* Packages used: `UDKGame.upk` (classes), `Startup_INT.upk` (CDT classes and archetypes). Read with `server/upk.js`.

## 10. In-game results (64-bit, 2026-12-15; patch applied to `damagemeter.lua` in both builds)

Setup that finally gave a working pet: **a pet only works when the hero meets its level requirement.** A level 10 hero wearing a Giraffe (needs level 14, the Builds page health check warns "needs level 14, Aliz is level 10", rule I7) had the pet attached and visible but its AI never targeted anything (`BestTargetRef` nil, `DoFamiliarAbilities` false). Three heroes made with the Builds page API (levels 30 to 40, each with a worn weapon, four armour pieces and a pet) were loaded by the game; the pet then fought at once.
Spawning route used (for the L10 hero): `give <template>`, then `hero:AddEquipment(item, true, 0)` on `TheHeroManager.LocalLoadedHeroes[i]` and a level reload (attach at spawn).

| test (plan section 8) | result |
|---|---|
| 2 projectile pet (Destructoid, Apprentice L35), hero idle, no towers | **pass**: every pet hit logged `instigator = DunDefPlayerController`, `causer = DunDefPlayer`, **`whatHitMe = HeroEquipment_Familiar_WithProjectileAI` (the pet equipment object itself, not a DunDefProjectile)**; flagged `[pet]`; wave scope after 5 pet kills: 425 damage = 425 pet, `ForgeM (pet)` row (split mode), owner row 0, `petKills` 4 |
| 3 melee pet (Tiger2, Squire L40) | **pass**: `whatHitMe = HeroEquipment_Familiar_Melee`, 2 damage per hit, flagged |
| 1 / 5 hero hit while pet is active (forced `TakeDamage`, `WhatHitMe` nil) | **pass**: not flagged; own row 3 damage, pet row separate; folded snapshot = own + pet |
| 7 pet + trap (Spiky Blockade built through the build ability) | **pass**: tower damage 173 on the owner row (not pet), pet 168 on the pet row, folded 341 = `meter` line "341 ... [pets 168 dmg 0 kills]" |
| 6 pet kill | **pass**: `pkills` and total kills both counted |
| 8 `pets` modes | the stored numbers are the same in all three; `split` / `fold` change only the rows (`snapshot(scope, true)` returns split rows, `snapshot()` one row with `pet` fields) |
| 12 cost | `meter perf`: 101 hits, 0.111 ms per hit |
| 4 CDT `Melee_TowerScaling`, 9 summoned allies, 10 owner dies, 11 two heroes in multiplayer | **not tested** |

Findings: (1) every pet hit was flagged, but I did not separate WHICH branch of `isPetHit` fired: for the melee pet it is the swing bracket, for the projectile pet `WhatHitMe` was the pet equipment object (not a `DunDefProjectile`) so either `bIsPetOwned` reads true on that object or the flag came from the other test; a hook that checks `WhatHitMe` class name `HeroEquipment_Familiar*` would be a more direct test and is not in the patch; (2) `instigator`/`causer` are the hero's controller / pawn as predicted; (3) the split row name is cut to 6 characters plus " (pet)" to fit the overlay (a 9 letter hero shows "ForgeM (pet)"); (4) hero import: the game loaded all four heroes of the test save with the right worn items (`HeroEquipments` 6 each: weapon, 4 armour pieces, pet) and wrote the save back without losing them.
