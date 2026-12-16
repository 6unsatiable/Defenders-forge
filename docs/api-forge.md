# API: the forge table

Every function the loader gives a mod, one by one: what it takes, what it returns, what it does when it fails, and a **tested example** for each. This page is checked against `loader/proxy.cpp`; the one-line tables are in the generated [API reference](api-reference.md), the methods of objects and calls are on [API: objects, calls and handles](api-handles.md) and the helper mods (`ForgeNet`, `ForgeMenu`, ...) on [API: helper mods](api-mods.md).

> **How the examples are tested.** `node tests/docs-examples-tests.js <work dir>` loads every cookbook file with Lua 5.4 against a stub of the loader, calls every hook and command it registers, and counts which API functions ran. A function without an example that executed it fails the test. The stub follows the C++ (name rules, limits, error texts); it is not the game, so each example says what was and was not verified in the real game.

Conventions: `?` marks an optional argument, "raises" means a Lua error (use `pcall` to catch it), "nil, why" means two return values.

## The shape of every mod

A mod is **one Lua 5.4 file** in `ForgeMods\mods`. All mod files share **one Lua state**: a `local` belongs to its file, a global is seen by every mod (that is how `ForgeNet` and the other helpers work). Files load in file-name order, so a file called `a-mine.lua` loads before `forgenet.lua`. A hot reload (any `.lua` file in the folder changed, or `forge reload` in the console) closes the state and loads everything again: **locals, globals and timers are gone; `forge.store` and settings stay**.

Two kinds of code run: the **top level** of the file while it loads (1 second budget) and **callbacks** later (hooks, commands, per-frame functions, timers; 0.1 second of CPU time each). Registration functions only work at the top level.

## Registering code

### forge.hook(spec, fn)

Run `fn(call)` **before** the game runs a script function. `call` is a [call object](api-handles.md#call-objects-inside-a-hook).

* `spec` is `"Class.Function"` or `"Function"` (every class that has it); matching ignores upper and lower case.
* Only functions written in the game's script can be hooked (about 7,000). A name that does not exist or is native is **silently never called**: log from the hook to check.
* Several mods may hook one function; they run in load order.
* Raises when called after the file finished loading: `register hooks, commands and per-frame code at the top of the file, not while the game runs`. Raises for a wrong argument type.
* A hook that raises an error 20 times is switched off (`hook switched off after 20 errors` in forge.log); a mod's timers and commands go on.

Examples: [Log every wave](cookbook.md#log-every-wave) (`cookbook/wave-log.lua`); [Minimum damage on enemies](cookbook.md#minimum-damage-on-enemies) (`cookbook/damage-floor.lua`); [Swallow a key press](cookbook.md#swallow-a-key-press) (`cookbook/swallow-key.lua`).

### forge.after(spec, fn)

Same as `forge.hook`, but `fn(call)` runs **after** the game function finished. Arguments can still be read; changing them has no effect. Use it for "when something happened" (a wave began, an enemy spawned) and `forge.hook` for "change what happens".

Examples: [Log every wave](cookbook.md#log-every-wave) (`cookbook/wave-log.lua`); [Kill counter](cookbook.md#kill-counter) (`cookbook/kill-counter.lua`); [Announce item drops](cookbook.md#announce-item-drops) (`cookbook/drop-notice.lua`).

### forge.command(name, fn)

Add a console command (F1 in the game). `fn(args)` receives everything after the command name as **one string** (`""` when nothing was typed). The name is stored in lower case; a second mod registering the same name replaces the first, so pick a distinctive name (the bundled mods use `god`, `mana`, `spawn`, `give`, `meter`, `perks`, `progress`...). Raises after the load, like `forge.hook`. The command name `forge` is the loader's own.

A command should **never raise on odd input**: the test runs every command with empty text, numbers, words and addresses.

Examples: [Hello, console command](cookbook.md#hello-console-command) (`cookbook/hello-command.lua`); [Countdown with timers](cookbook.md#countdown-with-timers) (`cookbook/countdown.lua`); [Which mods loaded, and what went wrong](cookbook.md#which-mods-loaded-and-what-went-wrong) (`cookbook/mod-state.lua`).

### forge.tick(fn)

Run `fn(dt)` once per frame, `dt` in seconds (0 on the first frame). It runs from the viewport's frame callback, so it runs only while the game draws frames (not while a level loads). Raises after the load. A per-frame function that raises is **not** switched off (it is logged and called again next frame), so guard against spamming the log. Keep it very cheap: it runs 60 or more times a second, and `forge.all` inside it costs milliseconds.

Example: [Average frame time](cookbook.md#average-frame-time) (`cookbook/frame-time.lua`).

## Finding objects

### forge.all(class)

A table of every **live** object of a class, subclasses included (`forge.all("Pawn")` has heroes and enemies). Class names are matched ignoring case. Default objects (`Default__...`) and archetypes are not listed: use `forge.find` for those. An unknown class gives an empty table, not an error.

**Cost.** The loader scans the whole object table: about 7 ms with 240,000 objects. Never call it every frame; remember the result (and re-check it with `pcall(function() return obj:path() end)`, a handle dies with its object), or use `ForgeNet.first("Class")`, which does that for you.

Examples: [Wave counter on the screen](cookbook.md#wave-counter-on-the-screen) (`cookbook/wave-banner-hud.lua`); [Telling game objects apart](cookbook.md#telling-game-objects-apart) (`cookbook/who-is-who.lua`); [Single player, host or client](cookbook.md#single-player-host-or-client) (`cookbook/net-status.lua`).

### forge.find(path)

One object by its **full path** (`"DunDefArchetypes.EnemyOrc"`, ignoring case), or `nil`. Use it for templates and archetypes. The lookup walks the object table, so remember the answer; `ForgeCache.find` does that and checks the object before reusing it. Two live objects can have the same path (all enemies of a class do), then you get the first one: compare objects with `==` or `obj:id()`.

Examples: [Look up templates without the cost](cookbook.md#look-up-templates-without-the-cost) (`cookbook/template-cache.lua`); [Replace one enemy type with another](cookbook.md#replace-one-enemy-type-with-another) (`cookbook/swap-enemies.lua`); [Telling game objects apart](cookbook.md#telling-game-objects-apart) (`cookbook/who-is-who.lua`).

### forge.describe(objOrClassName)

A table of text lines describing the **properties** (`"prop DunDefPlayer.Health: Float [1x @300]"`) and **functions** (`"fn DunDefPlayer.TakeDamage(...)"`) of a class and its parents (at most 4000 lines). Pass an object or a class name; an unknown class raises `no class named X`, and it raises `the engine tables are not ready yet` very early in the start. This is how you find property and function names: loop over the lines and filter.

Example: [Find property and function names](cookbook.md#find-property-and-function-names) (`cookbook/describe-class.lua`).

## Calling the game

### forge.call(obj, "Function", args...)

Call a game function on an object and return its **return value** (nothing when the function returns nothing). Arguments go in the order of the function's parameters (look them up with `forge.describe`); you may stop early, and a `nil` leaves that argument at zero/empty. Numbers, booleans, text, names, objects, vectors `{x,y,z}`, rotators `{pitch,yaw,roll}` and colours `{r,g,b,a}` are accepted; a struct result comes back as a table copy. A table or handle passed for an *out* parameter is written back after the call.

Raises: `X has no function Y`, `Y takes N argument(s)` when you give too many, `this object no longer exists in the game` for a dead handle, `calling game functions is not available on this game build` when the loader did not recognise the build. Wrap calls whose success you cannot guarantee in `pcall(forge.call, obj, "Fn", ...)`.

Only call functions with game-tested names; the cookbook lists the ones the bundled mods use (`GetHeroManager`, `GetHealth`, `HealDamage`, `ServerWantToSkipBuildPhase`, `Spawn`, `ClientTravel`, the canvas drawing functions...). Calling at the wrong moment can crash the game: try new functions with a hero in a quiet level.

Examples: [Call game functions safely](cookbook.md#call-game-functions-safely) (`cookbook/call-and-pcall.lua`); [A command that only the host may use](cookbook.md#a-command-that-only-the-host-may-use) (`cookbook/host-only-command.lua`); [On-screen play timer](cookbook.md#on-screen-play-timer) (`cookbook/playtime-hud.lua`).

### forge.callx(obj, "Function", args...)

Like `forge.call`, but returns the result (`nil` if the function has none) **followed by every out parameter**, in order. Needs `Structs=1`; without it the call raises `struct and list access is switched off: set Structs=1 under [Forge] in forge.ini, then type 'forge reload'`. The menu uses it to measure text: `local _, w, h = forge.callx(canvas, "TextSize", text, 0, 0)`.

Example: [Measure text with out parameters](cookbook.md#measure-text-with-out-parameters) (`cookbook/out-parameters.lua`).

## Timers and time

All timers run on the frame callback, so their resolution is one frame. Timers are cleared by a reload. At most **500** timers exist at once (`too many timers`).

### forge.timer(seconds, fn)

Run `fn()` once after `seconds` (anything below 0.01 becomes 0.01). Returns an integer id for `forge.cancel`. Can be called at any time, also from inside a timer or hook (unlike hooks and commands).

### forge.every(seconds, fn)

Run `fn()` repeatedly. The next run is scheduled when the previous one starts, so a slow callback does not pile up. Returns an id. A callback that raises stays scheduled: cancel it yourself when it should stop.

### forge.cancel(id)

Stop a timer (`id` must be an integer from the two functions above). Cancelling an unknown or finished id does nothing.

### forge.time()

Seconds on a steady clock (the PC's high-resolution counter): use it for **durations** (`forge.time() - t0`), not for the date; use `os.time()` for the date.

Examples: [Countdown with timers](cookbook.md#countdown-with-timers) (`cookbook/countdown.lua`); [Break reminders with timers](cookbook.md#break-reminders-with-timers) (`cookbook/reminder-timers.lua`); [Log how long each wave takes](cookbook.md#log-how-long-each-wave-takes) (`cookbook/wave-timer.lua`).

## Saved data

### forge.store(key, value)

Keep a value between games in `ForgeMods\data\<mod>-<key>.lua`. `value` may be a number, text, boolean or a table of those (keys text or numbers, nested up to 8 levels, up to **256 KB**); anything else (a function, a game object, a metatable) raises `only numbers, text, booleans and tables of them can be stored (up to 256 KB)`. `key` uses letters, digits, `-` and `_`, 1 to 60 characters (`stored names may use letters, digits, - and _ only`). The mod name is the **file name**, so renaming a mod file loses its data. The file is written atomically.

> **Warning.** The owner name comes from what the loader is running *right now*: during a hook, a timer or the load it is your file name, but while a **console command** runs it is `command <name>` and while a **per-frame function** runs it is `per-frame code` (cleaned to letters and digits: the data goes to `commandsavedcount-key.lua`). Code that runs inside a command or a `forge.tick` function therefore reads and writes different files than code in hooks, even if the function was written in your file. Call `forge.store` and `forge.recall` from hooks, timers or the top level, and let a command only read your own variables.

### forge.recall(key, default)

The stored value, or `default` (`nil` when you give none) if nothing was stored or the file cannot be read. The data is read as a table literal without access to any function, so a hand-edited file cannot run code.

Do not store every frame (it writes a file); store when something changed or on a timer.

Examples: [Remember something between games](cookbook.md#remember-something-between-games) (`cookbook/saved-counter.lua`); [Count deaths, report the result](cookbook.md#count-deaths-report-the-result) (`cookbook/death-and-victory.lua`).

## Logging

### forge.log(...)

Writes the values (each through `tostring`, joined with spaces) to `ForgeMods\forge.log` as `[modname] text`. `print` is the same function. Use it for status; a mod that logs every frame fills the disk.

Examples: [Log every wave](cookbook.md#log-every-wave) (`cookbook/wave-log.lua`); [Hello, console command](cookbook.md#hello-console-command) (`cookbook/hello-command.lua`).

## Settings

`forge.settings` holds the options of a mod: declared once, shown in the in-game menu and on the tool's Settings page, saved to `ForgeMods\settings.ini`. The behaviour is the loader's own Lua code, which the test runs unchanged. The page [Settings for your mods](ref-settings.md) explains the player's view; this is the function list.

### forge.settings.declare(mod, defs, opts?)

Declare the settings of a mod. `mod` and each key use letters, digits, `-` and `_` (keys also `.`), up to 60 characters. `defs` maps a key to a table `{ type, default, min, max, step, options, label, desc, order }`; `type` is `"bool"`, `"int"`, `"number"`, `"string"` or `"choice"` (a bool/int/number/string is also guessed from the default, and a plain value `name = "bob"` is a shorthand). A `choice` needs a non-empty `options` list. `opts.label` is the mod's name in the menu. Declaring the same mod again replaces the earlier declaration (a reloaded file does that).

Raises (with the setting name in the message): a bad name, an unknown type, a choice without options, no type and no default, a default that does not fit. A missing default is `false`, `""`, the first option or the minimum (else 0). `step` defaults to 1 for an int and about a twentieth of the range for a number.

Examples: [Tough hero (damage taken, with settings)](cookbook.md#tough-hero-damage-taken-with-settings) (`cookbook/tough-hero.lua`); [Run speed that is remembered](cookbook.md#run-speed-that-is-remembered) (`cookbook/speed-setting.lua`); [Swallow a key press](cookbook.md#swallow-a-key-press) (`cookbook/swallow-key.lua`).

### forge.settings.get(mod, key, default?)

The stored value coerced to the declared type, else `default` if you gave one, else the declared default. Without a declaration it returns what was stored (or `default`). It is cheap: **read the setting inside your hook** instead of copying it at load, or a change in the menu will not reach your code. Raises for names that break the rules above.

### forge.settings.set(mod, key, value)

Store a value and return what was stored. A declared setting coerces the value (`"false"` and `0` become false, `2.6` becomes 3 for an int, text to a number) and clamps it to `min` and `max`; a `choice` must be one of its options; text is cut to 200 characters. Raises `forge.settings.set(mod, key): the value needs a number` (and similar) for a value that does not fit, and for NaN, infinity, tables or functions. `nil` removes the stored value. The `onchange` handlers run when the value really changed. Errors out when the settings file is locked by another program or full (5000 values).

### forge.settings.reset(mod, key)

Same as `set(mod, key, nil)`: the declared default again. Returns the new value.

### forge.settings.nudge(mod, key, dir)

One step: toggles a bool, cycles a choice (wrapping), moves a number by its `step` (`dir` > 0 up, otherwise down) inside `min` and `max`. Returns the new value. Raises when the setting is not declared.

### forge.settings.onchange(mod, fn)

Call `fn(key, new, old, mod)` when a setting changes through `set`, `nudge`, `reset` or the menu. `mod` may be `"*"` for every mod. An error in a handler is logged and ignored. Raises when `fn` is not a function.

### forge.settings.declared()

Every declared mod: `{ { mod, label, settings = { { key, type, default, min, max, step, label, options, value } } } }`, sorted by label.

### forge.settings.definition(mod, key)

The declaration table of one setting, or `nil`.

### forge.settings.format(def, value?)

The text the menu shows: `ON` / `off` for a bool, integers and numbers without trailing zeros, text as is. Without `value` it formats the default.

Examples: [Read and change any mod's settings](cookbook.md#read-and-change-any-mods-settings) (`cookbook/settings-tour.lua`); [Watch settings change](cookbook.md#watch-settings-change) (`cookbook/settings-watch.lua`); [A page in the Forge menu](cookbook.md#a-page-in-the-forge-menu) (`cookbook/menu-page.lua`).

## Files, cost and the crash guard

These tables are provided by the loader. The files a mod may touch are only the **areas** of `forge.fs`, plus `forge.store` and settings.

### forge.fs.write(area, name, text)

Write `ForgeMods\<area>\<name>` atomically. Returns `true`, or `nil, reason`. Areas: `replays` (names 1 to 64 characters `A-Za-z0-9_-`, up to 8 MB, `.json`), `bosses` and `heroes` (lower case names up to 40 characters, up to 256 KB, `.lua` files that other mods parse as data and never run) and `bridge` (only the names `perf`, `selftest` and `mp`, up to 512 KB, and only while `Bridge=1`). `waves` is read-only. Raises for an unknown area, a read-only area, a bad name or a non-text argument; returns `nil, "the text is too large"` for a too long text.

### forge.fs.read(area, name)

The text of a file, or `nil` when it does not exist (`nil, "the file is too large"` over the cap). Readable: `waves` (lower case names, up to 2 MB), `replays`, `bosses`, `heroes`; from `bridge` only `modset` and only while `Bridge=1`.

### forge.fs.list(area)

`{ { name, size, time }, ... }` newest first (`time` is epoch seconds; at most 2000 entries). Areas `waves` and `replays` list `.json`, `bosses` and `heroes` list `.lua`. Raises for `bridge`.

### forge.fs.remove(area, name)

Delete one file in `replays`, `bosses` or `heroes`. Returns whether something was deleted. Nothing else can be deleted.

Examples: [Copy and delete recorded replays](cookbook.md#copy-and-delete-recorded-replays) (`cookbook/replay-copy.lua`); [Read and write a data file safely](cookbook.md#read-and-write-a-data-file-safely) (`cookbook/data-files.lua`).

### forge.perf.snapshot(reset?)

What the mods cost since the last reset: `{ uptime, window, frames, frameMs, fps, totalMs, mods = { { name, avgMs, maxMs, hooks, ticks, calls, drawCalls, errors, allCalls, allMs } } }`. `avgMs` is milliseconds per frame, `maxMs` the worst frame, the time of a nested hook is charged to the mod that owns it. `reset = true` starts a new window, which also resets what `PerfProbe` and the tool's Profiler read: do not pass it in a shared mod.

### forge.perf.errors(sinceSeq?)

The last 40 errors raised by mod code, `{ { seq, mod, msg, t } }`, only those with `seq` above `sinceSeq` (default all). Remember the highest `seq` you saw.

### forge.mods()

What the last load did with every mod file: `{ { name, state, error, hooks, ticks, commands, loadMs } }` where `state` is `"loaded"`, `"failed"` (with `error`), `"off"` (`<name>=0` under `[Mods]`) or `"guard"` (switched off by the crash guard).

Examples: [What the mods cost, on the screen](cookbook.md#what-the-mods-cost-on-the-screen) (`cookbook/mod-cost-hud.lua`); [Which mods loaded, and what went wrong](cookbook.md#which-mods-loaded-and-what-went-wrong) (`cookbook/mod-state.lua`).

### forge.guard.status()

`{ enabled, lastGood, note, disabled = { { mod, time, reason, crash } }, history = { { time, mod, action, reason } } }`.

### forge.guard.restore(modOrAll)

Release mods the crash guard switched off (`"all"` or one mod name); they load at the next reload or start. Returns how many were released.

### forge.guard.disable(mod)

Switch a mod off through the guard list until it is restored. Returns `true`, or `false` when it was already off. Raises for a name that is not a mod name and for `crashguard` itself.

Example: [Crash guard helper](cookbook.md#crash-guard-helper) (`cookbook/guard-tool.lua`).

## Seldom needed

### forge.netdriver(which?)

Which network driver the engine uses to listen and connect. Returns `"steam"` (the game's default, Steam's own sockets: no port opens without a real Steam client), `"ip"` (UDP, port 7777) or `nil` when the flag was not found on this build. With `"ip"` or `"steam"` it switches the driver; anything else raises `forge.netdriver: use "ip" or "steam"`. The `forgejoin` mod sets it from its `netdriver` setting.

Example: [Choose the network driver](cookbook.md#choose-the-network-driver) (`cookbook/net-driver.lua`).

### forge.cursor()

`{ x, y, w, h, focused, visible }`: the pointer relative to the game window, the window size, whether the window is in front and the pointer shown. `nil` when the window is not found.

Example: [Where is the mouse pointer](cookbook.md#where-is-the-mouse-pointer) (`cookbook/cursor-readout.lua`).

### forge.crashtest()

Crashes the game on purpose to test the crash report. Without `CrashTest=1` under `[Forge]` in `forge.ini` it only raises `forge.crashtest needs CrashTest=1 in forge.ini`. Never ship it in a mod for others.

Example: [Test the crash report](cookbook.md#test-the-crash-report) (`cookbook/crash-report-test.lua`).

## The safe Lua you get

`string`, `table`, `math`, `utf8`, `coroutine`, the basic functions (`pairs`, `pcall`, `setmetatable`, `tostring`...) and `os.time`, `os.clock`, `os.date`. No `io`, `os.execute`, `load`, `dofile`, `loadfile`, `require` or `collectgarbage`. A mod's memory is capped at 96 MB. A callback that uses its budget raises `the mod ran too long (stopped)`: the budget is **CPU time of the game thread** (0.1 s for a callback, 1 s for the load), so a moment when the PC was busy elsewhere does not stop a mod, but a loop that never ends does.

## 32-bit and 64-bit

The Lua API is the same in both builds; the same mod file runs on `Win32` and `Win64` (the bundled mods are byte-identical in both). What differs is internal: the 64-bit loader finds its addresses at start, checks the engine's memory layout and writes `64-bit layout check failed` and turns hooks off (leaving the game untouched) when it does not match; both turn `forge.call` off (`calling game functions is not available on this game build`) when they do not recognise the build. Each build has its own `ForgeMods` folder, `forge.ini`, settings, stored data and save file, so install the mod in both folders (the Mods page copies between builds). `obj:id()` is the object's address: a 32-bit number in the 32-bit game, a larger integer in the 64-bit game; use it only as an opaque key. Tested in both: hooks, calls, settings, handles (see the [feature matrix](feature-matrix.md)); the examples on this page were run in the stub only.
