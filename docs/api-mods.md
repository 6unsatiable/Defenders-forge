# API: helper mods

Besides the `forge` table, the bundled mods define **globals that other mods can use**: `ForgeNet`, `ForgeMenu`, `ForgeKeys`, `ForgeJoin`, `ForgeMult`, `Dashboard`, `DamageMeter`, `Perks`, `Progress`... They exist only while the mod file that defines them is installed and not switched off, and **only after that file has loaded**. The one-line tables are in the [API reference](api-reference.md#helpers-from-the-bundled-mods); this page says how to use each safely. Every function named here is executed by a tested example, except the ones marked as documented only. The names are also checked against the helper mods' source.

## Using a helper that may be missing

Files load in file-name order and any helper can be switched off, so a mod must never assume one exists:

```lua
-- 1. at call time: test the global
local function mine(pawn) return not ForgeNet or ForgeNet.isLocalPawn(pawn) end

-- 2. a registration that needs a helper that may load later: queue it
local function onForgeMenu(fn)
  if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end
end

-- 3. any other helper: wait a moment (everything has loaded by then)
forge.timer(0.2, function() if Progress then Progress.on("wave", function() end, "mymod") end end)
```

`ForgeMenuLater` (a list of functions) is run by `forgemenu.lua` when it loads; `ProgressLater` (a list of `{event, fn, owner}`) is run by `forgeprogress.lua`. The tests run every example once with all helpers present, once without any (the queues are then run the way the menu would) and once in a world with no level.

## ForgeNet (`forgenet.lua`): single player, host or client

The question every multiplayer mod asks first. `ForgeNet.mode()` is **0** single player, **1** dedicated server, **2** hosting (listen server), **3** client; `modeName()` is its text. `isHost()` is true for 0 to 2 and `isClient()` for 3. The answers are remembered (a scan of the world costs milliseconds), so they are safe in per-frame code.

* `ForgeNet.localPC()` is your player controller (the one for which `IsLocalPlayerController` is true).
* `ForgeNet.controllers()` is every player controller; `ForgeNet.players()` is `{ { pc, name, pawn }, ... }`. Both rescan at most every 3 seconds.
* `ForgeNet.isLocalPawn(pawn)` is true for your own hero. Compare by identity, never by path (every pawn has the same path).
* `ForgeNet.hostOnly("what")` logs `what only works when you are the host` and returns `false` on a client: `if not ForgeNet.hostOnly("spawn") then return end`.
* `ForgeNet.first("Class", ttl?)` is the first live object of a class, remembered for `ttl` seconds (default 8); `ForgeNet.forget()` drops everything remembered (a new level does it by itself).

Examples: [Single player, host or client](cookbook.md#single-player-host-or-client) (`cookbook/net-status.lua`); [Everybody in the game](cookbook.md#everybody-in-the-game) (`cookbook/team-roster.lua`); [A command that only the host may use](cookbook.md#a-command-that-only-the-host-may-use) (`cookbook/host-only-command.lua`); [Tough hero (damage taken, with settings)](cookbook.md#tough-hero-damage-taken-with-settings) (`cookbook/tough-hero.lua`).

**Multiplayer rules for your mod:** change only your own hero (`isLocalPawn`); anything that spawns, changes waves or loot is for the host (`hostOnly`); a client cannot change the host's `Main` values (see the [Mod author guide](mod-author-guide.md#multiplayer-rules)).

## ForgeMenu (`forgemenu.lua`): the Insert menu

* `ForgeMenu.page("Title", build, meta?)` adds a page. `build()` returns a list of rows `{ label = fn, enter = fn, left = fn, right = fn, hint = fn }`; `label` must be a **function** (the row is drawn every frame and reads the current value), the others are optional. `meta = { group = "Gameplay", info = "short text" }` puts the page on the More page.
* `ForgeMenu.isOpen()`, `ForgeMenu.setOpen(bool)` open and close it; `ForgeMenu.goto_("main")` jumps to a page by internal name (the trailing `_` is part of the name); `ForgeMenu.state()` is `{ open, page, cursor, scroll, ... }`.
* `ForgeMenu.flash("text")` shows a message in the corner for five seconds, also while the menu is closed.
* `ForgeMenu.theme()` and `ForgeMenu.themeByName("gold" | "ocean" | "crimson")` return the colours (lists of `{r, g, b}`) so an overlay can match the menu; the second returns `nil` for an unknown name.

Every mod that declares [settings](ref-settings.md) already has a page on **Mod settings**; add a page only for actions and displays.

Examples: [A page in the Forge menu](cookbook.md#a-page-in-the-forge-menu) (`cookbook/menu-page.lua`); [Menu page with a group, a theme colour and a jump](cookbook.md#menu-page-with-a-group-a-theme-colour-and-a-jump) (`cookbook/menu-tour.lua`).

## ForgeKeys (`forgekeys.lua`): rebindable hotkeys

`ForgeKeys.register("id", { label, default, action, desc })` adds a binding to the **Key bindings** page. `id` uses letters, digits and `_`; `default` is a key name (`"F8"`, `"None"`); `action()` runs on the press and may return **text to flash**. An action that returns `false` did not use the key: it is not swallowed and reaches the game. Modifier keys are not part of a binding. The mod that loads before `forgekeys.lua` must register from `forge.timer(0.1, ...)`.

`ForgeKeys.get("id")` is the key name (`"None"` when unbound or unknown), `matches("id", key)` compares, `isBinding("id")` tells whether it was registered, `ids()` lists the ids in registration order, `set("id", "Key")` and `reset("id")` bind and restore the default, `conflicts("Key", "exceptId"?)` returns texts such as `the game uses F9 for screenshot`, and `capturing()` is the id waiting for a key press (or `nil`). `beginCapture`, `cancelCapture`, `isHeld`, `insertFallback` and `row` are used by the menu itself (documented only).

To read raw keys instead, hook `Console.InputKey` ([swallow a key](cookbook.md#swallow-a-key-press)).

Examples: [A hotkey the player can rebind](cookbook.md#a-hotkey-the-player-can-rebind) (`cookbook/hotkey.lua`); [Swallow a key press](cookbook.md#swallow-a-key-press) (`cookbook/swallow-key.lua`); [Refill mana with F5](cookbook.md#refill-mana-with-f5) (`cookbook/mana-refill-key.lua`).

## ForgeMult (`forgemult.lua`): shared enemy multipliers

Several mods scaling `GlobalEnemyHealthMultiplier` would overwrite each other. `ForgeMult.set("owner", "Prop", factor)` stores your **factor** (replacing your earlier one) and writes `original x every owner's factor` to `Main`; `clear("owner", "Prop"?)` removes one or all of your factors, and when the last one goes the original value is written back exactly. `get("owner", "Prop")` is your factor, `effective("Prop")` the value `Main` holds now (`nil` without a level), `list()` is `{ {owner, prop, factor} }` and `reset()` forgets everything without writing (a new level does that by itself, the game has reset its values). `set` raises unless the factor is a number above 0 and at most 1000.

Examples: [Share an enemy multiplier with other mods](cookbook.md#share-an-enemy-multiplier-with-other-mods) (`cookbook/shared-multiplier.lua`); [Stronger enemies as the waves go on](cookbook.md#stronger-enemies-as-the-waves-go-on) (`cookbook/wave-modifier.lua`); [Enemy health and damage multipliers](cookbook.md#enemy-health-and-damage-multipliers) (`cookbook/enemy-multipliers.lua`).

## ForgeCache (`forgemult.lua`)

`ForgeCache.find("Package.Path.Object")` is `forge.find` with a memory: the object is reused while its handle lives. `ForgeCache.put("path", obj)` remembers an object you found another way.

Example: [Look up templates without the cost](cookbook.md#look-up-templates-without-the-cost) (`cookbook/template-cache.lua`).

## ForgeJoin (`forgejoin.lua`): join, host and leave

The in-game half of the tool's Play page. The console commands are `forgejoin <ip:port>`, `forgehost`, `forgehost start [Map]` and `forgeleave [force]`; mods can call:

* `ForgeJoin.parse("ip:port")` gives `host, port` (a number; the port defaults to the `port` setting, 7777) or `nil, reason`; `ForgeJoin.validate(host, port?)` checks a pair (IPv4, `[IPv6]` or a host name; port 1 to 65535).
* `ForgeJoin.join(host, port, force?)`, `ForgeJoin.host(map?, force?)` and `ForgeJoin.leave(force?)` return **text**; text that starts with `ERROR:` is a refusal (the helper is off, no player controller yet, you are hosting other players and `force` is not set, hosting needs the `ip` net driver). `leaving()` is true while a leave is in progress.
* `ForgeJoin.status()` is `{ mode = "none" | "host" | "client", netMode, map, difficulty, players = { count, max }, port, modset, netDriver, ... }`, `snapshot()` the part written to `bridge\mp.json` (no names), `report()` logs and returns the status as text.
* `ForgeJoin.writeNow()` writes `bridge\mp.json` (needs `Bridge=1`; returns `true`, or `false, reason`), `ForgeJoin.modset(force?)` reads the mod set the tool wrote (`nil, reason` when there is none), `ForgeJoin.json(value)` and `ForgeJoin.parseJson(text)` are a small JSON writer and reader, because the sandbox has none.

Examples: [Check an address before you join](cookbook.md#check-an-address-before-you-join) (`cookbook/join-check.lua`); [Host, leave and bridge files](cookbook.md#host-leave-and-bridge-files) (`cookbook/host-and-leave.lua`).

## Dashboard (`dashboard.lua`)

The numbers and controls of the tool's Dashboard page. `Dashboard.arm(seconds?)` publishes the live numbers for 2 to 60 seconds (default 15) and returns `"armed N"`, `Dashboard.armed()` tells whether it is publishing, `Dashboard.names()` lists the whitelisted controls and `Dashboard.command("name", value)` runs one (the value is checked again; the result is text, `ERROR: ...` for an unknown name or bad value). Nothing the browser sends is ever run as Lua.

Example: [Use the dashboard's whitelisted controls](cookbook.md#use-the-dashboards-whitelisted-controls) (`cookbook/dashboard-controls.lua`).

## DamageMeter (`damagemeter.lua`) and CombatHud (`combathud.lua`)

`DamageMeter.snapshot(scope?, split?)` is `{ scope, wave, combat, total, dps, players = { { name, dmg, dps, kills, max, share, pet, petKills, isPet } } }` sorted by damage; `scope` is `"wave"`, `"level"` or `"session"` (default: the setting). Pets are folded into their owner unless `split` is true. `reset(scope?)`, `toggle()` (returns the new `show` value), `nextScope()` (returns the new scope), `history()` (finished waves) and `perf()` (the meter's own cost counters). `CombatHud.toggle()`, `waveMix()`, `bosses()`, `tracked()` and `perf()` are the same kind of accessors for the combat HUD (only `toggle` has an example).

Example: [Damage meter report](cookbook.md#damage-meter-report) (`cookbook/damage-report.lua`).

## HostPanel (`hostpanel.lua`): chat, kick, difficulty, votes

The actions (`chat`, `kick`, `setDifficulty`, `vote`, `readyStart`) are **host only**; on a client they return `false` and a reason such as `only the host can kick`. `HostPanel.chat(text)` sends a line to everybody, `find(nameOrNumber)` returns a roster player or `nil, reason`, `kick(who, reason?)` returns `true` or `false, reason` (never the local player), `difficulty()` is 0 (Easy) to 5 (Ruthless), `setDifficulty(n)` changes it, `vote("diff", value)` starts a vote, `voteState()` is the running vote. `readyStart()`, `readyState()`, `scoreboard(scope)` and `mvp(scope)` exist too (documented only). Players use `!help` in the chat.

Example: [Host tools: chat, difficulty and a vote](cookbook.md#host-tools-chat-difficulty-and-a-vote) (`cookbook/host-chat-tools.lua`).

## Perks (`perks.lua`)

Permanent upgrades bought with points earned by playing. `Perks.bonus(kind)` is the combined bonus now: a multiplier for `dmg`, `tdmg`, `hp`, `thp`, `mana`, `luck`, `speed`, `learner`; a damage-taken factor for `armor`; % of max health per second for `regen`. `Perks.points()` are unspent points, `award(n, why?, quiet?)` gives some, `level(id)` and `buy(id)` (`true`, or `false, reason`), `list()` is the tree, `state()` the saved state, `summary()` one line of text, `respec(confirm?)` refunds everything (asks twice unless `confirm` is true) and `restore()` puts every value the perks changed back. `Perks.temp(owner, kind, value)` adds a **temporary** bonus owned by your mod (removed by `clearTemp(owner)`); it composes with the perks and is capped.

Example: [Use the perk bonuses in your own mod](cookbook.md#use-the-perk-bonuses-in-your-own-mod) (`cookbook/perk-bonus.lua`).

## Progress (`forgeprogress.lua`): run events

Subscribe instead of hooking: `Progress.on(event, fn, owner)` with the events `level`, `runstart`, `wavestart`, `wave`, `kill`, `death`, `drop`, `tower`, `victory`, `gameover`, `runend` (one handler per event and owner; a mod that loads earlier queues in `ProgressLater`). Handlers run under `pcall`. `Progress.run()` is the current run `{ t0, started, tag, diff, final, wave, waves, kills, bosses, deaths, towers, drops, victory, gameover, ended }` or `nil`; `endRun(reason)` ends it, `emit(event, ...)` calls the handlers, `isHost()`, `tierOf(grade)` (rarity name of a quality grade 0 to 12) and `tierIndex(name)` (1 junk to 6 legendary).

Example: [React to the run's events](cookbook.md#react-to-the-runs-events) (`cookbook/run-events.lua`).

## Ach (`achievements.lua`)

Counters that unlock achievements and titles: `Ach.bump(stat, n?)` adds, `Ach.max(stat, v)` raises, `Ach.min(stat, v)` lowers a best-time counter, `Ach.stat(stat)` reads, `Ach.unlocked(id)`, `Ach.list()`, `Ach.title()`, `Ach.grantTitle(title, source?)` and `Ach.onUnlock(fn)` (fn gets the definition).

Example: [Count something for the achievements](cookbook.md#count-something-for-the-achievements) (`cookbook/achievement-counter.lua`).

## PerfProbe, WaveScripts, CustomEnemies, ForgeDefs

* **PerfProbe** (`perfprobe.lua`): `sample()`, `last()` (`{ uptime, window, frames, frameMs, fps, totalMs, mods = { { name, avgMs, maxMs, hooks, ticks, calls, drawCalls, errors } } }`), `history()`, `totalMs()`, `cost("mod")`, `file()`. Example: [Mod cost report with PerfProbe](cookbook.md#mod-cost-report-with-perfprobe) (`cookbook/cost-report.lua`).
* **WaveScripts** (`waves.lua`): data files in `ForgeMods\waves`: `list()`, `check(name)` (the checked script, or `nil, problems`), `load(name)` (`true`, or `false, problems`), `stop()`, `current()`, `status()`. Example: [Load a wave script by name](cookbook.md#load-a-wave-script-by-name) (`cookbook/wave-script-loader.lua`).
* **CustomEnemies** (`customenemies.lua`): `list()`, `def(name)`, `spawn(name, count?, where?)` (how many, or `0, reason`; host only), `reload()`, `baseClass(name)`, `bosses()`, `errors()`, `onEvent(fn)` (`"spawn"`, `"phase"`, `"died"`); `apply`, `template` and `forcePhase` exist too (documented only). Example: [Spawn a custom enemy](cookbook.md#spawn-a-custom-enemy) (`cookbook/custom-enemy.lua`).
* **ForgeDefs** (`commondefs.lua`): `parse(text)` reads a data file **without running it** (`nil, "line N: why"` for anything that is not plain data), `serialize(table)`, `read(area, name)`, `write(area, name, table)`, `list(area)`, `remove(area, name)` for `bosses` and `heroes`. Example: [Read and write a data file safely](cookbook.md#read-and-write-a-data-file-safely) (`cookbook/data-files.lua`).

## The rest

`CrashGuard`, `SelfTest`, `Replay`, `ItemSorter`, `ShoppingList`, `Blueprint`, `EffOverlay`, `Minimap`, `HeroSwap`, `ResumeRun`, `Rogue`, `Challenges`, `Pity`, `CustomHeroes`, `PvPScore`, `Spectate`, `Friends`, `Maps`, `Levels`, and `Layout` are in the [API reference](api-reference.md#helpers-from-the-bundled-mods) with their signatures (read from the mod files and checked against them by the docs test when the mods are installed). They have no cookbook examples because they drive large features of their own, each described in `MODDING.md`.
