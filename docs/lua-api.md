# Writing Lua mods

A mod is one Lua 5.4 file in `Binaries\Win32\ForgeMods\mods` (or `Win64`). Save it and it loads within a second while
the game runs. Switch one off with `<name>=0` under `[Mods]` in `forge.ini`. This page is the short tour. Where to go next:

* every function with its arguments, errors and a tested example: [API: the forge table](api-forge.md), [objects, calls and handles](api-handles.md) and [helper mods](api-mods.md) (the one-line tables are in the generated [API reference](api-reference.md));
* how a mod is built, reloaded, kept fast and safe in multiplayer, tested and shared: the [Mod author guide](mod-author-guide.md);
* a mod for a goal (HUD, wave modifier, item, enemy, menu page, key, host command, saved data): [Recipes](recipes.md); and 70 small complete mods in the [Cookbook](cookbook.md).

## The shape of a mod

```lua
-- 1. register at the top of the file: hooks, commands, per-frame code
forge.command("hi", function(args) forge.log("hi " .. tostring(args)) end)

-- 2. everything else happens inside those callbacks
forge.hook("DunDefPlayer.TakeDamage", function(call)
  call:set("DamageAmount", 0)
end)
```

`forge.hook`, `forge.after`, `forge.command` and `forge.tick` must run while the file loads. Calling them later (from
a timer, say) raises an error.

## Hooks

* `forge.hook("Class.Function", fn)` runs before the game function; `forge.after` runs after it.
* Name it `Class.Function`, or just `Function` for every class that has it.
* Only functions written in the game's script can be hooked (about 7,000). Native ones cannot.
* `call:get("Arg")` and `call:set("Arg", v)` read and change arguments by name; `call:block()` stops the original;
  `call:self()` is the object it runs on; `call:name()` is `Class.Function`.

## Objects

```lua
for _, pawn in ipairs(forge.all("DunDefPlayer")) do pawn:set("GroundSpeed", 900) end
local arch = forge.find("DunDefArchetypes.EnemyOrc")
```

`obj:get` and `obj:set` work for numbers, booleans, text, names, object references, vectors `{x,y,z}`, rotators
`{pitch,yaw,roll}` and colours `{r,g,b,a}`. Use `"Name[2]"` for an array slot. A handle stops working when the game
destroys the object; using it then raises a normal Lua error, so wrap risky reads in `pcall`.

## Calling game functions

```lua
local hm = forge.call(pc, "GetHeroManager")
forge.call(pc, "NotifyManaChanged", true)
```

Arguments go in the function's order; you may stop early, and `nil` leaves an argument at zero. A game call can fail, so wrap it in `pcall` when you cannot be sure.

## Timers and saved data

```lua
forge.timer(5, function() forge.log("five seconds later") end)
local id = forge.every(10, function() end)
forge.cancel(id)
forge.store("settings", { speed = 900 })
local s = forge.recall("settings", { speed = 450 })
```

Stored data lives in `ForgeMods\data\<mod>-<name>.lua`: numbers, text, booleans and tables of them, up to 256 KB. Call `forge.store` and `forge.recall` from the top level, hooks and timers (see the [warning](api-forge.md#forgestorekey-value)).

## Structs and lists (`Structs=1`)

Off by default in a fresh `forge.ini` (the starter package switches it on); see the Structs section of `MODDING.md` for the complete rules. With it on, struct properties give live
handles, `obj:array("List")` gives list handles, and `forge.callx` returns out parameters. It is experimental until
verified on your build.

## Drawing on screen

Hook `DunDefViewportClient.PostRender` with `forge.after`, take `call:get("Canvas")` and only touch the canvas there.
See the [HUD recipe](cookbook.md).

## Keys

F2 to F5 carry the unused commands `ControlEmulatorPlayer1` to `4`; hook one and `call:block()` it.

## Multiplayer

`ForgeNet` (from `forgenet.lua`) tells you if you are the host. God mode style changes should only touch your own hero
(`ForgeNet.isLocalPawn`). Hosting and joining were tested with two game windows on one PC; see [Multiplayer](multiplayer.md).

## Safety limits

* No file, program or native-code access, no `load`, `dofile`, `require`.
* 0.1 second per hook, command or timer. A mod's memory is capped at 96 MB.
* A hook that raises an error 20 times is switched off.
* If the loader does not recognise the game build, it turns itself off.
* Do not write to lists or text every frame: text and removed list items are not freed.

## Settings, menu and events

Options your players can change belong in `forge.settings.declare`: see [Settings](ref-settings.md). To add a page or a hotkey to the in-game menu see [In-game menu](ref-menu.md). Known-good hook names and the run events are in [Events and hooks](ref-events.md).

## Logging and debugging

`forge.log(...)` and `print(...)` write to `ForgeMods\forge.log`, prefixed with the mod name. In game the console
(F1) accepts `forge reload`. Wrap unknown reads: `local ok, v = pcall(function() return obj:get("X") end)`.
