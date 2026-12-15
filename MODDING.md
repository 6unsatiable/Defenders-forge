# Writing Dungeon Defenders mods (Forge)

A mod is one Lua file in `Binaries\Win32\ForgeMods\mods\`. Save the file and it loads within a
second while the game runs. Switch a mod off in `ForgeMods\forge.ini`:

```ini
[Mods]
godmode=0
```

Start the game with `ModTool\Play with Live Editing.bat` (no administrator rights needed). Logs are in
`ForgeMods\forge.log`. In game, the console (F1) has `forge reload` and any command your mods add.

## Hooks: run code when the game runs a function

```lua
forge.hook("DunDefPlayer.TakeDamage", function(call)   -- before the function
  call:set("DamageAmount", 0)                          -- change an argument
end)
forge.after("DunDefEnemy.Died", function(call) ... end) -- after it
```

* Name it `Class.Function`, or just `Function` for every class that has it.
* `call:get("Arg")` / `call:set("Arg", v)` read and change arguments by name.
* `call:block()` stops the original from running. `call:block(true)` / `call:block(false)` / `call:block(n)` also sets the value
  a blocked function returns (for a bool or int result): `Console.InputKey` returning true means "handled", see Keys and mouse.
* `call:self()` is the object the function runs on; `call:name()` is `Class.Function`.
* Only functions written in the game's script can be hooked (about 7,000). Native ones cannot.

## Objects

```lua
for _, pawn in ipairs(forge.all("DunDefPlayer")) do   -- live objects of a class
  pawn:set("GroundSpeed", 900)
end
local item = forge.find("Package.Path.ObjectName")
```

`obj:get("Name")` / `obj:set("Name", value)` work for numbers, booleans, text, names, object
references, vectors `{x,y,z}`, rotators `{pitch,yaw,roll}` and colours `{r,g,b,a}`.
Use `"Name[2]"` for array slots. `obj:list("Array")` returns the items of a list.
`obj:isA("Class")`, `obj:class()`, `obj:name()`, `obj:path()` describe it.
Structs and lists beyond those: see "Structs and lists" below.
A handle stops working when the game destroys the object; using it then raises a normal Lua error.

## Calling the game's functions

```lua
local hero = hm:list("LocalLoadedHeroes")[1]
forge.call(hm, "SetActiveHero", hero, localPlayer, false)   -- arguments in order
local map = forge.call(worldInfo, "GetMapName")               -- returns the result
```

## Structs and lists

Off by default. Put `Structs=1` under `[Forge]` in `forge.ini` and type `forge reload` (or save any mod file). With it
off, everything in this section raises "switched off" and the calls above behave exactly as before.

**Struct values.** `obj:get("Prop")` on a struct property returns a live *struct handle* for every struct except
`Vector`, `Rotator` and `LinearColor`, which stay the plain tables described above.

```lua
local hm = ...                                   -- DunDefHeroManager
local first = hm:list("CampaignLevelEntries")[1] -- a struct handle (tostring: "Struct<CampaignLevelEntry>")
forge.log(first:get("EntryIdentifierTag"), first.MaxWaveOverride)  -- first.Name is the same as first:get("Name")
first:set("MaxWaveOverride", 30)                 -- same as first.MaxWaveOverride = 30
first:get("Subs[1]")                             -- one slot of a fixed array member (0-based, as in the game)
for _, name in ipairs(first:members()) do ... end  -- member names, in memory order (first:list() is the same)
first:struct("Pos")                              -- a handle even for Vector/Rotator/LinearColor members
```

Members of every kind work: numbers, booleans (including bit fields), bytes and enums (as integers), names (as text),
text, object references, fixed arrays, nested structs (handles) and lists (list handles, see below). A member that
is a struct or list gives a handle that follows the same place in the game; `Vector`/`Rotator`/`LinearColor` members
give plain tables. Method names win over member names, so a member called `get` or `list` needs `:get("list")`.
A handle remembers the owner object and the path to the value and walks that path on every use. If the object is
destroyed, the list shrank, or the value moved, using the handle raises a normal Lua error ("no longer exists",
"item 3 is gone"); it never reads stale memory. A handle to item 2 of a list means "whatever is item 2 now".

**Setting a struct.** `obj:set("Prop", value)`, `handle:set("Member", value)` and `handle.Member = value` take a table
of members `{ Tag = "x", Levels = {1, 2}, Sub = { A = 5 } }` or another handle of the same struct type (a deep copy:
text and lists get their own memory). Members not mentioned stay as they are. An unknown member, a wrong type or
a table nested more than 6 levels deep raises an error and changes nothing (the value is checked before any write).
A fixed-array member accepts a table for all its slots: `s:set("Grid", {1, 2, 3})`, or one slot: `s:set("Grid[1]", 5)`.

**Lists.** `obj:get("List")` still returns the count. `obj:array("List")` returns a list handle (`handle:array("List")`
does the same for a list member of a struct handle):

```lua
local entries = hm:array("CampaignLevelEntries")
#entries                          -- count (also entries:len())
entries[1], entries:get(1)        -- item, 1-based; a struct item is a struct handle into the live memory
entries[1] = {MaxWaveOverride = 3}  -- same as entries:set(1, ...)
entries:add(value)                -- append; returns the new index. For struct lists the value is optional:
local i = entries:add()           --   a zeroed item (see below); entries:add({Tag = "NEW"}) sets members after zeroing
entries:insert(2, value)          -- before item 2 (i may be #list + 1)
entries:remove(i [, count])       -- delete items
entries:resize(n)                 -- grow (zeroed) or cut
entries:clear()
entries:list()                    -- a Lua table of the items (struct items are handles)
entries[#entries + 1] = value     -- also appends
for i, e in ipairs(entries) do ... end
```

`entries:add(entries[1])` clones item 1 (deep copy, own text and lists). `hm:list("Prop")` on a struct list gives the same
handles as `array():list()`. `obj:set("List", {1, 2, 3})` or `obj:set("List", otherListHandle)` replaces the whole content.
`p[i]` returns nil outside the list (so `ipairs` stops); `p:get(i)` raises an error there.

**Zeroed means zeroed.** A new struct item is all zero bytes: empty text, empty lists, false, 0, no object, name "None".
It does not get the game's struct default values. Fill in what the game needs: clone a good item instead
(`list:add(list[1])`), then change members.

**Memory.** Lists grow with the engine allocator's own `Realloc`/`Malloc`, so the engine can free them later. Text is
copied into engine memory too. What is NOT freed: the old text of a member you overwrite, and the text and nested lists
of items you remove, cut off, clear or replace. That is a leak of a few bytes each, chosen over any risk of freeing
something the engine still uses. A list buffer is never shrunk. Do not run such edits every frame.
Lists inside a hook's own arguments (`call:set`) and lists passed to `forge.call` are never resized in place: they get a
fresh buffer, and the old one is left alone, because the caller may still own it.

**Limits.** At most 1,000,000 items per list (256 MB), 200,000 values converted by one call (`list()`, snapshots), values
nested at most 6 levels deep when copied or set, and a live handle can follow at most 8 steps from its object
(`obj` -> struct -> list -> item -> struct member ...); deeper values must be read in pieces with `get`. Every
pointer found in the game's memory is checked with the operating system before it is used, so a damaged list or text
(bad count, unreadable buffer) raises an error instead of crashing. Lists of lists, maps and delegates cannot be read
or written (they read as nil and raise "values cannot be set yet"); `Vector`/`Rotator`/`LinearColor` still take
`{x,y,z}`/`{pitch,yaw,roll}`/`{r,g,b,a}`. Names keep only their text (a name with an instance number such as `Foo_3`
reads as `Foo`; copying a struct with handles keeps the numbers, building it from a table does not).
Work on the game thread only (hooks, commands, timers, ticks): that is where all mod code runs.

**Calling functions with structs and lists.**

```lua
forge.call(hm, "AddCampaignLevelEntry", { EntryIdentifierTag = "MYMAP", LevelFileName = "MyMap", MaxWaveOverride = 10 })
forge.call(obj, "TakesList", {1, 2, 3})                 -- a Lua sequence, or a list handle
local info = forge.call(equipment, "GetNetInfo")        -- a struct result is a Lua TABLE copy: info.Level, info.DamageReductions[1].PercentageReduction
local counts = forge.call(obj, "GetCounts")             -- a list result is a Lua table (it used to be the count)
local ret, out1, out2 = forge.callx(obj, "Fn", a, b)    -- the return value (nil if none), then every out parameter
```

* A struct parameter takes a table (members as for `set`) or a struct handle (deep copy); a list parameter takes a
  sequence table or a list handle. Everything is checked before the game function runs; an error means it did not run.
* Results are **copies**: the call's memory is temporary, so struct and list results (and `call:get` below) are plain Lua
  tables keyed by the exact property names (fixed arrays are sequences). Change them and pass them back with `set`.
* An out parameter of struct or list type that you passed as a table or a handle is written back into it:
  `forge.call(obj, "Fn", outTable)` leaves the result in `outTable` (members are replaced, others kept; for lists the whole
  content). Scalar out parameters (and out parameters you left out) are only available through `forge.callx`.
* The text and lists given to a call stay allocated afterwards (leaked, see Memory); do not call in a tight loop.

**Hook arguments.** `call:get("Param")` on a struct returns a table copy (a handle would outlive the frame),
`call:list("Param")` copies a list parameter, `call:get` on a list still returns its count, and
`call:set("Param", table_or_handle)` writes members or replaces a list.

**Examples that were checked offline** (against synthetic memory; see Status below):

```lua
-- add a mission entry by cloning an existing one
local hm = forge.all("DunDefViewportClient")[1]:get("TheHeroManager")
local list = hm:array("CampaignLevelEntries")
local i = list:add(list[1])                 -- deep copy of entry 1
list[i].EntryIdentifierTag = "MYMAP_1"
list[i].LevelFriendlyName = "My Map"
list[i].MaxWaveOverride = 12
```

**Status.** Written and tested offline against synthetic engine memory (32- and 64-bit layouts); the live game probes are in
`ModTool\loader\tests\live\`. Treat it as experimental until `Structs=1` has been verified in the game on your build.

## Keys and mouse

`forge.hook("Console.InputKey", function(call) ... end)` runs for every key and mouse button, before the game acts on it
(tested in 32 and 64-bit). Arguments: `call:get("Key")` (a name such as `Insert`, `NumPadFive`, `F5`, `LeftMouseButton`,
`RightMouseButton`, `MouseScrollUp`, `MouseScrollDown`), `call:get("Event")` (0 pressed, 1 released, 2 repeat). The real mouse wheel
and buttons arrive as those keys too.

**Swallowing a key.** `call:block(true)` makes the function return true ("handled"): the game never sees that key event, so a menu
can use a key without it also firing a game binding. Tested: with F5 blocked this way the F5 binding (the HUD's mana refill)
no longer ran; without the block it ran. Only a plain `call:block()` is not enough: it returns false, which the game treats as "not
handled". Block the press, the repeats and the release of a key you use (otherwise the game sees a lone release), and block
nothing while your UI is closed. A mod that swallows by position (a click) should decide on the press and remember to swallow the
matching repeats and release (`forgemenu.lua` does).

**Where the pointer is.** `PlayerInput.aMouseX/aMouseY` are only movement deltas. The position is in the game's UI layer:
`local _, x, y = forge.callx(ui, "GetCursorPosition", 0, 0, nil)` with `ui = forge.all("UIInteraction")[1]` returns the
pointer in canvas pixels (the same pixels `Canvas` draws in; needs `Structs=1` for `callx`). It follows the real mouse in menus and
in a level. Without `Structs=1`, `forge.cursor()` returns the operating system's pointer relative to the game window:
`{x=, y=, w=, h=, focused=, visible=}` (the game hides the OS pointer, so `visible` is false in game; scale `x` and `y` by
`canvas width / w` if the game is not rendering at the window's size). Hover is therefore a per-frame read of the pointer in your
`PostRender` hook; clicks and the wheel come through `Console.InputKey` as above. Draw your own pointer if you want one, the game's
gameplay cursor is also visible in a level.

## Settings: `forge.settings`

Persistent per-mod settings in `ForgeMods\settings.ini` (Forge menu: **Mod settings**). Values keep their type (bool, integer,
float, text); the file is plain text, re-read when it changes (checked once a second, so hand edits apply without a reload) and
rewritten atomically under a lock, so two programs changing it at once do not lose each other's keys. Mod and key names may use
letters, digits, `-`, `_` (and `.` in a key), up to 60 characters; text up to 2000 characters; 5000 settings in all.

```lua
-- declare what your mod offers (once, at the top of the file); the menu builds its page from this
forge.settings.declare("mymod", {
  enabled = { type = "bool",   default = true,  label = "Enabled" },
  speed   = { type = "number", default = 1.0, min = 0.5, max = 3, step = 0.25, label = "Speed" },   -- step defaults to 1 (int) or about 1/20 of the range
  count   = { type = "int",    default = 5, min = 1, max = 10, label = "Count", desc = "shown under the row" },
  mode    = { type = "choice", default = "b", options = { "a", "b", "c" }, label = "Mode" },
  name    = { type = "string", default = "bob" },     -- text: shown in the menu, edited in settings.ini
}, { label = "My Mod" })                              -- label of the mod in the menu (default: the mod name)

local speed = forge.settings.get("mymod", "speed")    -- declared default if nothing is stored; 3rd argument = your own default
forge.settings.set("mymod", "speed", 2)               -- checked against the declaration (clamped, coerced), saved; returns what was stored
forge.settings.set("mymod", "speed", nil)             -- remove the stored value (back to the default)  (same: forge.settings.reset)
forge.settings.onchange("mymod", function(key, new, old, mod) end)   -- when a value changes through set / the menu ("*" = every mod)
forge.settings.nudge("mymod", "speed", 1)             -- one step up (-1: down): toggles a bool, cycles a choice, steps a number within min/max
```

* `get(mod, key, default)` works without a declaration too (then it returns whatever type was stored, or `default`).
  `set` accepts booleans, numbers and text; anything else, NaN or infinity raises an error. Declared settings are coerced to
  their type (`"false"` to a bool, `2.6` to an int becomes 3) and clamped to `min`/`max`; a choice must be one of `options`.
* Declaring several times replaces the earlier declaration. A setting can be given as just its default (`name = "bob"`, the type
  follows the default), or the table can be a list `{ {key = "a", ...}, {key = "b", ...} }` to fix the order (otherwise `order = n`,
  then the name). Read the settings you want to be live in your hooks with `get` (it is cheap), or react in `onchange`.
* `forge.settings.declared()` returns every declared mod with its settings and current values; `forge.settings.definition(mod, key)`
  one declaration; `forge.settings.format(def, value)` the text the menu shows.
* Example mods that declare settings: `godmode`, `hud`, `chaos`, `cheats`, `maps`, `heroprofiles`, `skipmovies`, `glowunlock`, `forgemenu`.

### The Settings page (tool: Settings)

`web/settings.html` (module `server/ext/settings.js`) is the one place to see and change every mod's options, for the 32 or the 64-bit build.

* **Where the list comes from.** The game declares settings at run time, so with the game off the tool reads each mod's Lua source and
  extracts every `forge.settings.declare(...)` table itself (it never runs the Lua: literals, local constants such as option lists,
  `..` and arithmetic on constants, `local S = forge.settings` aliases and the list form are understood; values it cannot know, like a
  function call, are flagged). Keys stored in `settings.ini` that no mod declares are listed as well (type guessed from the value). A new
  mod shows up as soon as its `.lua` file is in the mods folder: nothing to register.
* **Controls.** bool = switch; int / number with `min` and `max` = slider with a number box (no range: number box); choice = segmented
  buttons (up to 4 options) or a dropdown; string = text. Optional extra fields in a declaration (ignored by the loader, read by the page):
  `ui = "color"` (colour picker, value `#rrggbb` or `r,g,b`), `ui = "key"` (click, then press a key; stored as the game's key name such
  as `F5`, `Insert`, `One`), `ui = "slider" | "number" | "dropdown" | "radio" | "text"`, and `group = "Display"` (a heading; without it,
  mods with 6+ options are grouped by key prefix). A string setting whose key ends in `key` / `bind` with a key-name default, or contains
  `color` with a colour default, gets the key or colour control by itself.
* **Search and markers.** The search box filters every option of every mod (label, key, description, options, group); changed options are
  marked with a gold dot and "Default: ..."; each row has a reset arrow, each mod "Reset this mod", the toolbar "Reset all"; every change
  has an Undo in the toast.
* **Writing.** Game off: `settings.ini` is edited in place (comments kept), after a copy to `data\settings-backups` (last 40 kept).
  Game running: only through the test bridge (`Bridge=1`, game window in front) with a generated `forge.settings.set(mod, key, value)`
  script (names matched against the known schema, values re-typed and escaped; nothing from the browser is ever run as Lua); the loader writes
  the file itself. With the game running and no bridge the page refuses to write, so the game and the tool never write the file together.
* **Export / import / profiles.** Export = JSON of the changed values (`forge-settings`, per mod or everything); Import previews, then merges
  or replaces. Profiles are saved in `data\setting-profiles` (`forge-settings-profile`, usable for both builds; applying one also resets the other
  stored options of the mods it covers). Built-in presets (Casual, Hardcore, Co-op host) touch only keys that exist. "Copy to other build" previews and copies the changed values.
* API: `GET /api/settings?build=`, `GET /api/settings/export`, `POST /api/settings/set | reset | import | profile`. Tests: `node tests/settings-tests.js <dir>`.

## Safe mode and the boot guard

In `forge.ini` under `[Forge]`:

```ini
SafeMode=1        ; load no mods at all and register no Lua hooks (crash logging stays on); use it to find out whether a mod breaks the game
AutoSafeMode=1    ; off by default: after a start that never got past its first 20 seconds, start the next run in safe mode once
```

`SafeMode` is read whenever mods are (re)loaded, so `SafeMode=0` plus `forge reload` brings the mods back. The log says
`SAFE MODE (...)` and `Mods: 0 loaded`. The boot guard: while the game starts the loader keeps `ForgeMods\forge.booting`; it removes
it 20 seconds after start (log: `Boot check passed`) or when the game exits normally. If the file is still there at the next
start (the game crashed, or was killed, during startup or the first 20 seconds) the log gets a `WARNING: the previous run did not get
past startup` line, and with `AutoSafeMode=1` that run starts in safe mode (it lasts until the game is restarted; the start after it is
normal). Tested in the game: a start killed after 6 seconds (32 and 64-bit) and, in 32-bit, a crash raised by a mod while loading (with
`CrashTest=1`) both left the marker, and the next run entered safe mode.

## Looking at the engine: `forge.describe`

`forge.describe(object_or_class_name)` returns a Lua list of text lines for the class and its parents: `fn Class.Function(Type Arg, out Type Arg) -> Type`
and `prop Class.Name: Type [count x @offset]`. Handy for finding what a function is called and what it takes before hooking it.

## Commands and per-frame code

```lua
forge.command("god", function(args) ... end)   -- type "god" in the console
forge.tick(function(dt) ... end)               -- every frame
forge.log("text")                              -- to forge.log
```

## Timers and saved settings

```lua
forge.timer(5, function() forge.log("five seconds later") end)   -- once
local id = forge.every(10, function() ... end)                     -- repeating
forge.cancel(id)
forge.time()                                                        -- seconds, steady clock

forge.store("settings", { speed = 900, names = {"a", "b"} })       -- kept between games
local s = forge.recall("settings", { speed = 450 })                -- second argument: default
```

Stored data is plain Lua text in `ForgeMods\data\<mod>-<name>.lua`. It can hold numbers, text, booleans
and tables of them (up to 256 KB), not functions or game objects.

## Recipes that are tested in the game

**Draw on screen** (see `hud.lua`): hook `DunDefViewportClient.PostRender` with `forge.after`, take `call:get("Canvas")`,
then `forge.call(cv, "SetDrawColor", r,g,b,a)`, `SetPos`, `DrawTextShadowed(text,false,scale,scale,false,false,{r=1,g=1,b=1,a=1},-1,-1,-1,-1)`,
and `DrawTile(tex, w, h, 0, 0, tex:get("SizeX"), tex:get("SizeY"))` with `tex = cv:get("DefaultTexture")` for boxes.
Only touch the canvas inside that hook; pass every optional argument.

**Keys**: F2 to F5 carry the unused commands `ControlEmulatorPlayer1` to `4`. Hook one with `forge.hook("DunDefPlayerController.ControlEmulatorPlayer4", function(call) call:block() ... end)`.
For any other key hook `Console.InputKey` (see "Keys and mouse" below).

**Give an item** (see `cheats.lua`): `tmpl = forge.find("Package.TemplateName")`, `hm = forge.call(pc, "GetHeroManager")`,
`drop = forge.call(hm, "ServerCreateDroppedEquipment", tmpl, pawn, 0.01, true)`, `forge.call(drop, "Server_Activate", pc, true, 0)`.
`forge.all("HeroEquipment")` does not list templates; use `forge.find` with the path.

**Spawn an enemy**: `arch = forge.find("DunDefArchetypes.EnemyOrc")`, then
`forge.call(pawn, "Spawn", arch:get("Class"), nil, nil, {x=,y=,z=}, {pitch=0,yaw=0,roll=0}, arch, true)`.
Enemy templates: Orc Goblin Kobold Ogre DarkElf DarkElfMage DarkElfWarrior Skeleton Wyvern.

**Mana**: set `MaxManaPower` and `ManaPower` on the controller (and pawn), then `forge.call(pc, "NotifyManaChanged", true)`.

Console commands from a script go through `forge.call(forge.all("Console")[1], "ConsoleCommand", "spawn Orc")`.

## Custom items and heroes

`customitems.lua` has a `catalog`. Each entry names a template (`base`) and the properties to change (`fields`):
`UserEquipmentName`, `Level`, `MaxEquipmentLevel`, `WeaponDamageBonus`, `WeaponNumberOfProjectilesBonus`,
`PrimaryColorOverride`, `MinimumSellWorth`, `StatModifiers = { [index] = value }` and so on (same names as the save).
Type `item list` and `item <key>` in the console. The item is a normal item: it is saved with your hero, and no
default template is touched. Tested: name, damage, max level, colour and pet stat all arrive in the save file.

`heroprofiles.lua` applies a profile (size, speed, hero colours) to a hero by name when they spawn.

## 64-bit

The loader also exists for the 64-bit game: `ModTool\loader\build\dinput8_x64.dll`, installed as
`Binaries\Win64\dinput8.dll`. Start it with `Play 64-bit with Mods.bat`. Its settings, log and mods are in
`Binaries\Win64\ForgeMods` (copy mod files from `Win32\ForgeMods\mods` to share them). At start it checks the
engine's memory layout; if anything does not match it logs `64-bit layout check failed` and turns hooks off, leaving
the game untouched. Tested in game: hooks, level entry, god mode, spawn, give item, mana, movie skip. The 64-bit
game keeps its own save (`Binaries\Win64\DunDefHeroes.dun`).

## Maps and custom missions (`maps.lua`)

* `maps [text]` lists all 142 missions (tag, file, name). `map <tag|file> [difficulty] [survival pure mix mayhem hardcore] [waves=N]`
  loads one (for example `map CAMPDW insane waves=3`). Tested: difficulty, tag and final wave arrive in the game.
* `mission <id>` runs a custom mission defined in the `CUSTOM` table at the bottom of `maps.lua`: a stock mission plus your
  difficulty, final wave, enemy health/damage multipliers and enemy swaps (`replace = { Goblin = "Ogre" }`). Tested:
  swapped enemies spawn (5 Ogres in wave 1), the health multiplier and final wave apply.
* Map files that have no menu entry load with `map <file>`. Measured on the 32-bit game (2026-12-15):
  * **CrystalArea1** ("Inside The Crystal") is a scripted boss level, not a wave level. Its `Main_Sequence` has none of the standard
    `Prefab_CoreGameplayCycle_Seq` / `Prefab_PerLevelWaveSpawners_Seq` sequences, so no `StartCycle` ever runs and `FinalWaveNumber` stays 0.
    Its own Kismet is driven by remote events that nothing inside the level sends (the parent mission flow is missing): `StartArea1`
    (`SeqAct_Toggle` switches the 4 PlayerStarts on, teleports the players, sets tower units), `SetupEnemiesArea1` and `SpawnEnemiesArea1`
    (its spawner sequences: Ogres, Spiders, Squire bots ...). `maps.lua` fires those three (`SequenceEvent.CheckActivate` on the level's
    `SeqEvent_RemoteEvent`) about 6 s after the level is up; the game then spawns the hero itself and the fight runs (Ogre, Spider and a
    Squire bot appear, Spiders keep coming). Setting "Run scripted levels" (`start_scripted`) switches it off. There is no wave counter or
    wave timer; the fight ends through the level's own `BossDied` / `FinishArea1` events.
  * If a scripted level still has no hero afterwards, the older fallback applies (starts on, `GameInfo.RestartPlayer`, setting "Fix levels with no hero").
  * **EmeraldCity** is a normal wave level (full PerLevelWaveSpawners prefab, `StartCycle`, `LevelVictory`). The hero spawns unaided; skipping
    the build phase started a wave of 164 enemies (Goblin, DarkElf, Orc, Wyvern, DarkElfMage). Nothing to fix.
  * **Frostdale** has `WorldInfo.Game = nil`: no GameInfo, no GRI, no `Main`, 8 PlayerStarts and one controller, so no hero. The level file has no
    `DD_` prefix and its mission entries (`SPECSV`/`SPECS3`, files `DD_SnowyVillage2/3`) carry the mode as `GameInfoClassOverride=DunDefSpecial.CTF_GameInfo`
    (`CTF_MultiFlag_GameInfo.uc` for SPECS3, a typo in the ini), which `LoadLevel` does not pass for a bare file. `?game=` via `LoadLevel` and `ServerTravel` is ignored;
    the console `open` command does nothing. `PlayerController.ClientTravel("Frostdale.udk?game=UDKGame.Main")` does honour it and
    **crashes the game** (access violation at `DunDefGame.exe+0x371778`, null read, right after the level's actors are initialised), so there is no
    safe way to give this level a game mode. Not fixed; the mod logs that once. `ClientTravel("MenuLevel")` is the way back out of a level
    with no GRI (the `map` command needs a GRI).
  `as=TAG` borrows a mission's settings but changes none of this.
* Not possible with the current game files: brand-new level geometry (there is no editor or cooker, all maps are cooked).
  A new *mission entry* on a stock map can be added by editing `Startup_INT.upk` (offline helper in the project's research
  folder `maps/addEntries.js`); it is not wired into the tool yet.
* Wave start for testing: `forge.call(pc, "ServerWantToSkipBuildPhase", true)`.

## Which hero save file the game loads

Each build has `DunDefHeroes.dun`, `DunDefHeroes.dun.bak` and `SteamData\DunDefHeroes.dun`. Measured on the 64-bit game by making the three differ
(different hero experience in each) and watching which value came back: the game loads the **first readable** of `.dun`, `.dun.bak`,
`SteamData\.dun` (main wins even when the SteamData copy is newer; with an unreadable main the .bak is used; with main and .bak missing the
SteamData copy is used) and, right at start-up, **rewrites all three** with what it loaded. So the SteamData copy is never the one that is read
while a main file exists, and a stale one is simply overwritten. `server/savesync.js` reads in the same order (`status().sides[b].fallback` is true
when a build's save comes from the .bak or SteamData copy) and writes all three files of the target build, as before. Tests: `tests/saveload-tests.js`
(10 checks, fake tree).

Note on `forge.log`: lines "C++ exception thrown (...)" appear at level loads. They are the game's own C++ exceptions (thrown and caught inside DunDefGame.exe,
logged by the loader's crash handler as information) and are not mod errors; no Lua error was found in either build with every command of every mod run.

## Sharing mods: packages

A package is one `.forgemod` file (a zip with `mod.json` and `mods/<name>.lua`). In the tool's **Mods** page use
**Export package...** to bundle mods, and **Install package...** to add one. Before installing, the tool shows what is
inside, which hooks and commands overlap with mods you already have, anything risky, missing required packages and
whether it is an update or an older version. Packages can be uninstalled again; their mods go to `mods-removed`.

`mod.json`: `{ "format":1, "id":"my-pack", "name":"My Pack", "version":"1.0", "author":"", "description":"",
"mods":["a","b"], "depends":["other-pack-id"], "conflicts":["bad-pack-id"], "loader":1 }`.
`ModTool\packages\forge-starter-1.5.forgemod` holds all 22 mods (installs into the 32 and 64-bit builds).


## In-game menu, item box editing and multiplayer helpers

* `forgemenu.lua`: press **Insert** in game (all menu keys can be rebound, see "Key bindings" below). Numpad 8/2 (or Up/Down) move, 4/6 (or Left/Right) change a value, 5 (or Enter) selects,
  0 (or Escape) goes back, PageUp/PageDown jump, Insert closes. **Mouse:** hover highlights a row, left click activates it, the `<` `>` buttons
  on a row change its value, the wheel scrolls long pages, right click (or the Back button) goes back, X closes; clicks and the wheel
  outside the panel still reach the game. While the menu is open its keys and clicks on it are swallowed, so they do nothing in the game
  (switch off in the menu's own settings: "Keep menu keys from the game", "Mouse support", visible rows, size, opacity).
  Pages: hero tools (god mode, mana, speed), enemies and waves (spawn, start wave), items, **item box editor** (live edit
  of level, max level, damage bonus, a stat slot, rename, delete; needs `Structs=1`, which is on), maps (pick a mission and
  difficulty, load it), **Mod settings** (every mod's declared settings, adjusted live and saved to `settings.ini`, with a reset row),
  and more. Other mods can add pages with `ForgeMenu.page("Title", function() return { {label=function() return "x" end, enter=function() end, left=..., right=..., hint=function() return "help" end} } end)`;
  `ForgeMenu.isOpen()`, `ForgeMenu.setOpen(bool)`, `ForgeMenu.state()` and `ForgeMenu.flash(text)` also exist.
* Item box from Lua: `local box = hm:array("ItemBoxEquipments")` (hm from `forge.call(pc, "GetHeroManager")`), then `box[i]:get/set(...)`, `box:remove(i)`.
  Changes are saved with the hero when the game saves.
* The **Run mods**, **Loot filter** and **Defense layout** pages are under More (sections below).
* `chaos.lua`: random modifier at the start of every wave (`chaos on|off|now|list`, also a menu page): enemy swaps, health/damage multipliers, sprint. Host only.
* `forgenet.lua`: `ForgeNet.mode()` (0 single, 1 dedicated, 2 hosting, 3 client), `isHost()`, `isClient()`, `localPC()`, `players()`,
  `isLocalPawn(pawn)`, `hostOnly(name)`. God mode only protects your own hero. Host-only (refused with a log line on a client):
  `spawn`, `drop`, `map`/`mission`, `chaos on|now|<n>`, `boss on|now`, and the per-wave chaos and boss events.

### Multiplayer: what was found (third game round)

* **Two game windows cannot run together on this PC.** The second DunDefGame.exe (tried 32-bit then 64-bit, and 64-bit then 32-bit, with
  `-ALLOWMULTIPLEINSTANCES` too, and with the Forge loader removed) stops at the splash screen with "not responding", with no error
  message, until the first one is closed; then it carries on at once. The two processes share no named mutex of their own (the only
  named objects they differ in are per-process ones), so the lock sits in the cracked Steam layer (tenoke) or the engine's shared files. That is
  the DRM/launcher side, which this project does not touch, so real host + join with two instances was stopped there and not worked around.
  The cause was not narrowed further.
* **Host side, one instance.** `WorldInfo.ServerTravel("DD_Lev_02?listen", true, false)` from a level with no game mode gave NetMode 2 (listen)
  with a hero, but no net driver and no listening UDP port (`GetAddressURL` returns ":7777", netstat shows nothing on 7777), because the game
  hosts through its online-subsystem sessions (Steam layer), not a plain IP socket. The same travel from a normal mission drops `?listen` and
  stays NetMode 0. So `open 127.0.0.1` / `?listen` is not a usable LAN route here; hosting is the game's own Start Game menu.
* **What is verified instead.** `tests/lua/forgenet_test.lua` (run by `node tests/forgenet-tests.js`, needs a plain Lua 5.4: `loader/build/test/lua.exe`,
  built from the loader's Lua sources, or `LUA_EXE`) loads the real mods against a fake forge API and checks modes 0-3, two players on a host
  (the remote one listed first), per-player god mode, and that every host-only command does nothing as a client and still works as the host
  (44 checks, both builds). In the real game (32-bit) the same refusals were checked with `WorldInfo.NetMode` forced to 3 for one frame:
  `spawn`, `chaos now` and `boss now` were refused and spawned/started nothing; at mode 0 they ran. A real client was never connected, so
  what a real client sees of chaos/boss multipliers (they are host-side `Main` values) is not tested.

### Host panel (`hostpanel.lua`)

Menu page **Host panel**, console `host`, chat commands, and settings `[hostpanel]` (all shown in Mod settings and the tool's Settings page).
Everything that changes the game is gated by `ForgeNet.isHost()`; on a client the page only shows a note, the chat commands and announcements do nothing, and `HostPanel.kick / setDifficulty / push / vote / readyStart` return `false` with a reason.

* **Channels used** (found with `forge.describe`): `GameInfo.Broadcast(nil, text, "Event")` for chat lines to everybody (falls back to `PlayerController.ClientMessage` per player), a `PlayerController.ServerSay` hook on the host to read `!commands`, `AccessControl.KickPlayer(pc, reason)` (then `GameInfo.ForceKickPlayer`) to kick, the replicated byte `DunDefGameReplicationInfo.CurrentGameDifficulty` for difficulty, and `PlayerController.ClientMessage(text, "Event")` to carry settings to clients (the engine only accepts names it already knows, so the message type is `Event`, not a private one).
* **Kick**: `host kick <name|number>`, menu row, or `!kick <name>` typed by the host player. Never kicks the host's own player.
* **Difficulty**: `host diff 0-5` sets the replicated byte and (setting `diff_scale`) multiplies enemy health and damage by `diff_health_step` / `diff_damage_step` per step from the level's starting difficulty through ForgeMult (back to the start value restores the originals). **Vote**: `host vote diff <n>` or `!vote diff <n>`, answered with `!yes` / `!no`; passes when more than `vote_percent` of the players say yes (a vote that times out passes when yes beats no and reaches the threshold; abstaining does not count).
* **Shared settings push**: `host push [mods]` (default `push_mods`, `damagemeter,combathud`) sends every bool, number, choice and short text setting of those mods to the other players, several per chat line (`FORGE1|S|mod|key|type|value~...`, under 210 characters a line; about 9 lines for the damage meter and combat HUD). A client that runs this mod applies the lines through a `ClientMessage` / `TeamMessage` hook, only for mods on its own `accept_mods` list, never `hostpanel`, `forgekeys` or `forgemenu`, values clamped by the declaration, and only when it is really a client (`accept_push` switches it off). Players without the mod see the lines as chat text. It is also pushed to players who join (`push_auto`).
* **Chat / ping**: `!ping` (answer: player name, ping from the player's replication info, players, wave, mode), `!ready`, `!yes`, `!no`, `!vote diff <n>`, `!score`, `!mvp`, `!help`; `!kick`, `!diff`, `!push` only from the host player. `host say <text>` announces.
* **Ready check**: `host ready` / `!ready` from everybody; reports who is missing after `ready_seconds`; optionally (`ready_skip`) asks every player's controller to skip the build phase.
* **Scoreboard and MVP**: at `Main.ShowGameOver` and `DunDefGameReplicationInfo.DoLevelVictory` (and after every wave with `board_wave`) the data of `DamageMeter.snapshot("level")` is ranked by a score (`mvp_damage` per 1000 damage + `mvp_kills` per 10 kills + `mvp_hit` per 1000 of the biggest hit; the "Defenses" row can never be MVP), sent to the chat and drawn as a panel (position and size are settings). `host score [wave|level|session]`, `host mvp`.
* **Verified in the real game (32-bit, single player, one instance)**: chat through `GameInfo.Broadcast` reaches the local `PlayerController.TeamMessage`; the `ServerSay` hook sees a typed `!ping` and answers; difficulty byte and ForgeMult scaling (0.63 x 1.25^2 = 0.984); vote passes alone; ready/vote/kick refusals; push builds 59 settings in 9 lines; a `FORGE1` line sent to the local controller reaches the `ClientMessage` hook; scoreboard with the hero's real damage and kills, MVP and the on-screen panel; the end-of-run trigger from `Main.ShowGameOver`. 93 offline checks (`node tests/forgenet-tests.js`, fake API, both builds): kick, difficulty, votes with two players, chat command privileges, ready check, MVP weights, push and accept rules, every host-only function refusing as a client.
* **NOT verified**: a real second player. Two game windows cannot run together on this PC (see above), so `KickPlayer` on a real remote controller, what a client sees in chat, the client-side `ClientMessage` arriving over the network and being applied, the real `ping` value, and whether the replicated difficulty byte changes what a client displays were never run. A listen server could not be started in the previous round either (no listening port; hosting goes through the game's own Start Game menu), so the "listen server" case was only covered by forcing `NetMode` in tests.

## Loot and builds (`loot.lua`)

Console commands and the menu page **Loot and builds** (Forge menu > More). Everything goes through the game's own item functions, so the
results are normal items that are saved with the hero.

| Command | What it does |
|---|---|
| `drop [rarity] [type] [count] [floor]` | makes items and puts them into the item box (`floor` leaves them on the ground). Rarity: `junk common uncommon rare epic legendary` or a quality number with a dot (`1.5`, clamped 0.01 to 2.5). Type: `weapon sword staff crossbow spear armor boots gauntlet helmet torso mask pet random` or a full template path. A whole number is the count (up to 10). |
| `reroll [n|last|all] [rarity]` | rolls the stats of item box item n again (`AddRandomizeValues`), best of `reroll_tries` rolls, keeps the item's level (never above its new max level) |
| `upgrade [n|last|all] [levels|max]` | raises the level, never above the item's own `MaxEquipmentLevel` |
| `junk [rating] [sell]` | lists unlocked item box items below the rating limit (default setting 120); with `sell` sells them (the game's own `SellEquipmentToBank`, the money goes to the mana bank). Locked items are never touched. At most 40 per command. |
| `build [list|name] [items|stats|all]` | applies a saved build, see below |

Quality values measured on this game: 0.01 gives a poor item (rating about 60), 0.5 about 150, 1 about 400, 2 and above the best rolls (about 1200); ratings differ by item type.
Settings (`[loot]` in settings.ini, menu: Mod settings): default rarity, type, count, `floor`, `reroll_tries`, `upgrade_levels`, `junk_rating`, `auto_junk` (sell junk after every wave, off by default).
From other mods: `Loot.drop(rarity, type, count, toFloor)`, `Loot.reroll`, `Loot.upgrade`, `Loot.junk(limit, sell)`, `Loot.build(name, mode)`, `Loot.rating(item)`.

**Builds in the game.** Lua mods cannot read files, so the tool converts the build library for them. On the tool's **Dashboard** page press
*Send builds to the game* (or `POST /api/buildsync/send {build:32|64|both}`, code: `server/ext/buildsync.js`). That writes
`ForgeMods\data\loot-builds.lua` (read with `forge.recall`, refreshed by the mod every 4 seconds) and a readable copy of every
build in `ForgeMods\builds\<name>.json`. The source is the library of the Builds page (`data\builds\*.json`, format `DefendersForgeBuild`).
`build list` shows what the game has; `build <name>` (the file name or the build's name, partial matches work) adds the build's items to the
item box (template, level, damage bonus, stat slots, name...) and sets the hero's ten stat values (health, speed, damage, casting, abilities, defense...).
`items` does only the items, `stats` only the stats. Items are not worn automatically (equip them from the item box); hero stats show after the hero respawns.
Not applied: hero level, experience, name, colours.

## Boss events (`bossevents.lua`)

Special waves. `boss on|off|clear|list`, `boss event <rush|elite|double|mini>`, `boss every <n>`, `boss now [event]`, menu page **Boss events**, settings under `[bossevents]`.
* **Boss Rush**: every ground enemy of the wave becomes a boss-class enemy (Ogre by default, setting `boss_enemy`) with `rush_health` x health and size 1.25; enemy damage x `rush_damage`.
* **Elite wave**: each spawning enemy has `elite_chance` to become an elite: `elite_health` x health, size 1.3, golden.
* **Double boss** / **Mini boss**: two / one boss of `boss_health` x health and `boss_scale` size join the wave, created through the game's own `Main.WaveSpawnerCreateEnemy` at the place where the wave spawns (so the wave counts them).
* **Schedule**: `every` = 0 means every wave, N means waves N, 2N, 3N...; `final_boss` turns the last wave into a Double boss. `boss now double` starts one at once.
Composition with `chaos.lua`: health is changed per enemy (so it multiplies with chaos' global health factor); the one global value this mod touches (enemy damage in Boss Rush)
goes through ForgeMult (below). Everything is cleared when the wave ends, when the mod is switched off and when a new level starts. Host only. Tested in game: Boss Rush with Glass Cannons
(damage 0.3 x 2 x 1.25 = 0.75, health x 0.5) and the exact restore at the wave end, elites (63 to 189 health at x3), a Double boss mid-wave and a Mini boss on wave 2 with `every 2`.

## Shared helpers: ForgeMult and ForgeCache (`forgemult.lua`)

`ForgeMult.set(mymod, GlobalEnemyHealthMultiplier, 2)` registers your factor for a value of `Main`; the value written is the original times every mod's factor, so mods do not
overwrite each other. `ForgeMult.clear(mymod [, prop])` removes yours (the original comes back exactly when nobody is left), `ForgeMult.effective(prop)`, `ForgeMult.list()`.
A new level forgets all factors. `ForgeCache.find(path)` is `forge.find` with a memory (and `ForgeCache.put`); use it when you look templates up while the game runs.

## Live dashboard (`dashboard.lua`, tool page **Dashboard**)

The Dashboard page (`web/dashboard.html`, code `server/ext/dashboard.js`) shows the running game twice a second: wave and final wave, combat or build phase, hero health, mana, level and xp,
enemies alive, kills and kills per minute, a damage-per-second estimate (damage dealt to enemies over 5 s), frames per second, banked mana (the game's gold equivalent), item box size, enemy
health and damage multipliers and every active modifier (chaos, boss events, ForgeMult factors). It needs `Bridge=1` in forge.ini (Dev tools > Lua console switches it, game closed) and the game window in the foreground.
How it works: while the page is open the server drops a heartbeat script (`Dashboard.arm(15)`) into `ForgeMods\bridge`; only while armed does the mod write its numbers to `ForgeMods\data\dashboard-live.lua`
(`forge.store`, twice a second); the server reads that file with a strict reader (it is never executed), serves it as `GET /api/dashboard?build=32|64` and keeps a JSON copy in `ForgeMods\bridge\dashboard.json`.
With the page closed, or Bridge=0, nothing is written.
**Controls** (tick *Allow controls*): god mode, mana refill / set, heal, hero speed, enemy health and damage multipliers (through ForgeMult, owner `dashboard`), spawn, start wave, chaos on/off/roll,
boss events on/off/now, give items, re-roll / max-level the last item, sell junk, apply a saved build. `POST /api/dashboard/command {build, cmd, value}` accepts only the names in `CMDS`; every value is checked
for type, range or a fixed word list; the Lua text sent to the game is built from those checked pieces (numbers, true/false, words from fixed lists), never from request text, and `dashboard.lua` checks again.
At most 8 commands a second. There is no way to send Lua from this page (use Dev tools > Lua console for that, which has its own switch).

## Damage meter, combat HUD, key bindings and menu themes (`damagemeter.lua`, `combathud.lua`, `forgekeys.lua`, `forgemenu.lua`)

Every option below is a `forge.settings.declare` setting: Forge menu > **Mod settings** (or **Key bindings**), the tool's **Settings** page, or `ForgeMods\settings.ini`.

**Damage meter** (`[damagemeter]`, console `meter`). Counts the damage every player does to enemies (`DunDefEnemy.TakeDamage`, attributed through the instigator, or the owner of the projectile / tower that did it;
tower and pet damage is credited to their owner (the hit carries the owner's controller as instigator; measured in the 64-bit game with a Fireball Tower), only damage that cannot be traced to a player goes to a "Defenses" row, enemies hurting each other is ignored), kills (`DunDefEnemy.Died`, falling back to the last player that hit the enemy), the biggest hit and a rolling DPS
(the last `window` seconds). Numbers are kept for the **wave**, the **level** and the whole **session**; `scope` picks which one the overlay shows. Overkill is not counted (`exact`: only the health the enemy had left).
At the end of a wave a summary panel (every player: damage, DPS, kills, share) stays for `summary_seconds`, a line goes to the log (`[damagemeter] Wave 3: ...`) and the wave is kept in `DamageMeter.history()`.
The overlay's position (`x`, `y`, `anchor` left or right), size, background, columns (DPS, damage, kills, share, biggest hit, average DPS), number of rows, share bars, colours (own theme or the menu's) and idle auto-hide are settings.
Console: `meter` (print all three scopes), `meter reset [wave|level|session]`, `meter show|hide`, `meter scope [name]`, `meter perf`, `meter debug`. From Lua: `DamageMeter.snapshot()`, `.reset()`, `.toggle()`, `.history()`.
`dashboard.lua` adds `DamageMeter.snapshot()` to its live numbers as `meter` (a table with `players`, `total`, `dps`; the Dashboard page ignores it for now).

**Combat HUD** (`[combathud]`, console `combathud`). Four independent elements, each with its own switch, position and size: *enemy health bars* above the nearest N enemies within a range (bosses only is an option, names and
numbers optional), a *boss banner* (name, health, fight timer; bosses are the `DunDefBoss` classes such as the Ogre, plus anything above `boss_hp`), a *wave preview* (the enemy types of the next wave and their share, read from
`Main.RegisteredEnemyWaveEntries`; during combat it also shows the wave number and enemies left) and a *mana bar with ability cooldowns* (the hero's abilities with a cooldown, remaining seconds or "ready").
It is hidden while the Forge menu is open (`in_menu` changes that). Cost: enemies are registered as they spawn (no scan of all game objects), the list is refreshed every `refresh` seconds (0.3 by default), each frame only the nearest N enemies are read
and drawn, and `budget` caps the canvas calls of a pass. Measured in the game: 0.6 to 0.9 ms per frame for the whole HUD (`combathud perf`, `combathud perfreset`). The bars are drawn from `DunDefHUD.PostRender` (the only place where
`Canvas.Project` knows the camera; in `DunDefViewportClient.PostRender` it returns the screen centre and depth 0); the panels use the viewport pass like the other HUD mods.

**Key bindings** (`forgekeys.lua`, menu **Key bindings**). The menu keys (open, up, down, left, right, select, back) and optional hotkeys (god mode, damage meter show/hide, meter reset, meter scope, combat HUD, status panel) are rebound
by pressing **Enter** on a row and then the new key (Escape cancels, Delete or Backspace unbinds, `<` unbinds, `>` restores the default); the values are stored as key names in `[forgekeys]` (`menu_open=Insert`, `hk_god=F7`; `None` = unbound).
Conflicts are shown on the row and in the message after the capture: the game's own key table is read live (`PlayerInput.Bindings`, e.g. "the game uses R for AltFire"), as are keys used twice here. Hotkeys only act while the menu is closed,
swallow their key (setting `swallow`) and can be switched off together (`hotkeys`). Insert always opens the menu unless `insert_fallback` is off, so a bad binding cannot lock you out.
Other mods: `ForgeKeys.register("my_id", { label = "...", default = "None", action = function() ... return "text to flash" end })` (from a mod that loads after `forgekeys`, or from a `forge.timer(0.1, ...)`),
An action that returns `false` did not use the key, so the key is not swallowed (the run-mod draft keys return it while no draft is open, so Num 1 to 3 reach the game otherwise). `ForgeKeys.get(id)`, `ForgeKeys.matches(id, key)`. Modifier keys (Ctrl, Shift) are not part of a binding.

**Menu themes.** `[forgemenu] theme` = `gold` (default), `ocean` or `crimson`; `font` (0.7 to 1.6) scales the text, the row height and the panel width. The meter and combat HUD follow the menu's theme unless their own `theme` is set.
`ForgeMenu.theme()` returns the colours ({r,g,b} lists) for your own overlays.

## Run modifiers and modes (`runmods.lua`)

Console `runmods on|off|status|list|summary|end|pick <n>|draft|add <id>|remove <id>|clear|hardcore on|off|endless on|off|daily on|off`, menu page **Run mods** (Forge menu > More), settings `[runmods]` (59 options, all in Mod settings and on the tool's Settings page). Host only.
* **Draft**: when a build phase starts you are offered N random modifiers (default 3 of the ones you allow). Pick with the draft keys (Key bindings page, defaults NumPad 1, 2, 3, `runmods_pick1..5`), the menu page or `runmods pick 2`. A modifier lasts for the run. Unpicked drafts are picked for you when the wave starts (setting `draft_autopick`). Settings: choices 2 to 5, every N-th wave, also before wave 1, stack or replace, most drafted at once, which modifiers may appear (`allow_<id>`).
* **Modifiers** (11): Volatile (enemies explode on death: `HurtRadius` at the enemy, chance, damage, radius and a per-second budget so chain reactions cannot stall the game), Hyper Horde (enemy speed through `ExtraMovementSpeedMultiplier`, because the game recomputes `GroundSpeed` from it), Glass Cannon (damage you deal x, damage you take x), Moon Boots (`WorldInfo.WorldGravityZ` x factor, restored exactly), Lucky Drops (`GlobalEquipmentQualityMultiplier`), Elite Hunters (golden elites with more health and size), Vampiric Kills (heal % of max health per kill), Iron Skin and Brittle Foes (enemy health x), Swarm (`MaxNumberOfEnemiesMultiplier`), Heavy Hitter (damage you deal x). Every strength is a setting with min, max and step.
* **Hardcore**: the first hero death fails the run. `hardcore_action` = `game over` calls the game's own `Main.ShowGameOver` (its Game Over screen with Go to Tavern / Replay level), after `hardcore_delay` seconds; `mark only` just flags the run as failed. The run summary shows "FAILED (hardcore)".
* **Endless**: the final wave is kept one ahead of the wave being played (`Main.SetFinalWaveNumber`, also before `AwardWaveCompletion`) and the game's `IsInfiniteWaveMode` flag is set (`endless_native`). Enemy health and damage grow by `endless_hp` / `endless_dmg` percent per wave past the final wave (or past `endless_start`), capped by `endless_cap`.
* **Daily challenge**: a fixed set of `daily_count` modifiers chosen from today's date (`YYYYMMDD`, plus `daily_shift` x 1000003) with a small seeded generator (not `math.random`), so everyone gets the same set; the draft choices are seeded from the date and wave too. `runmods status` prints today's set.
* **Summary**: at the end of a run (switched off, game over, hardcore death, final wave cleared) the log gets `RUN SUMMARY:` lines and a panel is shown for `summary_seconds`: waves reached and cleared, time, kills, hero deaths, modifiers, modes, effect counts, endless scaling. The last 8 summaries are kept with `forge.store`.
* **Composition**: every Main value goes through ForgeMult with one factor per property (this mod multiplies its own contributions first), so chaos.lua, bossevents.lua and the dashboard multiply with it; nothing is overwritten and everything is restored exactly (checked: chaos x2 health, Boss Rush x1.25 damage and runmods together, then each cleared in turn, back to the game's own 0.63 / 0.3). Per-enemy buffs are written once per enemy (the enemy's own `PostBeginPlay` fires once). Elite Hunters steps aside while a Boss event "Elite wave" is active. All of it is undone when the mod is switched off, the run ends or a new level starts.
Tested in game (32-bit, 64-bit spot check): draft shown, picked with NumPad 2, autopick at the wave start, every effect with its numbers, hardcore to the Game Over screen, endless to wave 4 of a 2-wave level with the scaling (x1.5 at +1 wave at 50 %), daily set stable between calls and different with another shift, composition with chaos and boss events, exact restore.

## Loot filter, drop markers and loot goblin (`lootfilter.lua`)

Console `lootfilter status|preview|apply|dry on|off|on|off|markers on|off|goblin [on|off]`, menu page **Loot filter**, settings `[lootfilter]` (43 options).
* **Judging**: grade 1 to 12 is the game's own quality grade (12 minus `GetNameIndex_QualityDescriptor`; the same number the game's item-quality filter uses), rarity names are grade ranges (junk 1-2, common 3-4, uncommon 5-6, rare 7-8, epic 9-10, legendary 11-12). **Keep rules** (any one saves the item): rarity at least, grade at least, rating at least, max level at least, damage bonus at least, any single stat slot at least; 0 / off disables a rule. **Sell** only items that no keep rule saves, at most `sell_grade`, of a type you ticked (weapon, armor, pet, mask, other), when at least one keep rule is on.
* **Fail-safe**: never touched: locked items, items whose lock flag cannot be read, items whose quality grade (or, when a rule uses it, rating, max level, damage bonus or stats) cannot be read, items you renamed (`protect_renamed`), items the game says cannot be sold. **Preview mode is on by default**: the filter only reports ("sell?" lines in the log and menu). Switch it off (`lootfilter dry off` or the setting) to sell for real; `max_sell` limits one run. "Lock what I keep" locks the items that matched a keep rule. Runs: after every wave, and/or when the item box grows (checked every `auto_delay` seconds), or by hand. Verified on this PC's real item box: the player's 5 locked items were left alone in every run (32 and 64-bit).
* **Markers**: a rarity-coloured beam and a label (rarity, name, rating, distance) over dropped items, drawn from the HUD pass with `Canvas.Project` (works up to about 1300 units from the camera; the game returns a depth of 1 or more beyond that, those are not drawn). Settings for minimum grade, range, count, beam, label, size, opacity.
* **Loot goblin**: with `goblin` on, a golden fast goblin (health x, speed x, size x, all settings) is spawned through the game's own `Main.WaveSpawnerCreateEnemy` a few seconds into a wave (chance per wave, or every N-th wave). Killing it within `goblin_life` seconds drops `goblin_drops` items of `goblin_rarity` (through loot.lua; on the ground or into the item box); otherwise it escapes. chaos.lua and bossevents.lua do not swap or buff it (`LootFilterSpawning`).
* **Item box editor** (Forge menu): the item selector now has a **Search** row (press select, type letters, Enter), a **Show** filter (all, weapon, armor, pet, mask, other, locked, unlocked), a **quality grade at least** row and *Clear filters*, shown as "[5 of 20 match]"; the filter runs a few items per frame. Below the item's own rows a **compare** readout shows the box item against the hero's equipped item of the same slot (the game's `GetEquipmentComparisonIndex`): rating, grade, max level, damage bonus and every non-zero stat slot with the difference. Settings `forgemenu.box_compare` and `forgemenu.box_search`. Not shown when nothing of that kind is equipped.
From other mods: `LootFilter.judge(item)`, `.grade`, `.kind`, `.rating`, `.tier`, `.run(apply)`, `.spawnGoblin()`.

## Defense layout (`layout.lua`)

`layout save <name>`, `layout load <name>`, `layout list|delete <name>|clear`, menu page **Defense layout** (four slots), settings `[layout]`. **Investigation result (read-only first, then implemented):** a defense is a `DunDefTower` actor with `Location`, `Rotation`, `UpgradeLevel`, `InstigatorController` and a base archetype (`GetBaseArchetype`); the hero's build abilities (`DunDefPlayerAbility_BuildTower`) carry the same archetype in `TowerArchetype`. `ServerActivate` and then `ServerRequestBuildTower(location, rotation)` on the matching ability builds one (the game summons it over a few seconds; calling `ServerCancel` right after cancels the summon). Loading builds one defense, waits until it exists, then the next, after `AllowTowerPlacementPosition` and the unit-cost check, so the game still charges mana and defense units, refuses bad ground and a defense without its build ability on your hotbar is skipped. Stops after `stop_on_fail` refusals. Saved: archetype, position, rotation, upgrade level. **Upgrade levels are not restored** (they cost mana per level in the game's own upgrade flow). Layouts are stored with `forge.store` (`layout-layouts.lua`), by default only loadable on the map they were saved on. Verified in game (32 and 64-bit): a Holy Cannon saved, sold, then rebuilt at the same position and rotation. Not verified: several defenses at once, other defense types (an Obelisk request was refused, probably for defense units), multiplayer.

## Save backups (tool page **Backups**, `server/ext/savebackup.js`)

Lua mods cannot read or write files (see Safety), so the automatic backup of `DunDefHeroes.dun` lives in the tool, not in a mod, and there is no in-game restore key. While the tool is open it watches for `DunDefGame.exe` appearing and copies `DunDefHeroes.dun`, `.dun.bak` and `SteamData\DunDefHeroes.dun` of each enabled build into `data\autobackups\<32|64>\<time>-game-start\` (a save that has not changed since the newest backup is skipped); only the newest N automatic backups are kept (`keep`, 1 to 200, default 10; manual and "pre-restore" backups are never pruned). **Restore** (page button or `POST /api/savebackup/restore`) is refused while the game runs, verifies every file against its stored checksum first, makes a "pre-restore" backup of what is there, then writes through temp files. Routes `GET /api/savebackup/state`, `POST /api/savebackup/config|now|restore|delete`. CLI for a script: `node server/ext/savebackup.js --backup [32|64|both]`. The game start is noticed within 3 seconds, so a backup is made as the game starts, not before it; the tool must be running. Tests: `node tests/savebackup-tests.js <work dir>` (28 checks), also in `tests/all.js`.

## Smoke test (`Smoke Test.bat`, `tests\smoke\smoke.js`)

`node tests/smoke/smoke.js [--build 32|64|both] [--keep-open] [--timeout 240]` (or double-click *Smoke Test.bat*) starts the real game for a build and runs a checklist; it runs only when you ask.
It backs up saves, forge.ini and settings.ini to `data\save-backups\smoke-<time>`, sets Bridge=1, starts DunDefGame.exe itself, brings its window to the front (the bridge only answers a foreground window), checks: loader and hooks live,
struct access, every mod file loaded without error, bridge, level and hero, spawn / give / mana, god toggle, loot commands (drop, re-roll, upgrade, junk, builds), menu open/close, the settings API (declare, set, clamp,
persist to settings.ini, reset), the dashboard file updating and parsing, the later mods (damage meter counting, key bindings, run mods, loot filter preview, layout, host panel: chat, difficulty change and restore, vote, scoreboard, push, a typed `!command`), the command whitelist, chaos x boss events x dashboard multipliers and their restore, a wave starting, no mod error and no crash report.
It writes `data\smoke-report.txt` (PASS/FAIL per check, the end of forge.log on failure), then closes only the process it started (matched by process id), restores forge.ini, settings.ini and the saves (verified byte for byte),
removes its bridge files and checks that Startup_INT.upk is unchanged. It refuses to run while a Dungeon Defenders process already exists. Offline tests of its helpers: `node tests/dashboard-tests.js <work dir>`.

## Things learned while building these (loader behaviour)

* `forge.find(path)` used to take about 0.16 s (it scanned all 240,000 objects with string compares); it now uses a name index and takes about 0.5 ms (the old behaviour is the fallback only for names that differ in letter case).
* A hook, command or timer gets 0.1 s of *Lua* time: the check runs every 20,000 Lua instructions, so a few slow native calls are fine but a long Lua loop is stopped.
* `forge.recall` / `forge.store` name their file after the running mod, which is the mod's name at load time and inside its own timers, but `command <name>` inside a console command and `bridge` inside a bridge script.
  Read stored data at load time or from a timer and keep it in a local (see `loot.lua`).
* Game arrays are 0-based in property paths: `obj:set(StatModifiers[0], 5)` is the first slot (the item box editor and the build apply use this).
* `Main.SpawnedEnemy` never fires. Use `forge.after(DunDefEnemy.PostBeginPlay, ...)` with `call:self()`; the game sets an enemy's health again right after that hook, so change health a moment later (a 0.25 s timer, see `bossevents.lua`).
  A `Main.WaveSpawnerCreateEnemy` call from Lua (`forge.call(main, WaveSpawnerCreateEnemy, spawner, template, loc, rot)`) returns the enemy and registers it with the wave.
* Set an item's fields *before* picking it up (`Server_Activate`): after the pick-up the game settles the values again.

## Crash reports

When the game hits a fatal error the loader writes `ForgeMods\crash-<time>.txt` next to the log: the exception and where it
happened, whether a mod's Lua code was running (which mod, hook or command, and the last game function it called), the last
40 game script functions that ran, the game's own error text, the installed mods and the end of `forge.log`. It names the
mod to switch off first. At most three reports are written per run. To test it: set `CrashTest=1` under `[Forge]` and call
`forge.crashtest()` from a mod (it crashes the game on purpose; remove the setting afterwards).

## Safety

Mods run in a sandbox: no files, no programs, no loading other code. Each hook, command or timer
has 0.1 s to finish and a mod's memory is capped at 96 MB. Struct and list access (`Structs=1`) additionally checks
every pointer, count and nesting level, and limits one call to 200,000 converted values. A hook that raises an error
20 times is switched off. Register hooks, commands and per-frame code when the file loads, not later. If the loader does not recognise the game build it turns itself off.

## Example mods

* `godmode.lua`: heroes take no damage; `god` toggles it (setting `godmode.enabled`).
* `glowunlock.lua`: lets hero colours go above 2.0 (the game otherwise sends you back to the menu).
* `skipmovies.lua`: cancels story movies; edit `keep` to allow some.
* `hud.lua`: on-screen panel with hero health and mana (settings: show, size, position, background); F5 refills mana.
* `cheats.lua`: console commands `spawn <Enemy>`, `give <template path>`, `mana <n>`.
* `customitems.lua`: your own items from a catalog; `item <key>` gives one.
* `heroprofiles.lua`: per-hero size, speed and colours at spawn.
* `maps.lua`: `maps`, `map` and custom missions (`mission <id>`).
* `trace.lua.off`: debug logging of console commands and level changes (rename to `.lua`).

## Test bridge (for automated testing)

With `Bridge=1` in `forge.ini`, a file dropped in `ForgeMods\bridge\<name>.lua` runs on the game thread
and its result appears in `<name>.out`. It is off by default. (It also runs in safe mode, which loads no mods.)
Injecting a key through the same hook path as a real one: `forge.call(forge.all("Console")[1], "InputKey", 0, "F5", 0, 0, false)` returns
whether the key was swallowed.

## 32-bit and 64-bit

`/api/mods*` and `/api/packs*` take `build` (`32` default, or `64`) as a query parameter or body field and work on
`Binaries/Win32/ForgeMods` or `Binaries/Win64/ForgeMods`. `POST /api/mods/copy {name, build, overwrite}` copies one mod
from `build` to the other build; `POST /api/mods/sync {build, dryRun}` copies missing or newer mods (never deletes,
forge.ini switches are not copied). Mods written to the 64-bit folder are loaded by the 64-bit loader only.
## Workshop page (offline): package index, compatibility check, safe mode

Open **Workshop** in the tool's top bar (`/workshop.html`). Code: `server/ext/workshop.js`; tests: `node tests/workshop-tests.js <work dir>`.

* **Packages**: cards for every `packages\*.forgemod` and `data\workshop\*.forgemod` (drop files there, drag one onto the page, or type a file path) with
  contents, a 32/64-bit compatibility verdict, Install / Update / Uninstall (all via the normal package API). `mod.json` may also carry `"tags"` and `"builds":["32","64"]`.
* **Index files** (all optional, same format, metadata only): `packages\index.json` (regenerate with the button or `node server/ext/workshop.js --generate-index`),
  `data\workshop\index.json` (hand written, adds tags/homepage/listed-only entries), `data\workshop\remote-index.json` (downloaded). Format:
  `{"schema":1,"packages":[{"id","name","version","author","description","tags":[],"mods":[],"builds":["32","64"],"file":"x.forgemod","sha256","url":"https://…","homepage":"https://…"}]}`
  (`GET /api/workshop/schema`). A GitHub-hosted index can be added by setting the index URL and ticking "Allow fetching the index"; both are off by default and only the list of names is fetched, never packages.
* **Compatibility check**: static analysis of every installed Lua mod in each build: hook/command/global/stored-key clashes, missing or disabled helpers (ForgeNet, ForgeMenu), load order (mods load in file-name order), sandbox and Lua 5.1 names, unknown `forge.*` functions, Structs=1 needs, hooks switched off by a failed engine check. Findings are sorted error, warning, note, each with a fix hint. It is a static check: forge.log is the final word.
* **Safe mode**: `[Forge] SafeMode=1` in forge.ini (loader loads no mods or hooks). "Disable all mods" writes `name=0` for every mod and saves the previous set in `data\safe-mode-state.json`; "Restore previous set" puts it back. Mod files are never deleted. Routes: `POST /api/workshop/safe/set|disable-all|restore {build}`.

## Profiler and replay files (tool pages **Profiler** and **Replays**)

The Profiler (`web/perf.html`, `server/ext/perf.js`) and Replays (`web/replay.html`, `server/ext/replay.js`) pages read two data formats that the Lua side (`perf.lua`, `replay.lua`) writes. The tool only reads them (as data, never run), clamps every field, and shows nothing it cannot validate. Both pages have a **Demo data** switch that shows generated example numbers, clearly labelled DEMO and never written to the game folder (generators: `generatePerf` in `perf.js`, `generateReplay` in `replay.js`).

### `ForgeMods\bridge\perf.json` (per-mod frame cost, rewritten about once a second while `Bridge=1`)
```json
{ "version": 1, "time": 1800000000, "uptime": 312.5, "window": 1.0, "frameMs": 16.4, "fps": 61, "totalMs": 1.9,
  "mods": [ { "name": "combathud", "avgMs": 0.42, "maxMs": 1.6, "hooks": 4, "calls": 300, "drawCalls": 60, "errors": 0 } ] }
```
`time` is epoch seconds of the write (a new value means a new sample), `uptime` seconds since game start, `window` the seconds the averages cover, `frameMs` / `fps` the whole frame, `totalMs` the sum of the mods (optional; computed when missing).
Per mod: `avgMs` and `maxMs` are milliseconds spent in that mod's hooks, ticks and draw callbacks per frame (average and worst frame in the window), `hooks` installed hooks, `calls` callbacks run in the window, `drawCalls` canvas draws per frame, `errors` errors raised in the window.
Limits: file under 512 KB, 200 mods, names up to 40 characters. `GET /api/perf?build=32|64[&demo=1][&n=120]` returns the checked numbers, a short in-memory history and the state (game running, bridge, mod installed, file age). Thresholds (warning and critical ms per mod, total, frame time, hooks, draw calls, history length, refresh rate) are set on the page, validated, and saved in the browser.

### `ForgeMods\replays\<id>.json` (one timeline per run)
`<id>` is 1 to 64 characters from `A-Z a-z 0-9 _ -` (for example the start time `20261215-153000`).
```json
{ "version": 1, "id": "20261215-153000", "started": 1800000000, "duration": 523.4, "map": "Dungeon Defenders - The Summit", "difficulty": "Hard", "build": "32",
  "players": [ { "name": "Aliz", "hero": "Apprentice" } ],
  "events": [
    { "t": 20.0, "type": "wave_start", "wave": 1, "enemies": 14 },
    { "t": 23.4, "type": "kill", "wave": 1, "player": "Aliz", "enemy": "Goblin", "damage": 212 },
    { "t": 31.0, "type": "death", "wave": 1, "player": "Aliz", "cause": "Orc" },
    { "t": 31.1, "type": "drop", "wave": 1, "player": "Aliz", "item": "Ember Staff", "rarity": "rare" },
    { "t": 40.2, "type": "mod", "mod": "chaos", "msg": "double enemy speed" },
    { "t": 52.9, "type": "error", "mod": "lootfilter", "msg": "attempt to index a nil value" },
    { "t": 80.0, "type": "wave_end", "wave": 1 } ] }
```
`t` is seconds since the run started. Types: `wave_start` (`wave`, `enemies`), `wave_end`, `kill` (`player`, `enemy`, `damage`), `death` (a player died: `player`, `cause`), `drop` (`player`, `item`, `rarity` one of junk, common, uncommon, rare, epic, legendary), `mod` (`mod`, `msg`), `error` (`mod`, `msg`). Unknown types and fields are ignored. Limits: file under 8 MB, 20000 events, 8 players, strings up to 60 characters (`msg` 200).
Routes: `GET /api/replays` (list), `/api/replay?id=` (one), `/api/replay/stats` and `/api/replay/summary` (time window, type, player and text filters; the summary is a Markdown bug-report text), `POST /api/replay/delete {build, id}` (refused while the game runs; only `replays\<id>.json` is touched).


## Wave scripts and the wave editor (tool page **Wave editor**, `server/ext/wavedit.js`, `web/wavedit-core.js`)
The page builds waves visually and saves them two ways: as a **mission** (through the normal Missions API: a custom entry cloned from a stock mission, last wave = number of waves) and as a **wave script**, a JSON file the in-game Lua runner reads.
Status: the editor, the file format and the checks are built and tested offline. The in-game runner that plays a script is a separate piece of work and has **not been tested in the game**; this section is the contract it implements.

**Where files live.** The editor keeps its library in `data\wavedit\scripts\<name>.json`. "Save" (setting *Copy to the game when saving*, on by default) also copies the script to `Binaries\Win32\ForgeMods\waves\<name>.json` and/or `Win64` (setting *Game builds to deploy to*; a build without a `ForgeMods` folder is skipped). A replaced file is first copied to `data\wavedit\backups\<32|64|library>\<name>-<time>.json` (the newest N are kept, setting 1 to 100). Nothing is written while the game runs. The Lua sandbox has no file access (see the Save backups section), so how the JSON text reaches the runner (a loader function or a generated copy) is up to the runner; the file name and format are the contract.

**Format** (`format` = `"forge-waves"`, `version` = 1; unknown keys are ignored by the tool, which writes only the keys below):
```json
{ "format": "forge-waves", "version": 1,
  "name": "ogre_rush",                 "title": "Ogre Rush",  "description": "text up to 400 characters",
  "map": { "tag": "XMOGRE", "file": "DD_Lev_02.udk" },      // mission tag and map; either may be empty (the runner then applies to the loaded level)
  "scaling": { "health": CURVE, "damage": CURVE, "count": CURVE, "speed": CURVE },   // for editing only; the runner uses waves[i].mult
  "waves": [ {
      "label": "", "bossWave": false,
      "buildSeconds": null,            // null = the level's normal build phase, otherwise seconds
      "spawnDelay": 0,                 // seconds after the wave starts before the first group begins
      "mult": { "health": 1, "damage": 1, "count": 1, "speed": 1 },   // resolved from the curves for this wave
      "groups": [ { "enemy": "Orc", "count": 10, "delay": 0, "interval": 0.8, "boss": false, "health": 1, "scale": 1 } ]
  } ] }
```
* `name`: 1 to 40 characters, lower case `a-z`, `0-9`, `_`, `-`; it is the file name. `title` 1 to 80 characters, one line. 1 to 200 waves, at most 24 groups per wave.
* `enemy`: one of `Goblin Kobold Skeleton Orc DarkElf DarkElfMage DarkElfWarrior Wyvern Ogre` (templates `DunDefArchetypes.Enemy<Name>`, the same names as `maps.lua` `replace`).
* Group: `count` 1 to 500 (before `mult.count`), `delay` 0 to 600 seconds after `spawnDelay`, `interval` 0 to 60 seconds between spawns (0 = all at once), `boss` (a boss for banners and stats), `health` 0.01 to 1000 (on top of `mult.health`), `scale` 0.1 to 10 (size).
* **How a runner plays a wave** (the contract): when wave `i` starts, for every group wait `spawnDelay + delay`, then create `max(1, round(count * mult.count))` enemies of that template, one every `interval` seconds (through `Main.WaveSpawnerCreateEnemy`, so the game counts them). Multiply enemy health by `mult.health * group.health`, damage by `mult.damage` (through ForgeMult), movement speed by `mult.speed`, size by `scale`. The wave ends when all its enemies are dead; `bossWave` and `group.boss` only drive banners. The final wave is the number of waves; build time comes from `buildSeconds` when it is not null.
* **Curves** (`CURVE`): `{ "type": "flat|linear|exponential|step|custom", "start": 1, "end": 1, "every": 5, "inc": 0.25, "points": [{"wave": 3, "value": 2}] }`. For wave `w` of `N`, `t = (w-1)/(N-1)`: flat = `start`; linear = `start + (end-start)*t`; exponential = `start * (end/start)^t` (both above 0); step = `start + floor((w-1)/every)*inc`; custom = straight lines between the points (sorted by wave, held flat before the first and after the last). Results are limited to health and damage 0.01 to 1000, count 0.1 to 20, speed 0.25 to 4 and rounded to 4 decimals. The tool writes the result of every curve into `waves[i].mult`.
* A script with problems is never written; the page shows every problem on its **Check** tab.

**Mission side.** *Add mission* / *Save mission + script* call `/api/missions/add` or `/update` with the tag, title, description, map and a few options (game mode, recommended hero level, XP multiplier, max players, always unlocked, special). The mission is only written into the game by **Apply to game**.

**Other languages.** The game loads `Startup_<LANG>.upk` for its own language, but `server.js` patches only `Startup_<DD_LANG>.upk` (INT by default). The Wave editor extension also patches every other `Startup_*.upk` it finds with the same custom missions, each built from that file's own original, when you press Apply (setting *Patch other languages on Apply*, on by default, with an optional list of languages) and puts all of them back on Restore (always). Backups of the originals are in `data\backup\Startup_<LANG>.upk`. The run is all or nothing: every language is built and read back first, nothing is written if one fails, and a failed write puts the earlier ones back. A Startup file that is neither the shipped original nor ours is not touched. The **Languages** tab shows each file (original / patched / not applied yet), applies or restores a selection, and *Verify all* reads every package back. Item edits from the main page are not copied to other languages. Tested offline on copies of INT and DEU; not tested in the game in another language.

Routes: `GET /api/wavedit/state`, `/api/wavedit/script?name=`, `/api/wavedit/langs`; `POST /api/wavedit/validate | import` (no writes), `save {script, overwrite?, deploy?, builds?}`, `delete {name, removeDeployed?}`, `deploy | undeploy {name, builds?}`, `config {config}`, `config/reset`, `langs/apply | restore {languages?}`, `langs/verify`. Every route that writes refuses while the game runs. Tests: `tests/wavedit-tests.js`.
