# Recipes

Mods by goal. Each recipe says which hooks and functions to use, shows the core of it, names the traps, and points at a complete, tested file in the [Cookbook](cookbook.md). Read the [Mod author guide](mod-author-guide.md) first for the rules every mod follows (register at the top of the file, tiny callbacks, settings read inside callbacks, host and client).

> **What "tested" means here.** The cookbook files run in a stub of the loader under Lua 5.4 (every hook, command, timer, menu page and hotkey is called; see [how the examples are tested](api-forge.md)), and the property, hook and function names they use are ones the bundled mods use in the real game. They were **not** each played in the real game. Where a recipe changes something in the game, try it in a quiet level first.

## HUD widget: draw something on the screen

Draw in `DunDefViewportClient.PostRender`, after the game drew the frame, on the canvas of that call, and nowhere else.

```lua
local WHITE = { r = 1, g = 1, b = 1, a = 1 }
forge.after("DunDefViewportClient.PostRender", function(call)
  local cv = call:get("Canvas")
  if not cv then return end
  local sc = forge.call(cv, "GetNudgedScaleTo768", 0.5) or 1   -- screen size scale: the game is laid out for 768 rows
  forge.call(cv, "SetDrawColor", 255, 230, 140, 255)
  forge.call(cv, "SetPos", 20 * sc, 20 * sc)
  forge.call(cv, "DrawTextShadowed", "Hello", false, sc * 0.8, sc * 0.8, false, false, WHITE, -1, -1, -1, -1)
end)
```

* The set of canvas functions the bundled mods use: `SetDrawColor(r, g, b, a)` (0 to 255), `SetPos(x, y)`, `DrawTextShadowed(text, ...)` and `DrawTile(texture, w, h, ...)` (the canvas has a `DefaultTexture` property for plain rectangles). `forge.callx(cv, "TextSize", text, 0, 0)` measures text (`Structs=1`).
* Compute numbers **outside** the draw callback (a timer or event) and only format them inside; look objects up once (`forge.all` is milliseconds). Draw a few dozen primitives at most.
* Do not draw while the menu is open unless you want to: `if ForgeMenu and ForgeMenu.isOpen() then return end`. Use `ForgeMenu.theme()` to match the menu's colours.
* The HUD runs on every player's game: it only changes your own screen, so it is safe in multiplayer.

Complete: [Wave counter on the screen](cookbook.md#wave-counter-on-the-screen) (`cookbook/wave-banner-hud.lua`). More: [On-screen play timer](cookbook.md#on-screen-play-timer) (`cookbook/playtime-hud.lua`); [Kill counter](cookbook.md#kill-counter) (`cookbook/kill-counter.lua`); [What the mods cost, on the screen](cookbook.md#what-the-mods-cost-on-the-screen) (`cookbook/mod-cost-hud.lua`); [Everybody in the game](cookbook.md#everybody-in-the-game) (`cookbook/team-roster.lua`).

## Wave modifier: make the waves harder (or easier)

The levers are values on the `Main` object (`GlobalEnemyHealthMultiplier`, `GlobalEnemyDamageMultiplier`), the wave hooks, and what the spawner creates.

```lua
forge.after("DunDefGameReplicationInfo.BeganCombatPhase", function(call)
  local wave = call:self():get("WaveNumber")
  if ForgeMult then ForgeMult.set("mymod", "GlobalEnemyHealthMultiplier", 1 + wave * 0.1) end
end)
forge.after("DunDefGameReplicationInfo.EndedCombatPhase", function() if ForgeMult then ForgeMult.clear("mymod") end end)
```

* **Use `ForgeMult`** for multipliers, so two mods do not overwrite each other and the original value comes back exactly. Without it, remember the original value (`base = base or main:get(prop)`) and write `base * factor`.
* `Main.WaveSpawnerCreateEnemy` (argument `EnemyTemplate`) lets you swap what spawns; `DunDefEnemy.PostBeginPlay` lets you change one enemy after it spawned (health and `DrawScale` after a 0.25 s timer: the game sets health a moment later); `Main.SetFinalWaveNumber` (argument `theFinalWaveNumber`) changes the number of waves.
* **Host only.** A client changing `Main` changes nothing for the others: start with `ForgeNet.hostOnly`.
* A new level has a new `Main`: clear your state on `DunDefGameReplicationInfo.PostBeginPlay`.
* For whole scripted waves use the wave scripts (`waves.lua`, [Wave scripts](guide-waves.md)) instead of writing the spawner yourself.

Complete: [Stronger enemies as the waves go on](cookbook.md#stronger-enemies-as-the-waves-go-on) (`cookbook/wave-modifier.lua`). More: [Change the number of waves](cookbook.md#change-the-number-of-waves) (`cookbook/final-wave.lua`); [Scale the health of new enemies](cookbook.md#scale-the-health-of-new-enemies) (`cookbook/enemy-health-scale.lua`); [Big and small enemies](cookbook.md#big-and-small-enemies) (`cookbook/big-enemies.lua`); [Replace one enemy type with another](cookbook.md#replace-one-enemy-type-with-another) (`cookbook/swap-enemies.lua`); [Enemy health and damage multipliers](cookbook.md#enemy-health-and-damage-multipliers) (`cookbook/enemy-multipliers.lua`); [Share an enemy multiplier with other mods](cookbook.md#share-an-enemy-multiplier-with-other-mods) (`cookbook/shared-multiplier.lua`).

## Item tweak: change or give items

Items live in the hero's item box (`TheHeroManager`, list `ItemBoxEquipments`, needs `Structs=1` to walk it) and drop as `DunDefDroppedEquipment` actors that hold an equipment object in `MyEquipmentObject`.

```lua
forge.after("DunDefDroppedEquipment.PostBeginPlay", function(call)
  local drop = call:self()
  forge.timer(0.5, function()   -- the item is filled in a moment after PostBeginPlay
    local ok, item = pcall(function() return drop:get("MyEquipmentObject") end)
    if ok and item then forge.log(tostring(item:get("EquipmentName"))) end
  end)
end)
```

* **Read the item after a short delay**; its fields are not filled in at `PostBeginPlay`. Keep the drop object (not its path), and guard with `pcall` because the item can be picked up in between.
* To **create** an item: `forge.call(hm, "ServerCreateDroppedEquipment", template, pawn, 0.01, true)` makes a drop from a stock template (`forge.find("DunDefEquipment....")`), then set fields on `drop:get("MyEquipmentObject")` (`UserEquipmentName`, `Level`, `MaxEquipmentLevel`, `WeaponDamageBonus`) and call `Server_Activate`. The result is a normal item that is saved with the hero. A mod that gives items should say so in its header (see the [items tutorial](tutorial-items-art.md)).
* **Locked items stay locked**: check `bIsLocked` before you sell or change something you did not create.
* `forge.call(item, "GetEquipmentRating", ...)`, `GetNameIndex_QualityDescriptor`, `GetEquipmentWorth` are the read functions the loot mods use.

Complete: [Announce item drops](cookbook.md#announce-item-drops) (`cookbook/drop-notice.lua`). More: [Give myself a custom item](cookbook.md#give-myself-a-custom-item) (`cookbook/my-item.lua`); [List the item box (needs Structs=1)](cookbook.md#list-the-item-box-needs-structs1) (`cookbook/item-box-names.lua`); [A larger mana pool from the menu](cookbook.md#a-larger-mana-pool-from-the-menu) (`cookbook/mana-pool.lua`).

## Custom enemy: a boss or a variant

Two routes. **Data**: put a definition file (health, damage, speed, size, look, resistances, phases) in `ForgeMods\bosses\<name>.lua`; the `customenemies.lua` mod reads it as data (it is never run), lists it in the menu and spawns it, and wave scripts can name it ([Wave scripts](guide-waves.md), [Perks and run mods](guide-perks-runmods.md)). **Code**: spawn a stock enemy yourself and change it.

```lua
forge.command("foe", function(args)
  if ForgeNet and not ForgeNet.hostOnly("foe") then return end
  if not CustomEnemies then forge.log("customenemies.lua is not installed") return end
  local made, why = CustomEnemies.spawn((args or ""):match("%S+") or "brute", 1)   -- how many, or 0 and the reason
  forge.log(made > 0 and "spawned" or ("nothing spawned: " .. tostring(why)))
end)
```

* `CustomEnemies.spawn` is **host only** and puts the enemy in front of your hero; `CustomEnemies.onEvent(fn)` tells you about `"spawn"`, `"phase"` and `"died"`.
* Writing definition files from a mod: `ForgeDefs.write("bosses", "name", table)` (lower case names, up to 256 KB). `ForgeDefs.parse` reads text as data and refuses anything that calls a function.
* Without the helper: `forge.find("DunDefArchetypes.EnemyOrc")` is a template and `forge.call(pawn, "Spawn", arch:get("Class"), nil, nil, location, rotation, arch, true)` creates one (see the spawn example); change its `Health`, `HealthMax` and `DrawScale` after the 0.25 s delay.
* Enemies share their path: tell them apart by `obj:id()`, and clear your table on a new level.

Complete: [Spawn a custom enemy](cookbook.md#spawn-a-custom-enemy) (`cookbook/custom-enemy.lua`). More: [Spawn enemies in front of you](cookbook.md#spawn-enemies-in-front-of-you) (`cookbook/spawn-enemies.lua`); [Read and write a data file safely](cookbook.md#read-and-write-a-data-file-safely) (`cookbook/data-files.lua`); [Load a wave script by name](cookbook.md#load-a-wave-script-by-name) (`cookbook/wave-script-loader.lua`).

## Menu page and settings

Prefer **settings** for options: declare them, and the menu, the tool's Settings page and `settings.ini` all work without more code. Add a **page** only for actions and displays.

```lua
forge.settings.declare("mymod", {
  enabled = { type = "bool", default = true, label = "Enabled" },
  amount  = { type = "int", default = 3, min = 1, max = 10, label = "Amount" },
}, { label = "My mod" })

local function onForgeMenu(fn)
  if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end
end
onForgeMenu(function()
  ForgeMenu.page("My mod", function()
    return { { label = function() return "Amount: " .. forge.settings.get("mymod", "amount") end,
               left = function() forge.settings.nudge("mymod", "amount", -1) end,
               right = function() forge.settings.nudge("mymod", "amount", 1) end } }
  end)
end)
```

* Row `label` **must be a function** (the page is drawn every frame); `enter`, `left`, `right` and `hint` are optional. `ForgeMenu.flash("text")` shows a message.
* Read settings in the callbacks (`forge.settings.get`), never copy them at load.
* A page can set `{ group = "Tools", info = "..." }` as its third argument to appear on the More page.

Complete: [A page in the Forge menu](cookbook.md#a-page-in-the-forge-menu) (`cookbook/menu-page.lua`). More: [Menu page with a group, a theme colour and a jump](cookbook.md#menu-page-with-a-group-a-theme-colour-and-a-jump) (`cookbook/menu-tour.lua`); [Read and change any mod's settings](cookbook.md#read-and-change-any-mods-settings) (`cookbook/settings-tour.lua`); [Watch settings change](cookbook.md#watch-settings-change) (`cookbook/settings-watch.lua`); [Tough hero (damage taken, with settings)](cookbook.md#tough-hero-damage-taken-with-settings) (`cookbook/tough-hero.lua`); [Run speed that is remembered](cookbook.md#run-speed-that-is-remembered) (`cookbook/speed-setting.lua`).

## Keybind: a hotkey the player can change

```lua
forge.timer(0.1, function()   -- forgekeys.lua may load after this file
  if ForgeKeys then
    ForgeKeys.register("my_action", { label = "My action", default = "F8", action = function() return "done" end })
  end
end)
```

* The player rebinds it on the **Key bindings** page (Enter on the row, press the key; Escape cancels, Delete unbinds). `action` may return text to flash; **`return false` when you did not use the key** so the game gets it.
* The key press is swallowed (press, repeats and release) unless the player switched that off. Modifier keys are not part of a binding. A game key (WASD, hotbar) is allowed but shown as a conflict.
* Raw keys: hook `Console.InputKey`, read `Key` (`"F7"`, `"LeftMouseButton"`) and `Event` (0 pressed, 1 released, 2 repeat) and use **`call:block(true)`** to swallow it; block the press, repeats and release of a key you take, and nothing while your UI is closed.
* The unused game commands `ControlEmulatorPlayer1` to `4` (F2 to F5) can be hooked and blocked as spare keys.

Complete: [A hotkey the player can rebind](cookbook.md#a-hotkey-the-player-can-rebind) (`cookbook/hotkey.lua`). More: [Swallow a key press](cookbook.md#swallow-a-key-press) (`cookbook/swallow-key.lua`); [Refill mana with F5](cookbook.md#refill-mana-with-f5) (`cookbook/mana-refill-key.lua`).

## Host-only command

```lua
forge.command("skipbuild", function()
  if ForgeNet and not ForgeNet.hostOnly("skipbuild") then return end   -- logs why and stops on a client
  local pc = ForgeNet and ForgeNet.localPC() or forge.all("DunDefPlayerController")[1]
  if not pc then forge.log("not in a level") return end
  forge.call(pc, "ServerWantToSkipBuildPhase", true)
end)
```

* Everything that **spawns, gives, changes waves or the difficulty** belongs here. Single player counts as host (`ForgeNet.isHost()` is true).
* A command should say what it did in the log and what it refused. Check arguments with `tonumber` and `match`; the test runs commands with empty text, numbers, words and addresses.
* More than one host-only feature in a mod? Test `ForgeNet.mode()` once per command, not per frame.
* Players can type chat commands too: `hostpanel.lua` reads `!help`, `!ready`, `!yes`, `!no`, `!vote`, `!score`, `!mvp` from the chat on the host ([host tools example](cookbook.md#host-tools-chat-difficulty-and-a-vote)).

Complete: [A command that only the host may use](cookbook.md#a-command-that-only-the-host-may-use) (`cookbook/host-only-command.lua`). More: [Single player, host or client](cookbook.md#single-player-host-or-client) (`cookbook/net-status.lua`); [Host tools: chat, difficulty and a vote](cookbook.md#host-tools-chat-difficulty-and-a-vote) (`cookbook/host-chat-tools.lua`); [Spawn a custom enemy](cookbook.md#spawn-a-custom-enemy) (`cookbook/custom-enemy.lua`); [Host, leave and bridge files](cookbook.md#host-leave-and-bridge-files) (`cookbook/host-and-leave.lua`).

## Persistent data

* **Settings** (`forge.settings`) for things the player chooses.
* **`forge.store("key", table)`** for things your mod learns: counters, best scores, lists of names. Up to 256 KB, numbers, text, booleans and tables of them.
* **`forge.recall("key", default)`** at load gives the saved table back; **change it and store it again when something happened**, not every frame.

```lua
local data = forge.recall("progress", { starts = 0, best = 0 })
data.starts = data.starts + 1
forge.store("progress", data)
forge.after("DunDefEnemy.Died", function() data.kills = (data.kills or 0) + 1 end)
forge.after("Main.ShowGameOver", function() forge.store("progress", data) end)
```

* Data survives a reload, a restart and a game update; it is **per build** (`Win32` and `Win64` each have their own `data` folder) and per mod **file name**.
* Call `store` and `recall` from the top level, hooks and timers: from a console command or a `forge.tick` function the data goes to a differently named file (see [forge.store](api-forge.md#forgestorekey-value)).
* For lists of records (replays, enemy definitions) use `forge.fs` or `ForgeDefs` and name your files with lower case letters, digits and `-` or `_`.
* Never store a game object (a handle dies with its object); store its name, path text or your own numbers.

Complete: [Remember something between games](cookbook.md#remember-something-between-games) (`cookbook/saved-counter.lua`). More: [Count deaths, report the result](cookbook.md#count-deaths-report-the-result) (`cookbook/death-and-victory.lua`); [Copy and delete recorded replays](cookbook.md#copy-and-delete-recorded-replays) (`cookbook/replay-copy.lua`); [Read and write a data file safely](cookbook.md#read-and-write-a-data-file-safely) (`cookbook/data-files.lua`).

## More small mods

Examples: [Log defense upgrades](cookbook.md#log-defense-upgrades) (`cookbook/tower-upgrade-log.lua`); [God mode for your own hero](cookbook.md#god-mode-for-your-own-hero) (`cookbook/god-mode-self.lua`); [Set maximum mana](cookbook.md#set-maximum-mana) (`cookbook/mana-command.lua`); [Skip story movies (with an allow list)](cookbook.md#skip-story-movies-with-an-allow-list) (`cookbook/skip-some-movies.lua`); [Run game console commands from a mod](cookbook.md#run-game-console-commands-from-a-mod) (`cookbook/console-passthrough.lua`); [Show hero information](cookbook.md#show-hero-information) (`cookbook/hero-info.lua`).

## Where to go next

* A function you do not know: [API: the forge table](api-forge.md), [API: objects, calls and handles](api-handles.md), [API: helper mods](api-mods.md).
* A hook or property name: `forge.describe("ClassName")` in the game ([find names](cookbook.md#find-property-and-function-names)), and [Events and hooks](ref-events.md).
* Sharing: [Mod author guide](mod-author-guide.md#packaging).
