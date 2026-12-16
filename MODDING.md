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
* Example mods that declare settings: `godmode`, `hud`, `chaos`, `cheats`, `maps`, `heroprofiles`, `skipmovies`, `glowunlock`, `forgemenu`, and the infrastructure mods `perfprobe`, `replay`, `waves`, `crashguard`, `selftest` (their declarations are read by the tool's Settings page like the others).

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

### Crash guard (`crashguard.lua`, loader)

A crash loop (a mod that crashes the game every time it starts) is broken automatically. When the previous start left `forge.booting` behind **and** a crash report (`crash-*.txt`) was written after that start (a closed or killed game writes no report and is never blamed on a mod), the loader decides before any mod loads:

* the mod named by the report ("Lua code from the mod X was running", also for a console command it names the file that defines it) is switched off; if no mod code was running, the newest mod file changed since the last good start is switched off (a crash with no mod involved and no changed file switches nothing off);
* at most `max_disabled` (3) mods are switched off this way; `crashguard` itself is never switched off;
* the list is kept in `ForgeMods\crashguard.json` (`disabled`: mod, time, reason, crash report; `history`; `lastGood`, the last start that survived the boot window). The log says `CRASHGUARD: ...`, the mod loader says `Mod X is switched off by the crash guard`, and `crashguard.lua` prints the same lines again once the mods are up and shows a banner in the game (setting `notify`) and a **Crash guard** page in the Forge menu (More);
* a mod whose file is edited after it was switched off is tried again (`retry_on_edit`); `crashguard restore <mod|all>` (or the menu row) releases it and reloads the mods; `crashguard disable <mod>` switches one off by hand; `crashguard history`.

Settings (`settings.ini [crashguard]`, read by the loader at start, shown on the Settings page): `enabled` (true), `max_disabled` (3), `retry_on_edit` (true), `notify`, `reload_on_restore`. `forge.ini [Forge] BootCheckSeconds=20` (5 to 120) is the length of the boot window shared with the boot guard.

Tested in the game in both builds with `forge.crashtest()` (`CrashTest=1`): a mod crashing 4 seconds after it loaded was switched off at the next start (reason: its Lua code was running), the game then started normally; `crashguard restore` released it; a crash with no mod code running switched off the newest changed mod; a start that was killed with no crash report switched nothing off. Not covered: a crash after the boot window (20 seconds by default) and a crash that no mod file explains.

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
    wave timer; the fight ends through the level's own `BossDied` event (when the boss is dead the level stops its other spawners).
    **Boss completion (32-bit, 2026-12-15):** `fire("TestSpider")` (a level test hook, it skips the 15 s timer) spawns the Spider Queen (3.6M health; one hit is capped at 3M, so it takes two);
    when she dies the level removes its Spiders and Squire bots (its own `BossDied`), the other spawners go on. Nothing in the level or the missing parent flow shows a victory, and `FinishArea1` alone does not either
    (it plays the hero cutscene chain; nothing visible happened here without the parent flow). `maps.lua` now closes the level itself: it remembers the boss (an enemy named Queen/Boss or with 1M+ health) and when it is gone it fires
    `FinishArea<N>` after 3 s and calls `DunDefGameReplicationInfo.DoLevelVictory` after 6 s (the HUD shows VICTORY, `pvpscore`, `replay` and `hostpanel` print their end-of-level results). Setting "Win scripted levels" (`scripted_victory`, default on) switches it off.
    The level's `BossDied` cannot be hooked (Kismet runs natively, a hook on `SeqAct_ActivateRemoteEvent.Activated` never fired), so the boss is polled once a second on scripted levels only. `Maps.finishScripted(why)` ends a scripted level by hand.
  * If a scripted level still has no hero afterwards, the older fallback applies (starts on, `GameInfo.RestartPlayer`, setting "Fix levels with no hero").
  * **EmeraldCity** is a normal wave level (full PerLevelWaveSpawners prefab, `StartCycle`, `LevelVictory`). The hero spawns unaided; skipping
    the build phase started a wave of 164 enemies (Goblin, DarkElf, Orc, Wyvern, DarkElfMage). Nothing to fix.
  * **Frostdale** (`Frostdale.upk`, no `DD_` prefix) is an early scripted "Monster Fest" / Delivery level, and the stock file has `WorldInfo.GameTypesSupportedOnThisMap = [null]` (the only null entry among the 171 maps), so the game starts no GameInfo:
    `WorldInfo.Game = nil`, no GRI, no hero, 8 PlayerStarts and one controller. It is NOT the level of the missions `SPECSV` / `SPECS3` ("Frostdale 'Hold/Capture The Flag' PvP"): those load `DD_SnowyVillage2` / `DD_SnowyVillage3`
    (a different file; `GameInfoClassOverride` `CTF_GameInfo` / `CTF_MultiFlag_GameInfo`) and no mission entry has `Frostdale.udk` as its file. `?game=` through `LoadLevel` and `ServerTravel` is ignored, the console `open` does nothing and
    `PlayerController.ClientTravel("Frostdale.udk?game=UDKGame.Main")` crashed the game (access violation at `DunDefGame.exe+0x371778`, a null read).
    **Fixed with a patched COPY (2026-12-15, 32-bit, `research/limits/frostdale.md` section 7):** `node server/mapgen/patchmap.js research/limits/frostdale-recipes/FG_Frostdale.recipe.json --out <dir outside the game>` writes `FG_Frostdale.upk`
    (75 MB; list set to `DunDefSpecial.GameInfo_Delivery`, one export changed, a new GUID); copy it into `UDKGame\CookedPCConsole` BEFORE the game starts and `map FG_Frostdale` loads it (`map Frostdale` does too once the Maps setting "map Frostdale uses FG_Frostdale" is on; default off, because with the file missing the level load fails and the game returns to the menu).
    Result: no crash, `WorldInfo.Game` is `GameInfo_Delivery`, the game spawns the hero by itself (also with `maps.lua` scripted starts off), `maps.lua` fires the level's own StartArea / SetupEnemiesArea / SpawnEnemiesArea events and enemies (SharkMan ...)
    arrive. The level is scripted, like CrystalArea1: there is no wave counter and no build phase. `FG_FrostdaleCampaign.upk` (plain `Main` game) works the same. **Every load shows a modal message box "Attempted to load official map in a non-official manner"**
    (a Windows message box of class `#32770` shown by the game's native code; the game is frozen behind it, so no Lua runs and it cannot be dismissed from a mod; the stock `Frostdale.upk`, `CrystalArea1` and a renamed copy of `CrystalArea1` do not show it, a copy of Frostdale with only the name and GUID changed does, whatever the name). Not removed, but it is dismissed with a real mouse click on its OK button by `tests/smoke/dialog.ps1 -ProcId <pid> -Action click`; `node tests/smoke/smoke.js --build both --frostdale` does that and plays the level (2026-12-16, 32 and 64-bit: game type `GameInfo_Delivery`, hero, scripted events, only SharkMan enemies, **no boss ever spawns** (firing `BossSTart` does nothing), victory only when forced with `Maps.finishScripted`, `forgeleave` back to the menu; see `research/limits/frostdale.md` section 8).
    The mission entry is not wired in (no menu entry). `ClientTravel("MenuLevel")` is the way back out of a level with no GRI.
  `as=TAG` borrows a mission's settings but changes none of this.
* New level geometry: there is no editor or cooker, but the offline generator `server/mapgen` (`node tools/mapgen-cli.js build level.json`) writes a complete map package from a JSON description
  (floor/wall blocks, spawns, crystal, nav mesh, lights; `docs/maps-schema.md`). **Tested in the real game (32 and 64-bit, 2026-12-15, `research/newmaps/05-ingame-results.md`):** the file loads with `map <stem> 0 as=CAMPFF`,
  the hero stands on the generated floor, enemies spawn at the generated points, walk to the crystal and the wave ends. Limits: copy the `.upk` into `UDKGame\CookedPCConsole` BEFORE the game starts (a file added while it runs is not found), towers can be built anywhere (no
  allowance volumes), no menu mission entry yet. Do not call `forge.find` with a path that does not exist (it crashed the loader once).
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
`ModTool\packages\forge-starter-2.3.forgemod` holds all 61 mods (installs into the 32 and 64-bit builds).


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
  **Look and feel (2026-12-16 polish round).** Title bar with a page icon, a breadcrumb (`Forge menu > Mod settings > Damage meter`) and a Back button; the panel fades in and
  out and pages slide a little (setting `fade`); a selected row has a bar and a lit background, the rows hold their name on the left and the value on the right (a switch is a
  small ON / OFF pill, a number a `<` `>` pair with a bar under the value that you can click or drag, a choice a `<` `>` pair, a key a key cap, a sub page a `>`); a value that
  differs from its default is drawn in the title colour; section headings (the `group` of a declared setting) are skipped by the cursor; a scroll bar with arrows and a
  "1-12 of 31" counter appear on long pages; long text is cut with `...` (the full text is in the hint line); a help footer shows the **current** key bindings (taken from Key bindings, so
  a rebound key shows up; setting `keyhelp`); the first time the menu opens a short welcome card shows (setting `welcome` turns itself off, Help and tips brings it back);
  the menu sizes itself to the screen (fewer rows on a small one, at least 1.0 times the base text size). Pages: **HUD layout** (below), **Help and tips**, **More** now in groups
  (Gameplay, Loot and building, Screen, Together, Tools) with a one-line description each. Colour themes `gold`, `ocean` and `crimson` carry more colours now (`head`, `on`, `off`, `dim`,
  `good`, `bad`); the status panel, the run line and every other overlay take the theme colours.
  Row fields (all optional except `label`): `kind` (`"bool"`, `"num"`, `"enum"`, `"key"`, `"action"`, `"info"`), `name` and `value` (functions), `on`, `frac` and `setFrac(f)` (a number bar),
  `header = "Section"` (a heading row), `chev = true` (a `>` arrow), `modified`, `danger = true`. Without them the menu splits a label at its last `": "` into name and value and guesses the kind
  (`on` / `off` / `yes` / `no` become a pill), so every existing page looks right unchanged. `ForgeMenu.page("Title", build, { group = "Gameplay", info = "one line" })`
  puts a page into a group of the More page; without it the page lands under "Other" (the groups of the built-in pages are in `PAGE_META`). `ForgeMenu.goto_("ms:damagemeter")` jumps to a page.
* **HUD layout** (`HudLayout` in `forgemenu.lua`, Forge menu > HUD layout). The game's own HUD fills the top left ("Next enemies"), the top right (wave and units), the hotbar and the bottom right,
  so overlays placed by fixed numbers used to overlap each other (status panel, efficiency overlay, damage meter, run line, run modifiers and the PvP panel all sat between y = 200 and 400).
  Now every on-screen panel of the mods asks for its place once per frame: `local x, y = HudLayout.place(id, nsc, canvasW, canvasH, boxW, boxH, freeX, freeY)` (canvas pixels; `nsc` is
  `GetNudgedScaleTo768(0.5)`; the box is what you are about to draw; `freeX, freeY` is where your own position settings would put it) and draw there. In **stack** mode (default) the
  panels that are on screen are lined up without overlap in four zones: the left column under "Next enemies" (wave preview, status panel, efficiency overlay, damage meter, run line; a
  second column starts when the first is full), the bottom left above the hotbar (mana and cooldowns), the centre top (notice, spectator line, boss banner, custom boss bar, toasts, wave summary,
  moved aside when a second left column reaches under them) and the right column below the game's wave panel (minimap, run modifiers, PvP-lite panel). A panel that stops drawing frees its
  place after 0.4 s. In **free** mode the mod's own position settings (`x`, `y`, `corner` ...) are used. Both modes add the shift (`<id>_dx`, `<id>_dy`, pixels at 1024 x 768) from the
  HUD layout page, which also shows each panel's size setting and on / off switch; while the page is open every enabled panel is drawn as a labelled box at the place it would take
  (so you can arrange panels that have nothing to show yet) and the menu panel moves to the bottom of the screen. Settings: `[hudlayout]` (`<id>_mode`, `<id>_dx`, `<id>_dy`, written by the
  menu; they are declared in a loop, so the tool's Settings page does not list them). Without `forgemenu.lua` (or an old one) `HudLayout` is nil and a mod falls back to its own position
  (`if HudLayout then ... end`). Ids: `wave`, `status`, `eff`, `meter`, `rogue`, `mana`, `notice`, `spectate`, `banner`, `bossbar`, `toast`, `summary`, `minimap`, `runmods`, `pvp`;
  `HudLayout.widgets()` lists them, `HudLayout.positions()` the last computed boxes, `HudLayout.measure(canvas, text, scale)` the width of a text (the canvas' `TextSize`, cached),
  `HudLayout.reset(id)`. `ForgeMenu.flash(text)` shows as a notice in the centre top while the menu is closed. Offline test: `node tests/menu-tests.js` (every page at four screen sizes, keys,
  rebinding, welcome card, fade, themes, panel stacking and the game's HUD zones, against a fake canvas; needs a Lua 5.4 interpreter).
* Cost: the menu draws about 140 canvas calls on a short page and about 250 on a settings page (about 2 and 3 to 6 ms per frame while it is open, nothing while it is closed; the canvas' text
  routine is the expensive part, about 50 microseconds per call); `S.declared()` costs 3 ms and is cached for 2 s.
* Item box from Lua: `local box = hm:array("ItemBoxEquipments")` (hm from `forge.call(pc, "GetHeroManager")`), then `box[i]:get/set(...)`, `box:remove(i)`.
  Changes are saved with the hero when the game saves.
* The **Run mods**, **Loot filter** and **Defense layout** pages are under More (sections below).
* `chaos.lua`: random modifier at the start of every wave (`chaos on|off|now|list`, also a menu page): enemy swaps, health/damage multipliers, sprint. Host only.
* `forgenet.lua`: `ForgeNet.mode()` (0 single, 1 dedicated, 2 hosting, 3 client), `isHost()`, `isClient()`, `localPC()`, `players()`, `first(Class)`, `controllers()`, `forget()`,
  `isLocalPawn(pawn)`, `hostOnly(name)`. God mode only protects your own hero. Host-only (refused with a log line on a client):
  `spawn`, `drop`, `map`/`mission`, `chaos on|now|<n>`, `boss on|now`, and the per-wave chaos and boss events.

### Multiplayer: what was found (updated 2026-12-15, evening: it works)

* **Real two-player play works** on loopback with two game windows (32-bit host, 64-bit client), see "What the real game does" in the Multiplayer join helper section and `docs/multiplayer.md` 8b.
  The cause of the earlier "no net driver / no port" was the engine's always-on Steam net driver flag; the loader call `forge.netdriver("ip")` (set by `forgejoin.lua`) turns it off.
* **Two windows:** a second game window started while the first has the focus sits at the splash because Direct3D 9 keeps its device "lost" until its window is the foreground window (the game retries in a sleep loop). Bring it to the front and it continues, or set `Background=1` in forge.ini (borderless window, see INSTALL) and both windows run at once. A game that is already running keeps ticking and answering the bridge behind other windows either way. (The earlier theory of a lock in the Steam layer was wrong.)
* **Host side.** The game's own menu path (Play Online > Open > Private Match) or `forgehost start` give `NetMode` 2 and UDP 7777. `WorldInfo.ServerTravel("...?listen")` from a level that has a game mode drops `?listen` and stays NetMode 0; `ClientTravel("<Map>?listen", 0, false, nil)` from a menu level hosts.
* **Mod logic in a real game.** `tests/lua/forgenet_test.lua` (run by `node tests/forgenet-tests.js`, needs a plain Lua 5.4: `loader/build/test/lua.exe`, or `LUA_EXE`) loads the real mods against a fake forge API and checks modes 0-3, two players on a host, per-player god mode,
  host-only commands as client and host. The real game then showed things the fake API could not: all pawns and controllers have the **same path**, so `path()` cannot identify a player. `ForgeNet.isLocalPawn` and the `hostpanel` roster use object identity (`==`) and `obj:id()` now.
  Seen with two real players: `spawn` on the client refused and nothing spawned, on the host an enemy that the client also had; `chaos now` refused on the client, working on the host; the host's `hostpanel` pushed mod settings to the client.
  `CurrentGameDifficulty` changed by `host diff` did **not** reach the client in the Tavern. Chaos / boss multipliers are host-side `Main` values; their effect on the client's view over a whole wave was not observed.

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

`layout save <name>`, `layout load <name>`, `layout list|delete <name>|clear`, menu page **Defense layout** (four slots), settings `[layout]`. **Investigation result (read-only first, then implemented):** a defense is a `DunDefTower` actor with `Location`, `Rotation`, `UpgradeLevel`, `InstigatorController` and a base archetype (`GetBaseArchetype`); the hero's build abilities (`DunDefPlayerAbility_BuildTower`) carry the same archetype in `TowerArchetype`. `ServerActivate` and then `ServerRequestBuildTower(location, rotation)` on the matching ability builds one (the game summons it over a few seconds; calling `ServerCancel` right after cancels the summon). Loading builds one defense, waits until it exists, then the next, after `AllowTowerPlacementPosition` and the unit-cost check, so the game still charges mana and defense units, refuses bad ground and a defense without its build ability on your hotbar is skipped. Stops after `stop_on_fail` refusals. Saved: archetype, position, rotation, upgrade level. **Upgrade levels are not restored** (they cost mana per level in the game's own upgrade flow). Layouts are stored with `forge.store` (`layout-layouts.lua`), by default only loadable on the map they were saved on. Verified in game (32 and 64-bit): a Holy Cannon saved, sold, then rebuilt at the same position and rotation. Not verified: several defenses at once, other defense types (an Obelisk request was refused, probably for defense units), multiplayer. `Layout.place(name, list)` builds a list of `{a, x, y, z, yaw, pitch}` entries that is not a saved layout (used by `blueprint.lua`), `Layout.progress()` returns the running job.

## Main menu logo (`forgelogo.lua`, package `FG_ForgeLogo.upk`, `tools/build-logo.js`)

An original Defender's Forge logo (shield, crystal and anvil in gold on navy, the name, a small "MOD LOADER" line and the version) is drawn on the title screen and on the main menu. Screenshot: `docs/screenshots/ingame-main-menu.png`. Game art is not used or traced; the art is `assets/logo.svg` plus the title text.

**What it does.** Console `forgelogo` (`on`, `off`, `style texture|vector`, `pos <place>`, `scale <n>`, `reload`, `release`, `perf`, `status`) and Mod settings > "Defender's Forge logo": `enabled`, `style` (texture or vector), `position` (top_right, top_left, top_center, bottom_right, bottom_left, bottom_center, center; default top_right, which keeps clear of the game's own title and buttons at 1280x720 and 1760x990), `scale` (1.0 = 34 % of the screen height wide), `opacity`, `show_version`, `animation` (slow fade in, a gentle pulse and a pale light sweep), `watermark_in_game` (a small faint copy in the tavern and in levels, off by default), `watermark_position` (default top_center), `watermark_opacity`. The Settings page of the tool reads the same ten options from the Lua source.

**Two looks, same size and place.** `texture`: the picture in the optional package `UDKGame\CookedPCConsole\FG_ForgeLogo.upk` (below). `vector`: about 90 canvas boxes and two lines of text (0.3 ms per frame), no package. The vector look is used by itself when the package is not installed, cannot be loaded, or cannot be kept alive, so the mod never needs the package.

**Which screen.** The mod listens to the game's Scaleform scenes (`DunDefUIScene.PostRender`, sampled ten times a second, one clock read per scene and frame). It shows only while the scenes are `UI_TitleScreen` and `UI_MainMenu` and fades out for any other (`UI_CharacterSelect`, `UI_HeroSelection`, `UI_DLCBillboard` ...), so it never covers a button or a dialog. A level HUD (`UI_PlayerHUD`, `UI_GlobalHUD`) means "in a level" (watermark only). While the Forge menu is open a logo that would overlap its panel (the left side; top_center, bottom_left ... ) steps aside. Drawing is `DunDefViewportClient.PostRender`; measured 0.07 ms per frame in both builds (4 canvas calls for the texture look, 10 while the light sweep passes).

**The package (`node tools/build-logo.js ...`).**

| command | what it does |
|---|---|
| `render [--png out.png]` | draws the logo with headless Edge or Chrome on black and on white and derives the alpha from the two shots (`assets/forge-logo.png`, 1024x512, committed, so this step is optional) |
| `build --out <dir>` | texture import (DXT5, 11 mips, sRGB, clamp, UI texture group) into `<dir>\FG_ForgeLogo.upk` (about 700 KB, repeatable byte for byte; refuses a folder inside the game folder). The committed copy is `assets/logo/FG_ForgeLogo.upk` |
| `install` | copies it into `UDKGame\CookedPCConsole`; refuses while the game runs, never replaces a `FG_ForgeLogo.upk` it did not install, records the md5 in `ModTool\data\logo-installed.json` |
| `uninstall` | removes it again; refuses if the file was not installed by the tool or was changed since |
| `status` | installed, md5, game running |

The package is read when the game starts: install it with the game closed. The `FG_` prefix keeps it apart from the stock files and it is the only file the logo adds to the game folder. To remove everything: `node tools/build-logo.js uninstall` (or delete `FG_ForgeLogo.upk` by hand) and switch the mod off (`forgelogo=0` under `[Mods]` in `forge.ini`) or delete `forgelogo.lua`. The package system (`.forgemod`) only ships Lua files, so the package is installed with this command, not through the Workshop page; there is no button for it yet.

**What the game taught (found while making it; all of this matters for any mod that wants a custom texture on the Canvas).**
* `forge.find` only finds loaded objects, but the engine's own loader can be called: `forge.call(forge.all("Console")[1], "DynamicLoadObject", "FG_ForgeLogo.FG_ForgeLogo.ForgeLogo", forge.find("Engine.Texture2D"), true)` returns the texture from a loose package in `CookedPCConsole` (the package must exist when the game starts; a stock package like `DunDefEntry.TheWorld` loads the same way). The path has the package name twice: the tool's package has a `Package` object named like the file and the texture sits inside it. Never pass a nil or wrong class (a missing `forge.find("Core.Texture2D")` gave a null class and crashed the game); the last argument `true` makes a missing package return nil.
* A package made for embedding in a map has its exports marked ForcedExport; in a standalone package those objects are never created (the load returned nil). `build-logo.js` clears the flag on every export (`eflags` 0) and keeps the package flags of stock content packages.
* **The game's garbage collector crashes the game while a loaded texture is being drawn and nothing references it.** The engine collects every 30 seconds (`Engine.TimeBetweenPurgingPendingKillObjects`); `WorldInfo.ForceGarbageCollection(false)` reproduces it within 4 seconds, a full purge `ForceGarbageCollection(true)` hides it. Objects flagged `RF_Standalone` are not kept in the game (only in the editor), and setting `RF_DisregardForGC` on the texture and its package chain did not help. What works: a reference from a rooted object. The mod stores the texture in `DunDefEngine.WeightMapPlaceholderTexture` (a terrain texture slot; the game has no terrain) and puts the old value back with `forgelogo release`. After that natural and forced collections, level changes and the tavern ran without a crash (32 and 64-bit).
* Load the texture from a timer (`forge.every`), not from inside the render hook; `Canvas.DrawTile(tex, w, h, 0, 0, texW, texH)` with the plain 7 arguments, alpha from the picture and `SetDrawColor` for tint and opacity. Passing the optional colour and blend arguments of `DrawTile` crashed the game, so the light sweep is a second plain `DrawTile` of a narrow UV strip in a pale tint.
* `forge.after("DunDefUIScene.PostRender", f)` with `call:self():class()` names the Scaleform scene being drawn.
* Screenshots: exclusive fullscreen shows only on a real screen capture of the front window; in windowed mode `PrintWindow` (flag 2) captures the game window by itself.

Not verified: other aspect ratios than 16:9, 1920x1080 (the test PC's screen is 1760x990; the placement is relative to the screen height), a hero with a very different UI scale, the Linux build, other languages' menus (the scene class names are the same in every language), and a game that was started with the package installed but `Structs=0` (the reference is a plain object property and does not use structs; not run).

## Quality-of-life mods (`itemsorter.lua`, `shoppinglist.lua`, `blueprint.lua`, `effoverlay.lua`, `minimap.lua`, `heroswap.lua`, `resume.lua`)

Seven mods, each a single file in `mods\` (both builds identical). Every option is declared with `forge.settings.declare` (label, min, max, step, description), so it shows in the Forge menu > Mod settings and in the tool's Settings page (checked with the tool's own parser: 16, 10, 9, 20, 23, 4 and 8 settings, all read in full); every mod has console commands, a Forge menu page (More > ...) and clear `forge.log` lines. All game calls are wrapped in `pcall`; a failure stops the action and says so, it never changes the item box, the save or the level half-way. Load order: `blueprint`, `effoverlay` and others load before `forgemenu`, so their pages are queued with the `onForgeMenu(fn)` helper (see `layout.lua`), and their hotkeys are registered one second after load, when `forgekeys.lua` exists.
Measured cost in the 32-bit game (one level, 4 to 15 markers, 1 to 2 defenses): `minimap` 0.6 to 0.7 ms per frame with its default of 16 markers (about 0.03 ms per draw, so each marker costs about 0.03 ms; lower `max_markers` to taste), `effoverlay` 0.17 to 0.30 ms per frame, everything else under 0.01 ms per frame. Together about 1.0 ms of the 1.5 ms allowed. Both overlays use a draw budget (a hard cap of canvas calls per frame), read positions a few times a second, and register things from spawn events instead of scanning the world (`forge.all` costs milliseconds).

### Item sorter (`itemsorter.lua`, console `itemsorter`, menu **Item sorter**)
`itemsorter sort [preset]`, `preview [preset]`, `undo`, `fav|unfav <n|filter>`, `tag <n|filter> <tag>`, `untag`, `lockfav`, `list [filter]`, `presets`, `status`, `clean`, `help`; alias `sortbox`. Presets: `type`, `level`, `quality`, `rating`, `stat`, `damage`, `name`, `favourites`, `custom` (setting `custom_order`, a comma list of keys `fav tag type level maxlevel quality rating stat damage name`, a leading `-` is high to low). Filters (all words must match): `weapon armor pet mask other`, `junk..legendary` (a trailing `+` = at least), `fav nofav tag:<name> untagged locked unlocked rating>=N lvl>=N all`.
* **The sort is real.** The item box is `DunDefHeroManager.ItemBoxEquipments`; setting that list to the same objects in a new order works and the game keeps it (`RefreshItemBoxEquipmentLists` is called afterwards). The sort reads the items in small steps (`step_ms`, never near the 0.1 s limit of a command), changes nothing until every item is read, then writes the order once and reads it back: if the count, the set of items or the place of a locked item differs, the old order is written back and the sort reports a failure. A non-destructive **view** (`preview`, the menu rows) shows what a preset would give.
* **Locked items are never moved.** They keep their exact index; unlocked items are poured into the free places in sorted order. An item whose lock flag or identity (`EquipmentID1`:`EquipmentID2`) cannot be read stays where it is. This rule has no setting.
* **Undo:** the item identities of the order before the last sort are kept (and saved in `data\itemsorter-undo.lua`); `undo` restores that relative order (new items go last, locked ones stay).
* **Favourites and tags** are stored by item identity in `data\itemsorter-marks.lua` (survive sorting, restarts and selling other items). Tags come from the setting `tag_list` (default keep, sell, trade, build, gift). The menu view: Enter toggles the favourite, left/right cycles the tag. `lock_favourites` makes `fav` also lock the item with the game's lock; nothing is ever unlocked by this mod.
* **Automatic:** `auto_sort_wave` (after every wave), `auto_sort_new` (a few seconds after the box grew). Host / single player only.
* The new order is saved by the game when it saves the heroes, like any item box change. From other mods: `ItemSorter.sort(preset)`, `.undo()`, `.view(preset, cb)`, `.fav(id, bool)`, `.isFav(item)`, `.tagOf(item)`, `.busy()`.
* Verified live (32-bit and 64-bit): sort by type, quality, rating with 5 locked items kept in place, undo, favourites and tags persisted in the data file and shown after a sort, `lockfav`, auto sort when items arrived, the menu page and its view driven by injected keys (32-bit). Not verified: a box of several hundred items (the step logic is the same, the time limit was only exercised with about 20 items), tags across two different heroes.

### Shopping list (`shoppinglist.lua`, console `shop`, menu **Shopping list**)
`shop add <word> [weapon|armor|pet|mask] [rare+] [xN]`, `list`, `remove <n>`, `clear`, `check`, `missions [n] [difficulty]`, `why <n>`, `go [rank] [difficulty]`, `observed`, `reload`.
* **What the game's data allows (read at run time, nothing is shipped):** one global equipment drop table (`DunDefHeroManager.EquipmentDropEntries`, 101 entries: template, relative weight, the quality it needs, the difficulty window) and 142 missions (`CampaignLevelEntries`) that only scale it (equipment quality multiplier, additive quality, weighting, experience, waves). **There is no per-mission "drops item X" list in the game data**, so the mod does not pretend to have one.
* **The model:** the chance of a want in one drop = weight of its matching entries that are allowed at the mission's quality and the difficulty / weight of all allowed entries. A mission's quality index = its equipment quality multiplier + additive quality x the game's own difficulty factor (`MapAdditiveDroppedEquipmentQualityDifficultyMultipliers`; Ruthless uses the Ruthless fields), times the setting `quality_scale`. This ranks missions against each other and opens the high-quality entries; it is **not** the exact number the game rolls with. The rare entries' `MinimumRarityThreshold` is not modelled (`shop why` shows it). `rank_by`: `chance_run` (chance per drop x waves), `chance`, `quality`, `observed`.
* **Observed data:** a hook on dropped items records the quality the game itself reports (`LastItemDropQuality`) per mission and difficulty (`shop observed`, `data\shoppinglist-observed.lua`); `rank_by = observed` uses the best seen value.
* `check` (and after every wave) counts matching items in the item box and ticks wants off. `go` starts the chosen mission through `Maps.run` (the `map` command; `maps.lua` now exports `Maps.run(text)` and `Maps.DIFF`) at the planned difficulty plus the words in `go_modes`.
* Verified live (32-bit; 64-bit for add, missions): the table and missions are read in about 0.3 s in steps; wants matched (`katana` = one entry `BroadswordStyle4`, `pristine armor` = four entries); rankings changed with the difficulty; `shop go` loaded the best mission. Not verified: whether the ranking matches real drop frequency (no long runs were played); observed drop recording (no real enemy drop happened during the tests).

### Defense blueprints (`blueprint.lua`, console `blueprint`, menu **Blueprints**)
`blueprint save <name> [note]`, `place <name> [here|saved] [rot=0|90|180|270] [mirror]`, `cost <name>`, `info`, `list`, `delete`, `rename <old> <new>`, `note <name> <text>`. Built on `layout.lua` (which gained `Layout.place(name, list)` and `Layout.progress()`): the same one-defense-at-a-time placing through your own build abilities, the game charges mana and defense units, refuses bad ground, host only. A blueprint stores positions relative to where you stood, so `place here` builds around you, `rot` turns it in steps of 90 degrees (positions and facing) and `mirror` flips it. `cost` reads the real cost of each build ability (`GetCostToActivate(true)`) and the free defense units (`GetMaxTowerUnits - GetCurrentTowerUnits`) and prints the total against your mana, how many of the first defenses you could build right now and which need an ability that is not on your hotbar; with `check_cost` (default on) `place` refuses to start when the mana is short. Upgrade levels are saved but not rebuilt (as in `layout.lua`). Verified live (32 and 64-bit): save, cost (40 mana, 4 units, 56 free), place around the hero at 90 and 180 degrees and mirrored, with the position and yaw checked against the maths (offset (300,100) became (-100,300), yaw +16384). Not verified: blueprints with several defense types, a refused placement mid-way, multiplayer.

### Efficiency overlay (`effoverlay.lua`, console `eff`, menu **Efficiency overlay**)
Rows per kind of defense (or per defense): mana spent, damage dealt, damage per mana, a bar, totals and suggestions. Mana spent = the build ability's cost read when the defense appears + the cost of each upgrade (read just before `DunDefTower.DoUpgrade`); repairs, refunds and your own ability mana are not counted. Damage = `DamageAmount` of `DunDefEnemy.TakeDamage` when the causer is a defense or a projectile owned by one (optional "Exact damage" trims overkill). **Two defenses of one kind have the same path text** (the game's instance number is not shown), so a defense is identified by its position. Suggestions (setting): a type with much less damage per mana than the best one, and a type that has stood long enough and done nothing. Commands: `eff`, `on`, `off`, `reset`, `report`, `perf`. Settings: when to show (always, build phase, combat), position, size, opacity, rows, grouping, order, scope (level or wave), exact damage, own defenses only, refresh, draw budget, colours. Verified live: 32-bit with real tower fire (2 Holy Cannons, 5 hits, 262 damage, 80 mana) and 64-bit with a forced hit (77 damage attributed to the tower). Not verified: upgrade costs (no upgrade was run), projectile-based defenses, multiplayer (`own_only` compares controller path text, which may match another player's controller), a 64-bit tower killing a real enemy (the enemies spawned by the test did not take any tower damage there). Support towers show "no damage"; the overlay does not know what they are for.

### Minimap (`minimap.lua`, console `minimap`, menu **Minimap**)
A radar, not a picture of the level: the engine gives mods no top-down render, so the background is a plain panel and everything is drawn relative to you (north up, or turning with your view with `rotate`). Markers: enemies (red), bosses (magenta, bigger; the boss class is told by its `CurrentBreakpoint` property), other players (green), the crystal (`DunDefCrystalCore`, gold), your defenses (blue, off by default), dropped items (off by default); markers outside the range are pinned to the edge. Settings: shape (square or round, the round map costs a few strips), corner and offsets, size, zoom (game units to the edge), opacity, marker size, rotation, what to show, `max_markers`, refresh, draw budget, border, colours, hotkey. The default corner is the right edge below the game's wave panel (the game's own HUD is drawn over the canvas, so a map under it is hidden). Verified live (32 and 64-bit): enemies, boss and crystal markers, 0.25 to 0.7 ms per frame, a screenshot of the square map in the 32-bit game. Not verified: the round map visually in a live level, rotation direction against the real camera (the formula is the engine's yaw convention), other players, 4-player levels.

### Hero swap (`heroswap.lua`, console `heroswap`, menu **Hero swap**)
`heroswap` lists the loaded heroes, `heroswap <n|name>` chooses one for the **next** level, `heroswap now [n|name]` chooses one and restarts the current mission with it (asks twice within 10 seconds because the run in progress is lost), `heroswap clear`. **What was found:** the game's hero change is `DunDefHeroManager.SetActiveHero(hero, localPlayer, false)`; `maps.lua` already calls it for the first hero before every level it loads, and now calls it for the hero `HeroSwap.chosen()` returns. Calling it inside a running level only half-applies (the controller's `myHero` changed and the pawn's ground speed changed from 506 to 600, but the pawn is not rebuilt: weapon and abilities stay), so a true in-place swap is **not offered**. Verified live (32-bit, with a second hero made by `DunDefHeroManager.CreateNewHero` in a test and removed again by restoring the save): choosing hero 2 then `now` loaded the level as that hero (a Squire), choosing hero 1 loaded it as the Guardian. Not verified: more than two heroes, the real lobby (no second hero was in the save), 64-bit with two heroes (one hero only).

### Resume (`resume.lua`, console `resume`, menu **Resume**)
Remembers the last N missions (tag, difficulty, modes, hero) read from the game's own settings a few seconds after a level has a hero in it (tries every 3 s for a minute), so it works however the level was started. `resume` starts the last one through the `map` command, `resume <n>` another, `resume list|forget|pin|unpin|save|auto on|off`. With `use_hero` the hero that played it is chosen again (needs `heroswap.lua`). Levels without a mission tag, `as=` borrowed levels and `waves=N` overrides are not remembered. **Auto-resume** (setting, off by default) starts the last mission by itself `auto_delay` seconds after the game starts, only when a hero is loaded and no level is running; calling game functions while the front-end is still loading can crash the game, so the delay is long. Verified live (32 and 64-bit): record, list, `resume` and `resume 2` loaded the right mission with the right hero. Not verified: auto-resume at game start, survival / hardcore modes (the setting names were read, no such run was played), multiplayer.

## Progression and modes (`forgeprogress.lua`, `perks.lua`, `achievements.lua`, `roguelike.lua`, `challenges.lua`)

Five mods, each a single file in `mods\` (both builds identical). Every option is a `forge.settings.declare` setting with label, min, max, step and description (174 in all: 8 + 53 + 17 + 65 + 31), literal tables so the tool's **Settings** page reads them (checked with `server/ext/settings.js`: all five parse in full, no dynamic entries). Forge menu pages: **Perks**, **Achievements**, **Roguelike**, **Challenges**. Perk points are the shared currency: earned by playing, by achievements, by roguelike runs and by challenges, spent in the perk tree.

### Run events (`forgeprogress.lua`, console `progress`, settings **Progress events**)
One shared source of "what is happening in this run", so the other four do not each hook the game. `Progress.on(event, fn, owner)` (a mod that loads before this file queues with `ProgressLater`, like `ForgeMenuLater`); one handler per event and owner, every handler under `pcall`. Events: `level` (2 s after a level loads, with the mission tag and difficulty), `runstart` (first combat phase), `wavestart`, `wave` (cleared), `kill (boss, class)`, `death`, `drop (tier, name, grade)`, `tower`, `victory`, `gameover`, `runend (reason)`. `Progress.run()` is the current run `{ tag, diff, final, wave, waves, kills, bosses, deaths, towers, drops, victory, gameover, ended }`. A boss is an enemy with the boss-only property `CurrentBreakpoint`. A drop is read 0.5 s after the dropped item appears (quality grade 12 minus `GetNameIndex_QualityDescriptor`, tiers junk to legendary). A run is a level from its first combat phase; it ends at victory, game over, or when the next level loads. Settings: switch, `min_run_seconds`, count defenses (with a grace period for the defenses a level places itself), watch drops, log every event, **finish the level when the final wave is cleared**.
* **Forced victory (found while testing).** When a mod shortens a level (`map TAG diff waves=N`, the roguelike mode), the game never fires its own `DoLevelVictory`: the wave counter just runs past the final wave (observed: "Wave 3 / 1" in the build phase, `bDoLevelVictory` false, forever). So `forgeprogress.lua` waits `victory_wait` seconds after the last combat phase and, if the wave number is at or above `FinalWaveNumber`, no combat is running and `bDoLevelVictory` is false, calls the game's own `GRI.DoLevelVictory`. It then behaves as a normal victory (the hook fires, the victory screen and shop come). Endless mode (runmods.lua keeps the final wave one ahead) is not affected. Setting `force_victory` switches it off.
* `WaveNumber` is not the number of waves cleared: the first combat of Magus Quarters on Easy has `WaveNumber` 2 with `FinalWaveNumber` 6, and `EndedCombatPhase` runs after the game has counted up. The run therefore counts cleared waves itself (`run.waves`).
* After a hot reload the mod adopts the running level (counts start from then) so editing a mod mid-level does not lose the run.

### Perks (`perks.lua`, console `perks`, menu **Perks**)
`perks` (status), `perks list`, `perks buy <id>`, `perks respec [confirm]`, `perks on|off`, `perks award <n>` (debug, needs the setting `allow_award`). A tree of ten perks in three tiers (`+-` rows in the menu; Enter buys the next level): **Might** `dmg` (damage you deal), **Vitality** `hp` (hero health), **Wellspring** `mana`; tier 2: **Siege Craft** `tdmg` (defense damage, needs Might 3), **Bulwark** `armor` (less damage taken, needs Vitality 3), **Recovery** `regen` (needs Vitality 5), **Fleet Foot** `speed` (Wellspring 3), **Fortune** `luck` (item quality, Wellspring 5); tier 3: **Fortification** `thp` (defense health, Siege Craft 3), **Quick Learner** `learner` (more perk points, Fortune 3). Every perk has its own allowed switch, level count and bonus per level (`<id>_on`, `<id>_max`, `<id>_per`), plus global costs (`cost_base`, `cost_growth`, tier raises the price), respec loss, and a **cap** for every kind (so perks plus roguelike boons never run away: damage x2, health x2, mana x2, damage taken at least x0.5, quality x1.5, speed x1.3, regeneration 1 % per second by default).
* **Earning** (settings): points per cleared wave (0.4), per boss (1), per victory (4), per N kills (200), scaled up by difficulty (+15 % per step), at most `run_cap` (20) per run, multiplied by Quick Learner. Fractions are kept. The run's total is logged at its end.
* **How each effect is applied (all verified in the game, 32-bit; the 64-bit game for hero health, mana, damage, the quality factor):**
  * damage you deal and your defenses deal: a hook on `DunDefEnemy.TakeDamage` that scales `DamageAmount` only when the instigator's controller is the local player's controller (so in a hosted game one player's perks never boost another's damage) and the damage causer is a defense (`DunDefTower`) or not. Checked with forced hits: 100 became 109 at Might 3, 112 at Siege Craft 4, and a hit with no instigator stayed 100.
  * damage taken: a hook on `DunDefPlayer.TakeDamage`, only for the local hero.
  * hero health: `DunDefPlayer.HealthMax` times the bonus, mana: `DunDefPlayerController.MaxManaPower`, speed: `DunDefPlayer.AdditionalSpeedMultiplier` (the game recomputes `GroundSpeed` from it: 809 to 1011 at x1.25), defense health: the defense's `MaxHealth`. The base the game wrote is remembered (also across a reload of the mod, in `Perks._applied`) and every change is a factor on that base, restored exactly when you respec, switch perks off or change a setting: `perks off` gave back exactly 352 health, 220 mana, the speed multiplier and the quality factor the game had, and a respec returned 352 / 220 again.
  * **Finding: the game rewrites `HealthMax`, `MaxManaPower` and the speed multiplier from the hero's stats every 3 seconds (`DunDefPlayer.UpdateStats`) and clamps `Health` to the plain maximum.** A first version re-applied on its own timer: health flickered between 422 and 352 and each re-apply healed the difference (a free 70 health every 3 s). The mod now hooks `UpdateStats` (before: remember Health; after: apply the factors and give the clamped health back), and only heals when a perk made the maximum grow. Watched at 0.1 s steps for 14 s: 422/422 and 275 mana maximum, no flicker.
  * item quality: `Main.GlobalEquipmentQualityMultiplier` through ForgeMult (owner `perks`), put back after every new level.
  * regeneration: `HealDamage` once a second.
* **Cost.** No per-frame code. `forge.all` costs about 6 ms (it scans the object table), so the controller is cached; hooks are a few property reads. Measured average per frame in play: under 0.01 ms.
* Not verified: defense health on a real built defense that is upgraded or repaired (checked only on a defense created with `Spawn`: 160 became 184 at three Fortification levels, then the test defense died), a defense's real shots (only forced hits with the defense as causer), regeneration numbers, the Quick Learner and Fleet Foot effects in a real run (Fleet Foot: speed 1.0 to 1.04 and the matching `GroundSpeed`), multiplayer (a client's own perks are not applied: damage is decided on the host, effects on objects are applied only on the host / single player).
* The state is `data\perks-state.lua` (points, levels, spent, earned, runs).

### Achievements and titles (`achievements.lua`, console `ach`, menu **Achievements**)
43 achievements in series (kills 100 / 1,000 / 10,000 / 100,000; waves cleared; bosses; defenses built; levels won; won without a hero death; items seen by rarity; fastest victory; hardcore win and endless wave from runmods.lua; perk points spent; roguelike nodes and runs; challenges and weekly challenges). `ach`, `ach list [done|todo|word]`, `ach title [name|none|next|list]`, `ach toast`, `ach reset confirm`, `ach add <stat> <n>` (debug, setting). A toast (a box in the menu theme, position / size / time / opacity / how many at once are settings) appears when one unlocks; it also writes an `ACHIEVEMENT unlocked:` log line and a menu flash. Each pays perk points (`reward_points`, `reward_big` for the last step of a series). The last step of a series carries a **title**; you wear one (`ach title`, or Left / Right on the menu row) and it shows in the menu, the perk summary, `ach` and the toast. The game has no field to show a title over the hero, so it is shown there only. Goal sizes can be scaled (`goal_scale`), the speed-clear minutes (15 / 8 / 4) and minimum waves are settings. Counters: kills count every enemy that dies (whoever killed it), only the host counts. `Ach.bump / max / min / stat / title / unlocked / list / onUnlock / grantTitle` for other mods. State: `data\achievements-state.lua`. Verified: unlock, toast on screen (screenshot), points paid, titles, counters fed by real kills, waves, a boss-less victory, rare drops, roguelike and challenge completions; not verified: the big kill goals (only reached with the debug command), hardcore win, endless wave 15 and 30, speed clears in real play, the 100,000-kill step.

### Roguelike run mode (`roguelike.lua`, console `rogue`, menu **Roguelike**)
`rogue new [seed|daily]`, `rogue go <n>`, `rogue pick <n>`, `rogue buy <n>`, `rogue rest life|gold`, `rogue leave`, `rogue retry|resume`, `rogue map|boons|status`, `rogue abandon [confirm]`; keys for boon 1 to 3 in Key bindings (default none). A run is a map of `length` columns with `branches` nodes each and a boss node at the end, generated from a seed with a small LCG (the same seed gives the same map; `daily` uses the date). Node types by weight: combat, **elite** (runmods.lua modifiers from `elite_pool` added to the level), **shop** (boons, a life, a perk point for gold), **rest** (a life or gold), **boss**; a shop and a rest come right before the boss (setting). Combat, elite and boss nodes start their mission with the `map` command (`Maps.run`): mission tags from the setting `pool` (names read from the game; tags it does not have are skipped), difficulty rising every `steps_per_diff` columns (the boss one step higher), the final wave shortened with `waves=N` (first mission, +N per column, the boss +2). Winning pays gold (node, per wave, more for elite and boss) and opens a **boon draft** (`draft_choices`, seeded); losing a level (game over) costs a life and `rogue retry` plays it again; no lives left ends the run. Perk points are paid at the end of a run: per cleared node (a share when lost or abandoned, `points_lost_pct`), plus a win bonus. The roguelike mode switches runmods.lua on and (setting `mute_draft`) its own draft off for the run, and puts the old value back.
* **Boons** (each can be switched off, each strength is a setting): Edge (damage), Siege Boost, Hardiness, Sturdy Builds, Deep Reserves, Thick Skin, Second Wind (regeneration), Quick Step, Fortune's Eye are temporary bonuses through `Perks.temp("rogue", kind, value)` (composed with the perk tree and capped by the same caps; removed when the run ends); Vampiric Kills, Heavy Hitter, Brittle Foes and Lucky Drops are runmods.lua modifiers added to every level of the run; Pocket Change (gold), Second Chance (a life), Insight (a perk point). Without `perks.lua` / `runmods.lua` the boons that need them are not offered.
* **State** is `data\roguelike-run.lua` (map, column, phase, gold, lives, boons, chosen nodes) and is saved after every change, so a run is resumable: the run was found again unchanged after every mod reload during testing (each reload reads the file again) and `rogue resume` / `retry` loads the current node's mission again. Not tried: a complete game restart in the middle of a run (the same file mechanism, but not run).
* **Verified (32-bit in full, 64-bit for new / go / clear / draft / pick / abandon):** a seeded 2-column run: combat node (Magus Quarters, 1 wave, forced victory, +14 gold, draft shown, Heavy Hitter taken), rest node (+20 gold), boss node (The Summit, hard, 3 waves, the elite modifier `glass` added, victory, "RUN WON", +7 perk points, the Dungeon Crawler achievement and title); a shop (boons, a life and a refused purchase for lack of gold, boon effect `tdmg x1.1` in `Perks.bonus`); `rogue abandon` clears the temporary bonuses and the runmods draft setting comes back. The small run line on screen costs 0.06 ms per frame.
* Not verified: multiplayer (host only), several heroes, hardcore with the run, a lost node through a real game over (the code path is the same hook as the run summary, but a hero was not killed on purpose), the other elite modifiers, mission tags other than the three that were played (`maps` lists them; some bonus missions may not suit a shortened final wave), a second run after a won one.

### Challenges and the pity timer (`challenges.lua`, consoles `challenge` and `pity`, menu **Challenges**)
* **Daily and weekly challenge.** `challenge` shows both with your progress, `challenge daily|weekly`, `challenge arm|disarm`, `challenge history`, `challenge test daily|weekly <n>` (the challenge n days / weeks from now). A pure function of the date (the daily key is `YYYYMMDD`, the weekly key the Monday-based week number, a small LCG, plus the `seed_shift` setting) so it is the same for everybody: one objective (clear N waves in one run, kill N enemies in one run, kill N bosses, build N defenses in one run, win on a difficulty or harder without a hero death, win in under M minutes, win N levels, see N rare or better drops; each objective can be switched off, `target_scale` scales the numbers) and 0 to 2 (weekly up to 3) **mutators** from runmods.lua. Mutators count while they are active in the run; `challenge arm` switches run modifiers on and adds them to every level you start (verified: the weekly mutators `lowgrav` and `fast` were active after the level loaded). The **reward rotates with the seed**: perk points, a title (worn through achievements.lua, ten names) with half the points, or a pity boost (extra misses on the pity timer) with half the points; the chance of a title is a setting. Paid once per challenge (`state.done`), the last 30 are listed in `challenge history`. Verified: the date seed is stable between calls and changes with the shift and the day (`challenge test`), a daily "clear 3 waves" challenge completed during the third real wave and paid its reward (8 pity misses, 1 point, the Challenger achievement). Not verified: the weekly, the kill / boss / build / speed / flawless / win / drop objectives in real play, a title reward (the title path is the same function the achievements use).
* **Pity timer.** `pity`, `pity on|off|reset|set <n>`, settings **Pity timer**. What it can and cannot do, honestly: the game's own drop roll is not something a mod can read or change, so the timer works on what it can observe and set. Every drop (read 0.5 s after it appears) below the chosen rarity (`p_tier`, default rare) is a miss (`p_count_junk` decides whether junk and common count). Each miss raises `Main.GlobalEquipmentQualityMultiplier` by `p_step` (1 %) up to `p_cap` (50 %) through ForgeMult (owner `pity`, composed with perks and run mods, put back after every level), which shifts the quality of later drops up; a drop of the chosen rarity or better resets the count (`p_reset_pct` can keep part of it). After `p_guarantee` misses in a row (30; 0 = never) a drop of `p_guarantee_tier` is made through `Loot.drop` (on the floor or into the item box), so the guarantee is a real item, not a better roll. The count survives restarts (`data\challenges-state.lua`). Verified (32 and 64-bit): misses counted, quality factor `pity 1.02` next to `perks 1.04` in `ForgeMult.list()`, the guaranteed rare drop made at 3 misses and the count reset. Not verified: how much the quality multiplier changes real rarity statistics (only that the factor is applied), long-term numbers, drops that other mods make count as drops too (a `drop` command item counts like any other, the test used exactly that).

## Content mods (`commondefs.lua`, `customenemies.lua`, `customheroes.lua`, `pvpscore.lua`, `spectate.lua`, `friends.lua`)

Six mods, each a single file in `mods\` (both builds identical). Every option is a `forge.settings.declare` setting with label, min, max, step and description (73 + 70 + 31 + 12 + 12, literal tables, all read in full by the tool's Settings page parser: `server/ext/settings.js`), a Forge menu page (**Custom enemies**, **Hero variants**, **PvP-lite scoring**, **Spectator camera**, **Recent players**) and a console command (`ce`, `ch`, `pvp`, `spec`, `friends`). Offline logic tests: `node tests/content-tests.js` (122 checks per build, a fake game with forced players; part of `tests/all.js`).

**Loader change.** `forge.fs` has two new areas, `bosses` and `heroes` (read, write, list, delete of `<name>.lua`, lower-case names up to 40 characters, up to 256 KB each). A mod cannot run Lua it reads (`load` does not exist in the sandbox), so `commondefs.lua` is a parser for the data subset of Lua: `return { name = "x", health = 2.5, phases = { { at = 0.5, say = "hi" } } }`. Allowed: tables, text, numbers, `true`/`false`/`nil` and comments; anything else (variables, calls, operators, `function`) is refused with a line number and nothing runs. The file is named `commondefs.lua` so it loads before the mods that use it. `ForgeDefs.parse / serialize / read / write / list / remove`. Tested in `loader/tests/infra_test.cpp` (71 checks).

### Custom enemies and bosses (`customenemies.lua`, console `ce`, menu **Custom enemies**)
Custom enemy types made by recombining the stock ones: a name, a stock `base` (`Goblin Kobold Skeleton Orc DarkElf DarkElfMage DarkElfWarrior Wyvern Ogre`) and multipliers for health, damage, speed and size, an optional golden look and event colour tint, and `resist` (damage taken x). Six built-in variants (**brute**, **scout**, **titan**, **swarmling**, **juggernaut**, **wraith**) whose every number is a setting, plus any `ForgeMods\bosses\<name>.lua`. A definition with `phases` is a **boss**:
```lua
return { name = "Warlord", base = "Ogre", health = 6, damage = 1.5, speed = 1, scale = 1.7, golden = true, title = "THE WARLORD",
  phases = {
    { at = 0.75, say = "The Warlord roars!", enrage = { damage = 1.3, speed = 1.2, scale = 1.05 } },
    { at = 0.5, telegraph = "Reinforcements!", wind = 2, summon = { enemy = "Orc", count = 4 } },   -- enemy: a stock name or another custom name
    { at = 0.25, telegraph = "SHIELD UP", wind = 1.5, shield = { seconds = 6, reduce = 1 }, heal = 0.1 } } }
```
A phase fires once, in order, when the boss's health fraction drops to `at` (or `time` seconds after it spawned). Actions: `say` (text under the boss bar), `telegraph` (big pulsing text in the middle of the screen; the actions wait `wind` seconds), `enrage` (damage x, speed x, size x), `shield` (damage taken x `1 - reduce` for `seconds`), `heal` (a share of maximum health), `summon` (adds around the boss, counted for the wave when `adds_counted`, at most `max_adds` per boss), `speed`, `scale`. Numbers are clamped (health up to the setting `boss_health_cap`, size up to `boss_scale_cap`); a bad file is reported in the log and `ce list` and skipped.
* **Commands**: `ce` / `ce list`, `ce spawn <name> [n]`, `ce boss <name>`, `ce info <name>`, `ce reload`, `ce new <name> [base]` (writes a small file), `ce example` (writes `warlord.lua`), `ce delete <name>`, `ce kill`, `ce on|off`, `ce variants on|off`, `ce phase <n>` (run phase n of the live bosses, to test a script), `ce status`.
* **Where they can be used**: `ce spawn`; **wave scripts** (`"enemy": "custom:brute"` in a group; the tool's Wave editor accepts `custom:<name>` and has a **+ Custom enemy** chip; the runner builds the group on the base enemy, then applies the custom numbers to each enemy it spawns, and skips a group whose name is not defined, with a log line); **boss events** (setting **Custom boss** `boss_custom` replaces the plain boss of Double boss / Mini boss with a custom one); **random variants** (setting `variants`: a share of ordinary enemies of a type that a variant is built on spawns as that variant); other mods through `CustomEnemies.spawn / apply`.
* **How it works**: every custom enemy gets a unique `CustomEnemyTag` (a property the game keeps on every enemy; the wave spawner overwrites it after the spawn, so the mod puts it back 0.25 s later together with the health and speed changes). Health, size and speed are written to the enemy; **damage** is a hook on `DunDefPlayer.TakeDamage` and `DunDefTower.TakeDamage` that multiplies `DamageAmount` when the instigator's pawn (or the damage causer) carries a tag; the **shield** and `resist` are a hook on `DunDefEnemy.TakeDamage`. The hooks return at once while no custom enemy that needs them is alive. A 0.25 s check runs only while a custom boss is alive.
* **Verified in the real game** (32-bit in full, 64-bit for the checks named): a brute's hits on the hero were 95 against 63 from a stock orc of the same wave (x1.5, from the hook, real attacks); a three-phase boss spawned by `ce boss` and by a wave script: health x6, size x1.7, phase 1 enrage (damage x1.95, speed 225 to 270, size x1.05), phase 2 telegraph text then four adds (counted, with their own records), phase 3 heal 10 % then a shield during which forced hits changed nothing and after which they did (32 and 64-bit); the boss bar, telegraph text, `[SHIELDED]` / `[ENRAGED]` marks and phase text on the HUD (screenshots); a wave script with `custom:brute x3` + Orc x2 then `custom:scout x5` + an undefined name (skipped with a log line) then `custom:warlord`; `bossevents` with `boss_custom`; random variants (2 of 5 orcs); the menu page driven by keys (a spawn from it). Cost: 0.16 ms per frame while a boss bar shows, 0.002 ms otherwise.
* **Not verified**: how the **golden** look and the **colour tint** look in play (the properties are set, `bGolded` reads true, an orange glow was seen around a Titan in a screenshot, the tint was not confirmed visually); the damage multiplier against defenses and the crystal (the same hook, not exercised); a boss in multiplayer (host only; a client does nothing); wave scripts with custom enemies on levels other than The Summit; special spawners (spiders, djinn) are left alone as before.

### Hero variants (`customheroes.lua`, console `ch`, menu **Hero variants**)
Stat and ability tweak profiles that sit on top of any hero, so on top of the hero's class. Five built-in profiles (**tank**, **glass**, **sprinter**, **battery**, **builder**; every number is a setting, and `<id>_hero` makes one automatic for a hero by name) and any `ForgeMods\heroes\<name>.lua`:
```lua
return { name = "Bulwark", class = "Guardian",       -- hero = "Aliz" matches by name; class = the class name the game shows; neither = only when chosen
  hp = 1.3, mana = 1.2, speed = 1, damage = 1, tdamage = 1, thp = 1, taken = 0.9, regen = 0.2, size = 1,
  cooldown = { ["*"] = 0.8, ["Shield Bash"] = 0.5 } }   -- ability cooldown x: "*" or an ability's name
```
* **Safe by construction**: a profile changes the hero **in the level only** and never writes the hero's save data (the saved stat points, colours and name are not touched). Health, mana, speed, damage, defense damage / health and regeneration go through `Perks.temp("customheroes", ...)` (`perks.lua`), which applies them on top of the game's own values, re-applies them after the game's 3 second stat refresh and restores the exact originals; so they are limited by the Perks caps (Mod settings > Perks > Caps; `ch status` shows the numbers after the caps) and need Perks switched on. **Damage taken** (a hook that can also raise it above x1, which Perks' own armour cannot), **size** (the pawn's `DrawScale`) and **ability cooldowns** (the abilities' `ActivationInterval`: Shield Bash 5 s, Divine Judgement 15 s on this hero) are applied here, with the originals remembered and put back. Only the local hero of the host / a single player is touched.
* **Commands**: `ch list`, `ch use <name>`, `ch off`, `ch info <name>`, `ch new <name> [hero | class:<Class>]`, `ch delete <name>`, `ch reload`, `ch auto on|off` (pick by hero name / class), `ch status`. Settings: the profile in use, automatic matching, which levers are applied (cooldowns, damage taken, size), the check interval.
* **Verified in the real game** (32 and 64-bit): `ch use tank`: health 352 to 528, size 1.25 to 1.375, speed multiplier 0.9; `sprinter`: health 317, speed multiplier 1.3 (ground speed 809 to 1052 in the 64-bit game), Shield Bash 5 to 4 s and Divine Judgement 15 to 12 s; `glass`: health 246, a forced 100 damage hit became 125; `ch off` put back health 352, size 1.25, speed multiplier 1.0 and the cooldowns 5 / 15 exactly.
* **Not verified**: other hero classes (the save has one hero, a Guardian), a profile's effect on a hero that levels up or changes gear mid-level, multiplayer (the local hero only), the saved hero after many profile switches (nothing is written to it by design; the save was byte-identical after the tests).

### PvP-lite scoring (`pvpscore.lua`, console `pvp`, menu **PvP-lite scoring**)
A friendly scoreboard for co-op: who deals the most damage, gets the most kills, builds the most defenses, or scores best overall (`mode`: damage, kills, builder, mvp). Damage and kills come from the damage meter (`DamageMeter.snapshot("level")`, so towers and pets count for their owner); defenses built (a defense belongs to the player in its `InstigatorController`, read half a second after it appears; the first seconds of a level are ignored) and deaths are counted here. **Score** = damage per 1000 x `w_damage` + kills x `w_kills` + defenses x `w_builds` + biggest hit per 1000 x `w_hit` - deaths x `w_deaths` (every weight is a setting). A small scoreboard is drawn during play (position, size, rows, opacity are settings; recomputed twice a second); at **game over or victory** an end-of-run **stat card** per player is drawn (score, damage and share, kills, biggest hit, defenses, deaths, rank) and the table is logged (`PVPSCORE final`).
* **One player**: a solo score against targets (`t_score`, `t_damage`, `t_kills`, `t_builds`), a grade S / A / B / C / D from the score as a share of the target (thresholds are settings), a card with progress bars and the best result per mission and difficulty (`data\pvpscore-state.lua`).
* **Commands**: `pvp` (the table), `pvp mode <m>`, `pvp cards` (show the cards now; a preview is not recorded as a best), `pvp live on|off`, `pvp best`, `pvp targets`, `pvp reset`, `pvp on|off`.
* **Verified in the real game** (32 and 64-bit): defenses built through the hero's build ability were attributed ("defenses 2"), damage and kills from forced hits, the solo panel and the victory card on screen (screenshot: score 239.7, grade A, best here 240 NEW), the log table, the best saved. Cost: 0.2 ms per frame with the panel before the cache, about 0.1 ms after (twice-a-second recompute).
* **Not verified with real players**: the ranking with two or more players (unit-tested with forced players: damage, kills, builder, mvp rankings, shares, deaths, weights, solo grade, no damage meter, a client), the names real players have (the player's name, or the hero's name while the game shows "Player N", the same rule as the damage meter), defenses attributed to the right one of several players. On a joined game the numbers are this player's view and may be incomplete (the damage meter sees what the client sees).

### Spectator camera (`spectate.lua`, console `spec`, menu **Spectator camera**)
Found with `forge.describe` and the real game: a dead hero has no pawn and the game shows its own "Respawn In ..." screen with "Press [Jump] To Toggle Freelook"; `DunDefPlayerController.GetNextSpectatee` / `GetPreviousSpectatee` move the camera to the next / previous player (with nobody to follow the game puts the camera on the controller itself: a free camera), `bSpectatorFreeLook` is the free-look switch, `EndSpectatorMode` and `KillMeToSpectate` exist. The mod notices that your hero went down, then follows the living teammate with the most damage (or the first one; setting), or takes the free camera when nobody else is alive, keeps following when the watched player goes down, can switch teammate every N seconds, shows "Spectating: <name>" on the HUD and lets you bind keys (Forge menu > Key bindings: next, previous, free camera; none by default). It goes quiet when your hero is back.
* **Commands**: `spec`, `spec next|prev|free|follow <name>|best|off|respawn`, `spec go confirm` (makes a living hero die to watch; off unless the setting `allow_suicide`, because it kills your hero).
* **Verified in the real game** (32 and 64-bit): `spec go confirm` killed the hero, the mod noticed it, took the free camera ("Spectating: free camera" on the HUD, screenshot) and noticed the respawn a few seconds later, restoring everything. With one player there is nobody to follow, so this is all that can be seen. Calling `StartSpectatorCamera` / `ToggleSpectator` on a living hero does nothing.
* **Not verified**: following real teammates (a second player is needed; two game windows cannot run here). The follow / next / previous / best / "watched player went down" / "everyone down" logic is unit-tested against a fake game that cycles like the game's own function; whether `Spectatee` really holds the teammate's pawn on a live game is an assumption (the mod compares it with the teammate's pawn path).

### Recent players (`friends.lua`, console `friends`, menu **Recent players**)
The names of the people you play with, read every few seconds from the player list (`ForgeNet.players()`, each player's `PlayerReplicationInfo`, or the hero's name while the game shows "Player N"), with first / last seen, levels played together, the hero class, a **favourite** flag and a short **note**; persisted in `data\friends-state.lua`, sorted by recent / favourites / games / name, pruned after `prune_days` for non-favourites and capped at `max_entries`. When a known player is in a game the log and the menu flash say "Welcome back ..." (setting). Nothing is sent anywhere, and it cannot invite or message anyone (no way to do that from a mod).
* **Commands**: `friends`, `friends recent [n]`, `friends fav|unfav <name|#>`, `friends note <name|#> <text>`, `friends forget <name|#>`, `friends search <text>`, `friends add <name>`, `friends now`, `friends sort <how>`, `friends clear confirm`.
* **Verified in the real game**: the list, favourites, notes and the data file with the local player included (setting `include_self`, which is off by default); the menu page. **Not verified with real players**: a second player appearing in the list. That is unit-tested with forced players (names, default "Player N" names turned into hero names, one game per level, "welcome back", favourites, notes, ambiguous names, pruning, the cap, a destroyed player handle).

## Gameplay mods (`bounties`, `newgameplus`, `bestiary`, `arenawaves`, `towerlab`, `lootrain`, `heroquests`, `speedrun`)

All eight have a Forge menu page (**More**, group Gameplay), settings in **Mod settings** and a console command. Statuses are in `docs/feature-matrix.md`.

| Mod | Console | What it does |
|---|---|---|
| `bounties` | `bounty [week\|all\|stats\|preview <date>]` | daily and weekly goals by date; pays perk points and a weekly title |
| `newgameplus` | `ng [status\|accept\|set <n>\|off]` | host only: enemy health and damage per New Game+ level, offered after a win |
| `bestiary` | `bestiary [<name>\|stats\|hud on\|off]` | book of enemies seen; card about the enemy under the crosshair |
| `arenawaves` | `arena on\|off\|pick <n>\|preview <wave>` | host only: endless waves, extra enemies, time limit, upgrade picks |
| `towerlab` | `lab [bench\|dummy [n]\|dummy clear\|overlay]` | dps per defense, benchmark records, target dummies (real enemies) |
| `lootrain` | `rain [seconds]\|stop\|table\|test` | host only: a short rain of drops with your rarity weights |
| `heroquests` | `quest [list\|chain <class>]` | a four step saga per hero class |
| `speedrun` | `speedrun [splits\|pbs\|export]` | run clock, splits, best runs and a ghost |

`bounties`, `heroquests` and `speedrun` count only in single player and on the host. Things learned: `Actor.Destroy` returns false for enemies; setting `GroundSpeed` alone does not hold an enemy (the game recomputes it, `Physics` 0 does); the pointer is hidden during play (`forge.cursor().visible` is false); the Forge menu lists only its own page groups.

## Accessibility mods and content pack (`forgepad`, `colorblind`, `hudlayout2`, `subtitles`, `forgepack`)

Statuses are in `docs/feature-matrix.md`; settings are in **Mod settings**, pages under **More**.

| Mod | Console | What it does |
|---|---|---|
| `forgepad` | `forgepad [on\|off\|keys\|reset]` | a controller drives the Forge menu (hold LB, press Back) and picks drafts |
| `colorblind` | `colorblind [off\|deuteranopia\|protanopia\|tritanopia\|high contrast\|next\|preview]` | colour palettes for the menu and the panels that read its theme (`ForgeTheme`) |
| `hudlayout2` | `hudedit [on\|off\|reset\|save\|load <name>]` | drag, reset and resize HUD panels with the mouse |
| `subtitles` | `subtitles [on\|off\|history\|test]` | text panel with wave, boss, drop, death, achievement and victory lines (off by default) |
| `forgepack` | `pack [list\|give <key>\|reward\|heroes\|status]` | host only: 30 custom items; writes 6 hero variants to `ForgeMods\heroes` for `ch use` (see `docs/content-packs.md`) |

Things learned: `Console.InputKey` called from Lua runs the Lua hooks, so a mod can send a menu key; `hero:array("ItemBoxEquipments")` is on the hero manager; a mod that creates items should set `Loot.making` so they are not counted as drops.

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
* A hook, command or timer gets 0.1 s of *CPU time of the game thread* (since 2026-12-16; before it was wall-clock time): the check runs every 20,000 Lua instructions, so a few slow native calls are fine but a long Lua loop is stopped. With two game windows on one PC the game thread is often descheduled for 100 ms or more in the middle of a call; a wall-clock limit then stopped ordinary timers ("the mod ran too long", hostpanel and maps, seen once or twice per two-window run). Now a late check looks at the CPU time used and only stops the mod when it really used its 0.1 s (or after 20 times the limit in wall time); a runaway `while true` loop is still stopped after 0.1 s of work.
* `forge.recall` / `forge.store` name their file after the running mod, which is the mod's name at load time and inside its own timers, but `command <name>` inside a console command and `bridge` inside a bridge script.
  Read stored data at load time or from a timer and keep it in a local (see `loot.lua`).
* Game arrays are 0-based in property paths: `obj:set(StatModifiers[0], 5)` is the first slot (the item box editor and the build apply use this).
* `Main.SpawnedEnemy` never fires. Use `forge.after(DunDefEnemy.PostBeginPlay, ...)` with `call:self()`; the game sets an enemy's health again right after that hook, so change health a moment later (a 0.25 s timer, see `bossevents.lua`).
  A `Main.WaveSpawnerCreateEnemy` call from Lua (`forge.call(main, WaveSpawnerCreateEnemy, spawner, template, loc, rot)`) returns the enemy and registers it with the wave.
* **Do not ask the game for anything while it is still loading the front-end menu** (for example from the top level of a mod file, which runs while the mods load at start-up): a game function called on an object that is not ready can read a null pointer inside the game and crash it, and `pcall` cannot catch that. This showed up in testing as a crash right after a mod loaded; the infrastructure mods now call game functions only once a player controller with a hero exists. Reading properties (`obj:get`) is checked by the loader and is safe.
* The game's wave tables: `Main.ModifyEnemyWaveEntries(entriesVar)` runs once per spawner when a wave is set up, entries are consumed afterwards, and `Main.RegisteredEnemyWaveEntries` (sum of counts = `Main.GetRegisteredWaveEntriesKillCount()`) is a separate copy that decides when a wave is complete. See the wave script runner above.
* `forge.all(Class)` costs about 7 ms here (it scans the whole object table of about 240,000 objects; measured 7.2 to 9.7 ms, both builds). Never call it per frame or per hit: cache the object, check it with `pcall(function() return o:path() end)` and look it up again only when the handle died. Since 2026-12-16 `forgenet.lua` does this for you: `ForgeNet.first(Class [, seconds])` is the first live object of a class (looked up again after `seconds`, default 8, when the handle died or a new level started), `ForgeNet.controllers()` the list of player controllers (at most one scan per 3 s); `ForgeNet.mode()`, `isHost()`, `localPC()`, `players()` and `isLocalPawn()` use them (they used to scan on every call, and a per-frame caller cost 7 ms per frame: the self-test's cost check failed with 6 to 16 ms). `perf scans` (console, `PerfProbe.scans()`) lists who called `forge.all` how often and for how long since the game started; `forge.perf.snapshot()` has `allCalls` and `allMs` per mod.
* Loader speed (2026-12-16): `obj:get` / `obj:set` / `forge.call` took 8 to 14 us each, mostly six `ReadProcessMemory` calls to check that the handle is alive plus string copies per call; now 0.5 us for a property read (a plain read of the object table, property lookups and function lookups remembered per class and name). The whole 47-mod set in a busy wave (30 enemies) went from 5 to 7 ms per frame to about 1.1 ms (32 and 64-bit). A hook on a game object's own function gets the object for free with `call:self()`.
* `DunDefPlayer.UpdateStats` runs every 3 seconds and rewrites `HealthMax`, `MaxManaPower` and `AdditionalSpeedMultiplier` from the hero's stats (and clamps `Health`). Anything you change on those must be re-applied right after it (hook `DunDefPlayer.UpdateStats` with `forge.after`), see perks.lua.
* A level shortened with `waves=N` never reaches the game's own victory; see forgeprogress.lua (forced victory).
* The wave spawner writes `CustomEnemyTag` on every enemy after `PostBeginPlay`: a tag set from the spawn hook is gone a moment later (seen as `tag=0` on the enemies of a scripted wave). Set it again after about 0.25 s (customenemies.lua does it with the health change). Enemies of the same class have the same object path text, so a path cannot tell two enemies apart; a unique tag can.
* `TakeDamage` forced on an enemy does nothing once the game is over (`GRI.bIsGameOver`) or while the game is paused (`WorldInfo.Pauser` is set whenever the window loses the foreground); a test that sees no damage should check those first.
* Set an item's fields *before* picking it up (`Server_Activate`): after the pick-up the game settles the values again.
* **Every object of a class has the same path text** (`DunDefGoblin'DD_Lev_02.TheWorld.PersistentLevel.DunDefGoblin'` for every goblin, every dropped item, every player's pawn and controller). `obj:path()` therefore cannot tell two objects apart: a table keyed by path holds one goblin per type, one drop for all items, one player for all players. Use `obj:id()` (the address) as the key, compare objects with `==`, and when the key outlives the object (a dead enemy's address can be reused by the next spawn) clear the entry at the new object's `PostBeginPlay` or compare something else about it too (`lootfilter.lua` keeps the item object's id next to the drop's). `damagemeter`, `combathud`, `lootfilter` and `heroprofiles` had this bug (found 2026-12-15, see docs/feature-matrix.md). Cached objects (`first("Class")`) outlive their level: clear them on `DunDefGameReplicationInfo.PostBeginPlay` and check that the cached controller still has a pawn, `path()` alone still answers for an object of the previous level.
* **QA group 2 (same trap, more places):** `perks` kept bases per defense by path (defense health flickered between the bonus and stock with two defenses), `customheroes` did not re-apply the size after a respawn, and `spectate`, `friends`, `replay`, `effoverlay` compared controllers by path. All use `obj:id()` now. Two more rules from that round: the game rewrites a defense's `MaxHealth` about every 3 s (the hero stat update) and every 5 s (`DunDefTower.UpdateCachedHeroModifieres`), so a bonus needs a hook after that call, and **`GroundSpeed` is recomputed within a quarter of a second**: change `AdditionalSpeedMultiplier` (then `UpdateSpeed`) for the hero, `ExtraMovementSpeedMultiplier` for an enemy. Items made through `Loot.drop` are marked (`Loot.making` while they are created) so achievements and the pity timer do not count them.
* A test-bridge script has 1 s of Lua time (a mod command or hook 0.1 s). A hook that runs inside a script's `forge.call` used to clear the script's deadline when it ended, so an endless loop around a game call froze the game; the bridge's deadline is now put back (a mod command keeps the old behaviour). Never write a `while` loop that waits for the game to change from inside a bridge script: nothing in the game runs while the script runs.
* FNames created after the loader's snapshot (a level creates the names of its own Kismet events when it initialises) used to read as empty text (`SeqEvent_RemoteEvent.EventName` was `""`); they are now read from the live name table, and the snapshot is rebuilt when the name table grows.

## Crash reports

When the game hits a fatal error the loader writes `ForgeMods\crash-<time>.txt` next to the log: the exception and where it
happened, whether a mod's Lua code was running (which mod, hook or command, and the last game function it called), the last
40 game script functions that ran, the game's own error text, the installed mods and the end of `forge.log`. It names the
mod to switch off first. At most three reports are written per run. To test it: set `CrashTest=1` under `[Forge]` and call
`forge.crashtest()` from a mod (it crashes the game on purpose; remove the setting afterwards).

## Safety

Mods run in a sandbox: no files of their own (only `forge.store`, settings and the narrow `forge.fs` areas below), no programs, no loading other code. Each hook, command or timer
has 0.1 s to finish and a mod's memory is capped at 96 MB. Struct and list access (`Structs=1`) additionally checks
every pointer, count and nesting level, and limits one call to 200,000 converted values. A hook that raises an error
20 times is switched off. Register hooks, commands and per-frame code when the file loads, not later. If the loader does not recognise the game build it turns itself off.

## Example mods

* `godmode.lua`: heroes take no damage; `god` toggles it (setting `godmode.enabled`).
* `glowunlock.lua`: lets hero colours go above 2.0 (the game otherwise sends you back to the menu).
* `skipmovies.lua`: cancels story movies; edit `keep` to allow some.
* `hud.lua`: on-screen panel with hero health and mana (settings: show, size, position, background); F5 refills mana.
* `cheats.lua`: console commands `spawn <Enemy>`, `give <template path>`, `mana <n>` (kept until `mana off`).
* `customitems.lua`: your own items from a catalog; `item <key>` gives one.
* `heroprofiles.lua`: per-hero size, speed and colours at spawn.
* `maps.lua`: `maps`, `map` and custom missions (`mission <id>`).
* `trace.lua.off`: debug logging of console commands and level changes (rename to `.lua`).
* `perfprobe.lua`, `replay.lua`, `waves.lua`, `crashguard.lua`, `selftest.lua`: the infrastructure mods, described in the sections on the Profiler and replay files, wave scripts, the crash guard and the self-test.
* `itemsorter.lua`, `shoppinglist.lua`, `blueprint.lua`, `effoverlay.lua`, `minimap.lua`, `heroswap.lua`, `resume.lua`: the quality-of-life mods, described in the section "Quality-of-life mods".

## Self-test (`selftest.lua`)
`selftest` in the console (or Forge menu > More > Self-test > Run) runs a list of checks from inside the game and prints PASS / FAIL / WARN / SKIP lines to the log and the menu page, plus a summary banner; with `Bridge=1` it also writes `bridge\selftest.json` (`{pass, fail, warn, skip, results:[{kind, name, detail}]}`). Checks: the loader API is present; every mod file loaded (failed = FAIL, held back by the crash guard = WARN); a hook really fires when a hooked game function is called (needs a level); settings (declare, set with clamp, change handler, nudge, reset, and every declared setting of every mod inside its own range); store / recall; timers; the Forge menu pages and rows build without an error; the helper tables of the mods; the wave script reader; the crash guard state; the cost per frame (the infrastructure mods against `cost_limit` 1.5 ms, all mods against `cost_limit_all` 4 ms: FAIL above the limits, WARN above 1.5 ms for all mods); errors mods raised since the game started (WARN); in a level `ForgeMult` against the real `Main` object and the game objects. Settings: `verbose`, `write_file`, `check_menu`, `check_cost`, `cost_limit`, `cost_limit_all`, `level_tests`. `selftest last` prints the previous result. The self-test removes its own test settings and ForgeMult factors again. `SelfTest.run()` / `SelfTest.results()` for other mods.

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

The Profiler (`web/perf.html`, `server/ext/perf.js`) and Replays (`web/replay.html`, `server/ext/replay.js`) pages read two data formats that the Lua side (`perfprobe.lua`, `replay.lua`) writes (both verified in the 32 and 64-bit game; the files were read back by the tool's own `sanitize`). The tool only reads them (as data, never run), clamps every field, and shows nothing it cannot validate. Both pages have a **Demo data** switch that shows generated example numbers, clearly labelled DEMO and never written to the game folder (generators: `generatePerf` in `perf.js`, `generateReplay` in `replay.js`).

### `ForgeMods\bridge\perf.json` (per-mod frame cost, rewritten about once a second while `Bridge=1`)
```json
{ "version": 1, "time": 1800000000, "uptime": 312.5, "window": 1.0, "frameMs": 16.4, "fps": 61, "totalMs": 1.9,
  "mods": [ { "name": "combathud", "avgMs": 0.42, "maxMs": 1.6, "hooks": 4, "calls": 300, "drawCalls": 60, "errors": 0 } ] }
```
`time` is epoch seconds of the write (a new value means a new sample), `uptime` seconds since game start, `window` the seconds the averages cover, `frameMs` / `fps` the whole frame, `totalMs` the sum of the mods (optional; computed when missing).
Per mod: `avgMs` and `maxMs` are milliseconds spent in that mod's hooks, ticks and draw callbacks per frame (average and worst frame in the window), `hooks` installed hooks, `calls` callbacks run in the window, `drawCalls` canvas draws per frame, `errors` errors raised in the window.
Limits: file under 512 KB, 200 mods, names up to 40 characters. `GET /api/perf?build=32|64[&demo=1][&n=120]` returns the checked numbers, a short in-memory history and the state (game running, bridge, mod installed, file age). Thresholds (warning and critical ms per mod, total, frame time, hooks, draw calls, history length, refresh rate) are set on the page, validated, and saved in the browser.

**`perfprobe.lua`**: the loader measures every hook, per-frame callback, timer and console command of every mod around the Lua call (a few tens of nanoseconds per call) and counts the canvas draw functions (`Draw*`) a mod calls through `forge.call`. `perfprobe` samples that once a second (`forge.perf.snapshot(true)`), keeps a history, warns in the log (at most once a minute per mod, only with 20+ frames in the sample and 20 s after start) and, with `Bridge=1`, writes `bridge\perf.json` through `forge.fs`. Console: `perf`, `perf all`, `perf reset`, `perf on|off`, `perf file on|off`, `perf warn <ms>`, `perf history`, `perf scans` (who calls `forge.all`, how often, how many ms); menu page **Performance**; settings `enabled`, `interval`, `write_file`, `history`, `warn_total`, `warn_mod`, `warn_log`, `top`; Lua `PerfProbe.last()` / `.history()` / `.cost(mod)` / `.totalMs()` / `.sample()`. What the numbers mean: the time in the mod's own Lua code plus the game functions it calls from there; the time of a nested hook of another mod is charged to that mod; the game's own cost is not included. `hooks` is hooks plus per-frame callbacks. Measured: the five new infrastructure mods together cost about 0.02 ms per frame in play (perfprobe 0.015 ms, the others rounded to 0), the whole mod set 1.3 to 3 ms depending on the HUD mods.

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
**`replay.lua`** records one file per level: `wave_start` / `wave_end`, `kill` (player = the hero whose controller was the instigator, "Defenses" for towers and pets with no owner; the optional `damage` is the killing blow, setting `kill_damage`), `death` (hero deaths, cause = the killer's class), `drop` (from `DunDefDroppedEquipment.PostBeginPlay`, name and rarity read half a second later; `player` is not recorded), `mod` (chaos / boss event / wave banners that go through `ForgeMenu.flash`, wave scripts, and anything a mod sends with `Replay.event("mod", name, text)`) and `error` (errors raised by mod code, from `forge.perf.errors`). The file is rewritten at every wave end, game over / victory, new level and (setting) every 60 s, so a crash loses at most that; files older than the newest `keep` (30) are deleted. Replays only start inside a level with a hero: calling game functions while the menu loads can crash the game (see below). Console: `replay`, `replay save`, `replay new`, `replay list`, `replay on|off`; menu page **Replay**; settings `enabled`, `kills`, `kill_damage`, `deaths`, `drops`, `mods`, `errors`, `max_events`, `save_every`, `min_duration`, `keep`.

**`forge.fs`**, the files a mod may touch (the sandbox has no file access of its own): `forge.fs.write(area, name, text)`, `forge.fs.read(area, name)`, `forge.fs.list(area)`, `forge.fs.remove(area, name)` (replays, bosses and heroes only). Areas: `replays` (read, write, list, delete; names 1 to 64 characters of `A-Za-z0-9_-`, `.json` is added, up to 8 MB), `waves` (read and list only; lower-case names up to 40 characters, up to 2 MB), `bosses` and `heroes` (read, write, list, delete; data files `<name>.lua`, lower-case names up to 40 characters, up to 256 KB; the mods parse them as data with `commondefs.lua`, nothing in them is ever run) and `bridge` (write the names `perf`, `selftest` and `mp`, read only the name `modset`, up to 512 KB, only while `Bridge=1`; no listing, no delete). Writes are atomic (temporary file, then replace). No other path can be named. Other loader additions used by these mods: `forge.perf.snapshot([reset])`, `forge.perf.errors([sinceSeq])`, `forge.mods()` (state of every mod file: loaded / failed / off / guard), `forge.guard.status() / .restore(name) / .disable(name)`; see the API reference.

Routes: `GET /api/replays` (list), `/api/replay?id=` (one), `/api/replay/stats` and `/api/replay/summary` (time window, type, player and text filters; the summary is a Markdown bug-report text), `POST /api/replay/delete {build, id}` (refused while the game runs; only `replays\<id>.json` is touched).


## Wave scripts and the wave editor (tool page **Wave editor**, `server/ext/wavedit.js`, `web/wavedit-core.js`)
The page builds waves visually and saves them two ways: as a **mission** (through the normal Missions API: a custom entry cloned from a stock mission, last wave = number of waves) and as a **wave script**, a JSON file the in-game Lua runner reads.
Status: the editor, the file format and the checks are built and tested offline; the in-game runner `waves.lua` (below) plays scripts and was verified in the 32 and 64-bit game on The Summit (3 waves). Where the runner differs from the contract text below, the runner section says so.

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
* `enemy`: one of `Goblin Kobold Skeleton Orc DarkElf DarkElfMage DarkElfWarrior Wyvern Ogre` (templates `DunDefArchetypes.Enemy<Name>`, the same names as `maps.lua` `replace`). Or `custom:<name>` (letters, digits, `-`, `_`, up to 32): an enemy or boss made by `customenemies.lua` (see Content mods); the tool checks only the form of the name, the in-game runner skips a group whose name is not defined and says so in the log.
* Group: `count` 1 to 500 (before `mult.count`), `delay` 0 to 600 seconds after `spawnDelay`, `interval` 0 to 60 seconds between spawns (0 = all at once), `boss` (a boss for banners and stats), `health` 0.01 to 1000 (on top of `mult.health`), `scale` 0.1 to 10 (size).
* **How a runner plays a wave** (the contract): when wave `i` starts, for every group wait `spawnDelay + delay`, then create `max(1, round(count * mult.count))` enemies of that template, one every `interval` seconds (through `Main.WaveSpawnerCreateEnemy`, so the game counts them). Multiply enemy health by `mult.health * group.health`, damage by `mult.damage` (through ForgeMult), movement speed by `mult.speed`, size by `scale`. The wave ends when all its enemies are dead; `bossWave` and `group.boss` only drive banners. The final wave is the number of waves; build time comes from `buildSeconds` when it is not null.
* **Curves** (`CURVE`): `{ "type": "flat|linear|exponential|step|custom", "start": 1, "end": 1, "every": 5, "inc": 0.25, "points": [{"wave": 3, "value": 2}] }`. For wave `w` of `N`, `t = (w-1)/(N-1)`: flat = `start`; linear = `start + (end-start)*t`; exponential = `start * (end/start)^t` (both above 0); step = `start + floor((w-1)/every)*inc`; custom = straight lines between the points (sorted by wave, held flat before the first and after the last). Results are limited to health and damage 0.01 to 1000, count 0.1 to 20, speed 0.25 to 4 and rounded to 4 decimals. The tool writes the result of every curve into `waves[i].mult`.
* A script with problems is never written; the page shows every problem on its **Check** tab.

### The runner: `waves.lua` (`waves` console command, menu page **Wave scripts**)
Console: `waves` (status), `waves list`, `waves load <name>`, `waves stop`, `waves check <name>`, `waves plan <name> [wave]`, `waves reload`. A script named in the setting `script` loads when the mods load. Lua: `WaveScripts.load(name)`, `.stop()`, `.list()`, `.check(name)`, `.status()`, `.current()`.

How it plays a wave (found by looking at the game's own wave tables, not guessed): when the game sets up a wave it calls `Main.ModifyEnemyWaveEntries` once for every spawner; each spawner has a table (`DunDef_SeqVar_EnemyWaveEntries.EnemyWaveEntries`) of entries (enemy template, `NumberOfEnemies`, `TimeOfWave`, `SpawnInterval`, minimum / maximum wave). The runner rewrites those tables right after the game scaled them:
* **Groups become entries.** The spawners that would have spawned a known ground enemy in this wave are the "lanes" (the map's own spawn points); each group's count (`count x mult.count x the setting "Enemy count x"`, at least 1) is split over the lanes in proportion to what the game would have spawned there (largest-remainder rounding, so the total is exact), and each lane writes its groups into its own entries (template, count, `TimeOfWave = spawnDelay + delay`, `SpawnInterval = interval`, wave limits cleared); the lane's other ground entries are set to 0. A lane with fewer entries than groups folds its smallest groups into its biggest one (logged). Spiders, sharkmen, djinn and other special spawners are left alone. Counts are absolute: the game's scaling by the number of players does not apply to a scripted wave.
* **The kill target is kept in step.** `Main.RegisteredEnemyWaveEntries` is a copy of all the spawners' entries from before the rewrite and its counts are the wave's kill target; if it is not updated a wave with fewer enemies than the game planned never ends (seen in testing), so the copy is mirrored from the rewritten tables (the two lists have the same length and order; if they do not the runner says so and does not mirror).
* **Health and damage** (`mult.health`, `mult.damage`, and the settings "Enemy health / damage x") go through `ForgeMult` (owner `waves`) while the wave runs and are cleared when it ends, so they multiply with chaos, boss events, run modifiers and the dashboard. **Group health, size (`scale`) and `mult.speed`** are applied to each enemy at its own `PostBeginPlay` (health 0.25 s later, speed through `ExtraMovementSpeedMultiplier` + `UpdateSpeed` as run modifiers do). Enemies are matched to groups by type, in start order; extra enemies of the same type that other mods add are not touched.
* **Composition with other mods**: chaos waves, boss events and run modifiers swap or add enemies when they spawn (after the entries were set), so they work on the scripted enemies and nothing is applied twice.
* **Banner**: the wave `label` / `bossWave` show as a line in the Forge menu flash ("BOSS WAVE 2: Ogres"); the wave is also written to the replay.
* **Final wave** = number of waves (setting `set_final`); waves after the script use the game's own tables, or the last scripted wave again (setting `after_last`). The script's `map` (file and/or tag) must match the level unless the setting `only_map` is off; until then the script waits.
* Every lever has a setting (`use_counts`, `use_timing`, `use_health`, `use_damage`, `use_speed`, `use_scale`, `use_build`, `banners`, `count_mult`, `health_mult`, `damage_mult`, `speed_mult`, `log_plan`, `enabled`, `after_last`, `only_map`, `set_final`, `script`).

Not done or not verified: `buildSeconds` is only written to `GRI.ForceMaxBuildTime` / `bForceBuildTimer` when the experimental setting `use_build` is on (default off; those level values were found but what the game does with them was not verified); `group.boss` only drives the banner; start times and intervals are written into the entries and the game's spawner follows them (the scripted groups arrived in the scripted order; spacing was not measured to the second); loading a script while a wave is already set up affects the next wave, not the current one; on a level whose waves come from a different spawner layout than The Summit only The Summit was tested (the Kismet mechanism is the same on all wave levels). `waves.lua` needs a host (`ForgeNet.isHost()`); a client does nothing.

**Mission side.** *Add mission* / *Save mission + script* call `/api/missions/add` or `/update` with the tag, title, description, map and a few options (game mode, recommended hero level, XP multiplier, max players, always unlocked, special). The mission is only written into the game by **Apply to game**.

**Other languages.** The game loads `Startup_<LANG>.upk` for its own language, but `server.js` patches only `Startup_<DD_LANG>.upk` (INT by default). The Wave editor extension also patches every other `Startup_*.upk` it finds with the same custom missions, each built from that file's own original, when you press Apply (setting *Patch other languages on Apply*, on by default, with an optional list of languages) and puts all of them back on Restore (always). Backups of the originals are in `data\backup\Startup_<LANG>.upk`. The run is all or nothing: every language is built and read back first, nothing is written if one fails, and a failed write puts the earlier ones back. A Startup file that is neither the shipped original nor ours is not touched. The **Languages** tab shows each file (original / patched / not applied yet), applies or restores a selection, and *Verify all* reads every package back. Item edits from the main page are not copied to other languages. Tested offline on copies of INT and DEU; not tested in the game in another language.

Routes: `GET /api/wavedit/state`, `/api/wavedit/script?name=`, `/api/wavedit/langs`; `POST /api/wavedit/validate | import` (no writes), `save {script, overwrite?, deploy?, builds?}`, `delete {name, removeDeployed?}`, `deploy | undeploy {name, builds?}`, `config {config}`, `config/reset`, `langs/apply | restore {languages?}`, `langs/verify`. Every route that writes refuses while the game runs. Tests: `tests/wavedit-tests.js`.

## Runtime level scripts and the Level editor (tool page **Level editor**, `server/ext/leveledit.js`, `web/leveledit-core.js`, `docs/level-editor.md`)
Two ways to change a level: **generate a new map package** (the Level editor paints a level JSON, `server/mapgen` builds `DD_<id>.upk`, see `docs/maps-schema.md` and `docs/level-editor.md`), or **patch an existing map when it loads** with a *runtime level script*, defined here.
Status: the format, the editor tab (Level editor, tab **Runtime**) and the checks are built and tested offline (`tests/leveledit-tests.js`). **The Lua runner `levels.lua` exists and was run in the 32-bit game (2026-12-15)** on `CrystalArea1` and on `CAMPDW` (`DD_Lev_02`); the findings are in "What the runner does" below. **It cannot read `ForgeMods\levels\<name>.json` yet:** the loader has no `forge.fs` area `levels` (patch proposed in `research/limits/proposed/levels-fs.patch.md`); until the lead applies it, scripts are given to the runner with `Levels.define(tableOrJsonText)`.

**Where files live.** The editor keeps scripts in `data\leveledit\runtime\<name>.json` and copies them (on request, never while the game runs, an old version is backed up first) to `Binaries\Win32|Win64\ForgeMods\levels\<name>.json`, the folder the runner reads. A build without a `ForgeMods` folder is skipped.

**Format** (`format` = `"forge-level"`, `version` = 1; unknown keys are dropped by the tool; a script with problems is never saved):
```json
{ "format": "forge-level", "version": 1,
  "name": "cover_blocks",              "title": "Cover blocks",  "description": "up to 400 characters",
  "map": { "file": "DD_Lev_02", "tag": "" },            // the level this script belongs to: file stem (optional .udk) and/or mission tag, at least one
  "spawn": [ { "id": "c1", "mesh": "cube", "pos": [0, 0, "floor"], "yaw": 0, "scale": [1, 0.25, 0.5],
               "material": "wood", "collide": true, "at": "load" } ],
  "remove": [ { "class": "StaticMeshActor", "mesh": "Pipe_Lamp", "name": "", "id": "", "near": [0, 0, 0], "radius": 300, "max": 3,
                "mode": "destroy", "at": { "wave": 2, "phase": "build" } } ] }
```
* `name`: 1 to 40 characters `a-z 0-9 _ -` (the file name). `title` up to 80, `description` up to 400. At most 500 `spawn` and 500 `remove` entries.
* `spawn[]`: a static mesh actor to add. `mesh` is `cube` (alias `block`, `DunDefMisc.CollisionCube`, 256 uu cube with convex collision, scales per axis) or a StaticMesh object path `Package.Group.Mesh` that the level (or a resident package) already has loaded. `pos` is `[x, y]` or `[x, y, z]`; `z` may be a number or `"floor"` (the default: the runner finds the floor under the point). `yaw` degrees, `scale` a number 0.01 to 100 or `[sx, sy, sz]`, `material` one of `floor wall wood plain unlit` (the generator's palette, `server/mapgen/mapgen.js`) or a `Package.Group.Material` path, `collide` (default true). `id` (optional, unique) lets a `remove` entry or a later script refer to it. Coordinates are within +-100000.
* `remove[]`: actors of the loaded level to take away. At least one of `class`, `mesh` (substring of the mesh name), `name` (substring of the actor name) or `id` (a `spawn` entry of this script). `near` `[x, y(, z)]` and `radius` (1 to 20000, default 100) limit it to a sphere; without `near` every match goes (up to `max`, 1 to 500, default 1). `mode`: `destroy` (default) or `hide` (invisible and no collision, the actor stays).
* `at`: when the entry runs. `"load"` (default: once the level is up and the hero spawned) or `{ "wave": 1-200, "phase": "build" | "combat" }` (when that wave's build or combat phase starts; entries run once per level load).

**What the runner does** (`levels.lua`, measured in the 32-bit game; the contract below is what it implements, with these differences):
* **Prop class.** `StaticMeshActor`, `InterpActor`, `KActor` and `DynamicSMActor` cannot be spawned at run time (`Spawn` returns nothing; placed actors are `bNoDelete`). `Engine.DynamicSMActor_Spawnable` can: mesh (`StaticMeshComponent.SetStaticMesh`), material (`SetMaterial`), scale (`SetDrawScale3D`), yaw (the Spawn rotation) and collision (`SetCollisionType`, 2 = block all, 1 = none) are set after the spawn. Shown and collides (CrystalArea1: a bright unlit cube 300 uu in front of the hero is visible; the hero walks into it and stops, with its collision set to none he walks through). The cube's pivot is its centre, so `"floor"` raises it by half its height.
* **`"floor"`** is the hero's foot height (or the nearest PlayerStart's height - 40): `Actor.Trace` and `FastTrace` do nothing when called from Lua (the result is always nil / false), so there is no real floor trace. Use a number on uneven ground.
* **Remove.** `Destroy` works on pawns but leaves a spawned prop or a placed actor alive (`bDeleteMe` stays false, measured), so `destroy` tries it and otherwise hides the actor and removes its collision (the log says so); `hide` does the same directly. A placed `InterpActor` was hidden with collision off. Actors of prefabs (`PF_*` StaticMeshActors) have no world position and are not matched by `near`.
* **Timing.** `at` "load" runs 2 s after the hero and the game info exist; `{wave, phase}`: `build` of wave 1 runs with the load entries, `combat` on `BeganCombatPhase`, the build phase after wave N on `EndedCombatPhase` (the wave counter is already N+1 there, the runner counts from what `BeganCombatPhase` saw). Checked on CAMPDW with waves=2: the wave 1 combat entry ran when wave 1 started, the wave 2 build entry (spawn + remove by id) when it ended.
* Matching: the level's package name against `map.file`, the mission tag (`CurrentCampaignEntryTag`) against `map.tag`; setting `only_map`. Commands `levels list | load <name> | stop [name] | reload | status`; settings `enabled`, `only_map`, `auto`.
* Not done / not verified: reading files (needs the loader area), a map made by the Level editor (the install guard refused while the other build ran, see the report), enemies and the navigation mesh (props are not on it), multiplayer replication of the props, 64-bit, `material` palette names other than `unlit`/`wood` on levels that do not carry that package.

**Runner contract** (what `levels.lua` was written to do):
1. Wait for a loaded wave level with a game info (like `waves.lua`), host only (`ForgeNet.isHost()`); skip scripts whose `map.file` / `map.tag` do not match the current level (the setting `only_map` can switch this off).
2. For every `spawn` entry spawn a `StaticMeshActor` (the game's `Spawn` function, as `cheats.lua` / `customenemies.lua` do for pawns), set its mesh and material through its `StaticMeshComponent`, scale (`DrawScale3D` for the array form), rotation, and collision (`SetCollisionType`), place it at `pos` (floor trace for `"floor"`). Log every entry that fails with its `id` and index and go on.
3. For every `remove` entry find the matching actors (`forge.all(class)`), apply the radius, `max` and `mode`. Do not call `forge.find` with a path that may not exist (it crashed the loader once).
4. Run the entry at its `at` time, once. Never touch more than the entries say; the runner keeps a list of what it spawned so `levels unload` can destroy it.
5. Known unknowns for the game worker: whether a runtime-spawned `StaticMeshActor` keeps collision and shows in a map without lighting channels, whether the mesh of a prop that is not loaded in the level can be reached at all (the kit meshes listed by the editor are carried by the *map package*; for a stock map use only meshes that appear in it, or `cube`), and that spawned props are not on the navigation mesh (enemies do not route around them, they only block heroes).

**Editor routes** (all writes refuse while the game runs where they touch the game folder): `POST /api/leveledit/runtime/validate {script}`, `runtime/save {script, overwrite?, deploy?, builds?}`, `runtime/delete {name, removeDeployed?}`, `runtime/deploy | undeploy {name, builds?}`, `GET /api/leveledit/runtime?name=`. See `docs/level-editor.md` for the generated-map routes and the install guard.

## Multiplayer join helper (Play page: `server/ext/lobby.js`, `web/play.html`, `tools/lobby-server.js`)

User guide: `docs/multiplayer.md`. This section is the **contract** between the tool and the in-game Lua side. Both sides exist now: the tool side (offline tests) and `forgejoin.lua`
(the `ForgeJoin` table, `forgejoin` / `forgehost`, `mp.json`, a "Multiplayer" Forge menu page, 6 settings), run in the 32 and 64-bit game on 2026-12-15 (see "What the real game does" below).
**Real two-player play was tested on 2026-12-15 (evening): it works on loopback** (a 32-bit game hosts, a 64-bit game joins `127.0.0.1:7777`, also through the Easy connect tunnel). It needs the loader's `forge.netdriver` (the engine always used the Steam net driver, which a copy without Steam does not have);
`forgejoin.lua` switches the engine to its UDP driver (setting `netdriver`, default `ip`). A real network (routers, firewalls), more than two players and the real Steam client were not tested.

### What the real game does (measured 2026-12-15, 32-bit host and 64-bit client, `netstat -ano` on the game's pid)
* **Root cause of the first findings.** The engine selects the net driver class for listen and connect from one global flag (32-bit VA 0x011063cc, 64-bit RVA 0x13bd0d0): set = `OnlineSubsystemSteamWorks.SteamWorksNetDriver` (Steam's sockets), clear = `Engine.Engine.NetworkDevice` (`IpDrv.TcpNetDriver`, UDP). The game sets it at every start. With an offline Steam layer the Steam driver has no sockets: no port when hosting, "Error initializing network layer." when joining.
  `forge.netdriver()` returns `"steam"` / `"ip"` / nil (flag not found), `forge.netdriver("ip")` clears it, `forge.netdriver("steam")` restores the default; the flag is found by its code pattern (the compare next to the string `engine-ini:Engine.Engine.NetworkDevice`), nothing else is written. `obj:id()` returns an object's address (two live objects can have the same `path()`).
* **Hosting through the game's own menu** (Play Online > Open (not Ranked) > hero > Start! > Private Match > Yes, real mouse clicks; injected keys do not press the title screen's "Press START"): `LobbyLevel_Normal` (the Tavern), `WorldInfo.NetMode` 2, `GetAddressURL()` `:7777`, **`UDP 0.0.0.0:7777` bound**, no TCP. Go! loads the mission (NetMode still 2). The port closes when the host leaves.
  `forgehost start [Map]` does it without the menu (`ClientTravel("<Map>?listen")`, default the Tavern), also straight from the main menu.
* **Leaving**: `forgeleave [force]` (`ForgeJoin.leave(force)`, 2026-12-16) goes to the main menu and makes sure it happened: `ClientTravel("MenuLevel")` is only a request that the engine takes at the end of a tick and sometimes drops (seen from a client that had just joined and from a host that had just lost a player: ignored the first time, fine the second), so the helper sends it, looks 2.5 s later at the world (a fresh scan, the menu level must be there), sends it again (up to 5 requests) and from the third request also tries the console `disconnect`. It refuses to drop other players of a host unless you add `force`. The smoke test's pair run uses it.
* **Joining**: `PlayerController.ClientTravel("127.0.0.1:7777", 0, false, nil)` (what `forgejoin` / the Play page's Join do): a client UDP socket, then the client is in the host's current level with `NetMode` 3 (Tavern or mission), 2 player controllers / pawns visible on the host, 2 pawns on the client. Leaving and joining again mid-mission works; when the host leaves the client gets "Connection Lost".
  The console `open 127.0.0.1:7777` does nothing (`DunDefNativeViewportClient.FilteredConsoleCommands`).
* The older **Network Multiplayer** screen (Custom Match; Internet / LAN lists, Host Game / Join Game) and Quick Match go through Steam sessions: Host Game worked as a session registration (a stale entry of your own game is listed), LAN search finds nothing. They cannot join by address; use `forgejoin`.
* `GameEngine.NamedNetDrivers` stays empty and `GameNetDriver` is not a name in this build (no `NetDriverDefinitions` mechanism in this engine version): not a problem, the net driver lives in the native world object. `CreateNamedNetDriver` is not used.
* Two windows: see "Multiplayer: what was found" above (Direct3D device lost until the window is in front).
* Easy connect: the tool's tunnel (host forwarding to 127.0.0.1:7777, joiner proxy on 127.0.0.1) carried a real 64-bit client into the 32-bit host's Tavern.

### Files in `ForgeMods\bridge\`
| File | Written by | Read by |
|---|---|---|
| `modset.json` | the tool (whenever the Play page state is requested, only when the content changed) | `forgejoin.lua` through `forge.fs.read('bridge', 'modset')` (only while `Bridge=1`; read at most every 10 s; **needs the loader of 2026-12-15 or newer**) |
| `mp.json` | `forgejoin.lua` through `forge.fs.write('bridge', 'mp', text)` (only while `Bridge=1`), every 3 s (setting `interval`) | the tool (Host tab, publishing). Size limit 64 KB; a file older than 30 s counts as stale |
| `join-<12 hex>.lua` / `.out` | the tool, through the normal test bridge (needs `Bridge=1`) | the loader |

### `modset.json` (tool to game)
```json
{"schema":1,"build":"32","gameBuild":"<12 hex of sha256(DunDefGame.exe)>","hash":"<64 hex mod-set hash>",
 "mods":[{"name":"alpha","version":"1.2","hash":"<64 hex content hash>"}],"ignored":["dashboard"],"generated":1765800000}
```
Mod-set hash (exactly, also in `docs/multiplayer.md`): enabled `*.lua` mods (switch in `forge.ini` `[Mods]` is not 0, minus the Play setting `ignoreMods`, default `dashboard, perfprobe, forgekeys`),
file bytes without a UTF-8 BOM, `\r\n` and `\r` turned into `\n`, SHA-256 hex = content hash; sort by lower-cased name; SHA-256 of the concatenation of `lowercase(name) .. "\0" .. contenthash .. "\n"` = set hash.
Lua cannot read files and cannot compute this, so it only **reports** the tool's numbers.

### `mp.json` (game to tool)
```json
{"schema":1,"updated":1765800000,"mode":"host","map":"DD_Lev_02","gameMode":"Survival","difficulty":"Hard","port":7777,
 "address":"203.0.113.5:7777","players":{"count":2,"max":4},
 "modset":{"hash":"<64 hex, copied from modset.json>","mods":[{"name":"alpha","version":"1.2","hash":"<8 to 64 hex>"}]}}
```
`mode` is `host`, `client` or `none` (`ForgeNet.mode()` 2 or 1 = host, 3 = client, 0 = none). `updated` is Unix seconds (`os.time` is not available in the sandbox: use the value of `modset.json`'s `generated` plus elapsed
`forge` time, or omit it and the tool uses the file's modification time). Map names must match `[A-Za-z0-9_]{1,48}`; unknown or malformed fields are dropped by the tool. Player names are deliberately not part of the file.

### Commands the Lua side provides (`forgejoin.lua`)
* `forgejoin <ip:port> [force]`, `forgejoin last`: validates the argument (IPv4, `[IPv6]:port` or host name characters, port 1..65535, port defaults to the setting `port`), then calls `PlayerController.ClientTravel("<ip:port>", 0, false, nil)`
  (not the console `open`, which the game ignores). It refuses while you host other players unless `force` is given (setting `protect_host`). The result is also logged. The same function is `ForgeJoin.join(host, port [, force])`, returning a short result text (`"ERROR: ..."` for a refusal).
  The tool's bridge script is fixed and built only from a validated host and port; without `ForgeJoin` it does the same `ClientTravel` itself:
  ```lua
  local h, p, t = "203.0.113.5", 7777, "203.0.113.5:7777"
  if ForgeJoin and ForgeJoin.join then return ForgeJoin.join(h, p) end
  local pc = forge.all("DunDefPlayerController")[1] or forge.all("PlayerController")[1]
  if not pc then return "ERROR: no player controller yet (is the main menu or a level loaded?)" end
  forge.call(pc, "ClientTravel", t, 0, false, nil)
  return "sent: ClientTravel " .. t
  ```
  Joining from the main menu works (the menu level has a `DunDefPlayerController`) with the ip net driver; with the Steam driver and no real Steam the game answers "Error initializing network layer." (see above). The manual console command the Play page shows is `forgejoin <address>`.
* `forgehost`: logs and prints the status: mode, NetMode, map, difficulty, players / max, port, **net driver** (`ip` = UDP, `steam` = opens no port without a real Steam client), mod-set hash and mod count (or why `modset.json` could not be read), whether `mp.json` is written, the last join.
  `forgehost start [Map] [force]` hosts without the menu (`ClientTravel("<Map>?listen")`, default `LobbyLevel_Normal`); refused with the Steam driver, with an invalid map name, or while hosting other players unless `force`. Lua: `ForgeJoin.host(map, force)`.
* Lua API: `ForgeJoin.join / parse / validate / status / report / snapshot / writeNow / modset / json / parseJson`. `mp.json` carries the contract fields plus `netMode`, `netDriver` (`ip` / `steam`) and `netDrivers` (always 0 in this build, kept for old readers; the tool drops unknown fields). `updated` is left out on purpose (the tool then uses the file's modification time;
  there is no wall clock in the sandbox). Player names are never written. Settings (`forge.settings`, mod `forgejoin`): `enabled`, `write_mp`, `interval` (1 to 15 s), `port`, `protect_host`, `history`, `netdriver` (`ip` default / `steam`). Forge menu: More > Multiplayer.
* Cost: a snapshot reads WorldInfo, the game replication info, the engine and the mod-set file; handles are cached (a `forge.all` scan costs about 6 ms), measured average 0.0001 ms per call, no per-frame code.
* Tests: `tests/lua/forgejoin_test.lua` (93 checks, run by `node tests/forgenet-tests.js` on both builds; address validation, JSON, modset, snapshot for modes 0 to 3, mp.json, join refusals and force, commands, menu page).

### Tool routes (`server/ext/lobby.js`)
`GET /api/play`, `/api/play/lobbies`, `/api/play/commands`; `POST /api/play/settings | host | invite | decode | join | ping | publish | whoami | favourite | history | modset/write`.
Joins accept only `{host, port, build}` after strict validation, are limited to 8 per 10 seconds and need the game running with `Bridge=1`; without them the answer carries the manual steps and `forgejoin <address>`. The Host tab's command list offers `forgehost start <map>`.
Nothing is sent to any server unless a lobby URL was configured; publishing is a button press (or auto-publish, off by default). Offline tests: `node tests/lobby-tests.js <work dir>`.

### Easy connect tunnel (`server/ext/tunnel.js`, Play page Host / Join / Settings, `tools/lobby-server.js` `/tunnel/*` and `--relay`)
Not part of the Lua contract: the game is only told to travel to `127.0.0.1:<local port>` (`ClientTravel`) through the same fixed join script as before (host `127.0.0.1`, port of the joiner's loopback proxy; the page passes `noHistory:true` so the proxy address is not remembered).
What the Lua side should know: while a host session runs, friends reach the game through `127.0.0.1:<game port>` from a per-friend loopback port, so the game sees each friend as a separate `127.0.0.1:<port>` client, not as the friend's real address.
Do not use client addresses for bans or limits. **Confirmed on 2026-12-15:** the game's transport is UDP on the game port (7777, `netstat -ano` while hosting) and the tunnel carried a real 64-bit client into a real 32-bit host's Tavern on loopback (local STUN responder; the real network, real NATs and the relay were not used with the game). TCP is not used.
Invite codes gain an optional field `t` = `{k: 26 char base32 key, e: ["ip:port"], l: lobby URL, r: 1}` (older tools ignore it; codes without it decode as before). Lobby listings gain `easy` and (only if the host opts in) `tk`.
Wire format, key derivation and limits: `docs/multiplayer.md` section 3b and the header of `server/ext/tunnel.js`. Offline tests: `node tests/tunnel-tests.js [work dir]` (loopback only, simulated NATs).
