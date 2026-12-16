# Events and hooks

A mod reacts to the game by **hooking** one of the game's script functions, or by subscribing to the higher-level **run events** that the bundled `forgeprogress.lua` provides. This page lists the hooks that bundled, game-tested mods use, so you can start from names that are known to work. For the mechanics (arguments, blocking, errors) see [Writing Lua mods](lua-api.md).

> **Note.** Only functions that are written in the game's own script can be hooked (about 7,000); native engine functions cannot. A name that does not exist is simply never called. To look for names use `forge.describe("ClassName")`, which returns lines such as `fn Class.Name(...)`, and check the argument names it gives before you call `call:get`.

## How a hook looks

```lua
-- before the game runs the function: you may change the arguments or block it
forge.hook("DunDefPlayer.TakeDamage", function(call)
  call:set("DamageAmount", 0)
end)

-- after it ran
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function(call)
  forge.log("a wave ended")
end)
```

* `Class.Function` hooks that function on that class; `Function` alone hooks every class that has it.
* `call:get("Arg")` and `call:set("Arg", value)` use the **argument names** of the game function. `call:self()` is the object the function runs on, `call:name()` is `Class.Function`.
* `call:block()` stops the original function; `call:block(true)` also makes it return true, which is what keys need (see below).
* Register hooks while the file loads, not later.

## Hooks used by the bundled mods

| Hook | When it runs | Used for |
|---|---|---|
| `DunDefGameReplicationInfo.BeganCombatPhase` | a combat phase (a wave) begins | wave timers, chaos waves, boss events, wave scripts |
| `DunDefGameReplicationInfo.EndedCombatPhase` | a combat phase ends | clearing a wave's modifiers, wave results |
| `DunDefGameReplicationInfo.PostBeginPlay` | a new level has been set up | resetting your mod's state per level |
| `DunDefPlayer.TakeDamage` and `DunDefPlayer_Summoner.TakeDamage` | a hero takes damage; argument `DamageAmount` (also `EventInstigator`, `DamageCauser`) | god mode, damage scaling. The Summoner has its own function |
| `DunDefEnemy.TakeDamage` | an enemy takes damage | damage meter, perks |
| `DunDefEnemy.Died` | an enemy dies (it runs inside `TakeDamage`, before an after-hook of `TakeDamage`) | kill counters |
| `DunDefEnemy.PostBeginPlay` | an enemy has spawned | per-enemy changes such as health or size |
| `Main.WaveSpawnerCreateEnemy` | the game creates a wave enemy; argument `EnemyTemplate` | swapping enemy types |
| `Main.ModifyEnemyWaveEntries` | the game sets up a wave's spawner tables | wave scripts |
| `Main.SetFinalWaveNumber` | the final wave number is set; argument `theFinalWaveNumber` | endless mode, shorter levels |
| `DunDefViewportClient.PostRender` | every frame, after the game drew; argument `Canvas` | HUD overlays (draw only here) |
| `Console.InputKey` | every key or mouse button; arguments `Key` and `Event` (0 pressed, 1 released, 2 repeat) | menus and hotkeys. Use `call:block(true)` to swallow the key |
| `PlayMovie` | a video is about to play | skipping the intro videos |
| `DunDefPlayer.SetMyCustomColors` | hero colours are set | letting colours outside the safe range through |
| `QuitToMainMenu`, `WipeKickedPlayers` | the game wants to send a hero back to the menu | stopping that for the colour mod |
| `DunDefPlayerController.ControlEmulatorPlayer1` to `4` | F2 to F5 (unused game commands) | spare hotkeys: hook one and `call:block()` it |

These are the hooks the bundled mods rely on. Other script functions can be hooked too, but nobody has tested them for you: try them with a log line first.

## Run events (`forgeprogress.lua`)

Instead of hooking the game several times, the progression mods share one source of "what is happening in this run".

```lua
Progress.on("wave", function(run, wave)
  forge.log("wave " .. tostring(wave) .. " cleared")
end, "mymod")
```

`Progress.on(event, fn, owner)` subscribes; there is one handler per event and owner name, so a reloaded mod replaces its own handler. Every handler runs under `pcall`, so a failing handler is logged once and never stops the others. A mod that loads **before** `forgeprogress.lua` queues instead:

```lua
ProgressLater = ProgressLater or {}
table.insert(ProgressLater, { "wave", function(run, wave) end, "mymod" })
```

| Event | Arguments | Meaning |
|---|---|---|
| `level` | `run` | a level was loaded |
| `runstart` | `run` | the first combat phase began; the run counts from here |
| `wavestart` | `run, wave` | a combat phase began |
| `wave` | `run, wave` | a wave was cleared |
| `kill` | `run, boss, enemyClass` | an enemy died (`boss` is true for enemies with a boss breakpoint property) |
| `death` | `run` | a hero died |
| `drop` | `run, tier, name, grade` | an item dropped; `tier` is junk, common, uncommon, rare, epic or legendary |
| `tower` | `run` | a defense was built (ones a level places in its first seconds are not counted) |
| `victory`, `gameover` | `run` | the level ended |
| `runend` | `run, reason` | the run ended; `reason` is `victory`, `gameover`, `left` or `reload` |

`Progress.run()` returns the current run table: `tag`, `diff`, `final`, `wave`, `waves`, `kills`, `bosses`, `deaths`, `towers`, `drops` and flags for victory, game over and ended. `Progress.isHost()` and `Progress.emit(name, ...)` exist too. The tracker can be switched off in its settings, which silences every event.

## Settings changes

`forge.settings.onchange("mymod", function(key, new, old, mod) end)` runs when a value changes through `set`, the menu or the Settings page. Use `"*"` as the mod name to hear every mod. See [Settings](ref-settings.md).

## Who is the host?

`ForgeNet.mode()` is 0 for single player, 1 dedicated, 2 hosting and 3 client; `ForgeNet.isHost()`, `isClient()`, `players()` and `isLocalPawn(pawn)` are also there. Wrap changes that only the host should make with `ForgeNet.hostOnly("Name")`, which logs and returns false on a client. The bundled mods apply effects on objects only on the host or in single player, because damage and enemies are decided on the host. See [Multiplayer](multiplayer.md).
