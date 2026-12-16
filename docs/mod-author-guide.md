# Mod author guide

Everything between "I have an idea" and "other people use it": where files go, what the loader does with them, how to keep a mod fast and safe in multiplayer, how to test it without starting the game, and how to share it. The function lists are in the [API pages](api-forge.md); a first walk-through is [Your first mod](tutorial-first-mod.md); ready-made starting points are the [Recipes](recipes.md) and the [Cookbook](cookbook.md).

> **Rule of thumb.** Register at the top of the file, keep every callback tiny, read settings inside callbacks, touch only your own hero unless you are the host, and never assume a helper mod exists.

## Project layout

```text
Dungeon Defenders\Binaries\Win32\          (and Win64\ for the 64-bit game)
  dinput8.dll                  the loader (a proxy DLL; one source, a 32-bit and a 64-bit build)
  ForgeMods\
    forge.ini                  the loader's switches: [Forge] Structs, SafeMode, Bridge...; [Mods] name=0 switches a mod off
    settings.ini               the players' values of every declared setting, one section per mod
    forge.log                  what the loader and the mods wrote (forge.log, print, errors)
    mods\*.lua                 one file per mod; the file name is the mod name
    data\<mod>-<key>.lua       what forge.store keeps
    replays\ waves\ bosses\ heroes\ bridge\    the only other folders a mod may reach, through forge.fs
```

In this repository the same mods live in `ModTool\docs\cookbook\*.lua` (the examples), the bundled mods are installed from the starter package `packages\forge-starter-2.3.forgemod`, and the loader source is `loader\proxy.cpp`. A mod needs **no build step**: copy the `.lua` file into `ForgeMods\mods` of the build you play (the Mods page of the tool does that and keeps the 32 and 64-bit folders in step).

Name your file with lower case letters and digits (`mymod.lua`). The name is your mod's identity: it is the section in `settings.ini`, the prefix of your stored data and the key of `<name>=0` in `forge.ini`. **Load order is file-name order**: `forgenet.lua` loads before `heroswap.lua` and after `achievements.lua`.

## Lifecycle

| When | What runs | Budget |
|---|---|---|
| the game starts, or any `.lua` file in `ForgeMods\mods` changes, or you type `forge reload` | a **new Lua state** is made and every mod file runs top to bottom, in file-name order | 1 s CPU per file |
| a level loads | your `DunDefGameReplicationInfo.PostBeginPlay` hooks | 0.1 s per callback |
| every frame | `forge.tick` functions, then due timers | 0.1 s per callback |
| the game calls a hooked function | your `forge.hook` / `forge.after` functions | 0.1 s per callback |
| you type a command in the console (F1) | the function given to `forge.command` | 0.1 s |

Rules that follow from this:

1. **`forge.hook`, `forge.after`, `forge.command` and `forge.tick` only work while the file loads.** From a timer or a hook they raise `register hooks, commands and per-frame code at the top of the file, not while the game runs`. (`forge.timer` and `forge.every` work anywhere.)
2. **Everything is reset by a reload**: locals, globals, timers, and the connections your mod made to others. Keep what must survive in `forge.store` and in settings. A mod that adds a function to a global table of another mod must do it again after every reload; a mod that has changed a game value must **put it back** when switched off, or the value stays changed until the level ends.
3. **All mods share one Lua state.** Two files that both define a global `Utils` overwrite each other: use `local`, and one distinctive global name for anything you export (`MyMod = MyMod or {}`).
4. **An error is contained.** A file that raises while loading is marked `failed` (`forge.mods()` shows why) and the others load; a callback that raises is logged with your mod's name; a hook that raises 20 times is switched off.
5. **The game may not be ready when your file loads.** `forge.all` returns nothing on the title screen; the first level has not happened yet. Act on events (`PostBeginPlay`, `BeganCombatPhase`) and test with `if not thing then return end`.

### Hot reload

Saving the file is enough: the loader looks at the folder twice a second and logs `Mod files changed: reloading`. While you work, keep a console open (F1) and watch `ForgeMods\forge.log`. Typical loop: edit, save, type your command, read the log. Because the whole state is rebuilt, **write mods so that a reload in the middle of a wave is harmless**: take what you need from the game again (`forge.all`, `call:self()`), do not cache a handle across reloads (you cannot), and restore changed game values in a `forge.settings.onchange` handler or when the setting that enables the effect goes off.

### Switching mods on and off, and the safety nets

* `<name>=0` under `[Mods]` in `forge.ini` switches one mod off; the Mods page does it for you.
* The **crash guard** (`crashguard.lua`) breaks a crash loop: when a start crashed during the boot window, it switches off the mod named in the crash report (or the newest changed mod file), at most 3 mods; `forge.guard.status()` and `forge.mods()` (state `guard`) show it and `crashguard restore <mod>` lets it load again. The **boot guard** (`AutoSafeMode`) and `SafeMode=1` start the game with no mods at all.
* If a file is broken the loader keeps running; look for `Mod <name> failed to load: ...` in the log.

## Settings

Declare every option with `forge.settings.declare` (see [Settings](ref-settings.md) and [`forge.settings`](api-forge.md#settings)). The player then changes it in the in-game menu (Insert, **Mod settings**) or on the tool's Settings page, the value is saved, and you write no UI code. Read it **inside** your callbacks with `forge.settings.get`; to react to a change use `forge.settings.onchange(mod, fn)`.

* Give each setting a **default that is safe** (off, or a mild value) and a `min`/`max`: they are checked and clamped for you.
* Use `type = "choice"` for a short list, `bool` for a switch, `int` / `number` for amounts (`step` sets the size of one menu click).
* An option that **only the host can use** says so in `desc`; the menu shows the text under the row.
* The Settings page of the tool reads your `declare` call **as text** while the game is closed: write the table literally (constants, local constants and `..` are fine, function calls are not).

## Menu pages and keys

A mod that needs more than switches can add a page to the menu (`ForgeMenu.page`) and a rebindable hotkey (`ForgeKeys.register`); see [In-game menu](ref-menu.md) and the recipes. Both live in other mods that may load after yours: queue the registration (`ForgeMenuLater`) or register from `forge.timer(0.1, ...)`. A hotkey action that returns `false` leaves the key to the game.

## Performance rules

The game draws 60 or more frames a second; everything your mod does in a frame is paid 60 times a second. The 61 bundled mods together cost about 1.5 to 2 ms of a 16 ms frame in a busy wave; a good mod stays near **0.05 ms** while idle.

1. **`forge.all` and `forge.find` scan the whole object table** (about 7 ms for `forge.all` in a big level, a large share of a frame). Never call them per frame or per hit. Find once, keep the handle, check it with `pcall(function() return obj:path() end)`, look again when it died or on a new level; or use `ForgeNet.first("Class")` and `ForgeCache.find(path)`.
2. **Do work on events, not per frame.** `forge.after("...BeganCombatPhase")` beats a `forge.tick` that compares the wave number. When something must be polled, poll on a timer (`forge.every(0.5, ...)`) rather than every frame.
3. **Per-frame budget.** Aim for under 0.1 ms in `forge.tick` and in `PostRender`. A canvas call (`SetPos`, `DrawTile`, `DrawTextShadowed`) costs a few microseconds: draw a few dozen at most and measure with `forge.perf.snapshot()` (`drawCalls`) or the Performance page. The loader stops a callback after **0.1 s** of CPU time (`the mod ran too long`).
4. **Do not make garbage per frame**: build text only when it changed, keep tables and colour tables outside the callback (`local WHITE = {r=1,g=1,b=1,a=1}`).
5. **Writes are expensive or permanent.** Text written with `obj:set` and removed list items are never freed; `forge.store` writes a file; `forge.settings.set` writes `settings.ini`. Do these when something changed, not every frame.
6. **Read the cost.** `forge.perf.snapshot()` gives per-mod milliseconds per frame (`avgMs`, worst `maxMs`); the `perf` console command and the Performance menu page show it; the tool's Profiler graphs it. Check your mod there before you share it.
7. **A game value that the game rewrites** (`MaxManaPower` and many stats come from the hero's stats every few seconds) needs to be put back after the game's own update (`forge.after("DunDefPlayer.UpdateStats", ...)`), not in a loop.

## Multiplayer rules

In a multiplayer game one player is the **host** (a "listen server"; `ForgeNet.mode()` 2) and the others are **clients** (3). The game logic runs on the host: enemies, waves, loot and the values in `Main` belong to the host's copy.

1. **Ask `ForgeNet`**, do not guess: `ForgeNet.isHost()` is true in single player and when hosting, `isClient()` when joined.
2. **Change only your own hero.** A hook on `DunDefPlayer.TakeDamage` runs for every hero it sees; compare with `ForgeNet.isLocalPawn(call:self())` (identity, not the path) before you change the damage.
3. **Host-only features** (spawning enemies, changing waves or difficulty, giving loot, `ForgeMult`) start with `if ForgeNet and not ForgeNet.hostOnly("name") then return end`: a client gets a clear log line instead of a half effect. A client that changes `Main` only changes its own copy; the other players do not see it.
4. **Do not use `obj:path()` to tell players or enemies apart** (they share paths): use `obj:id()` or `==`.
5. **Mods must match.** Players with different mod sets can desync; the Play page compares the mod-set hash of host and client. A mod that changes only your screen (HUD, menu) is safe for others; a mod that changes the game rules should say "host only" and "every player needs it" in its header.
6. **Not replicated** (seen in the game): the host's change of `CurrentGameDifficulty` in the Tavern did not reach the client; `hostpanel` pushes mod settings from the host to clients on purpose. Test with two game windows (32-bit host, 64-bit client is the pair that was tested), see [Multiplayer](multiplayer.md).
7. Hosting and joining need the UDP net driver (`forge.netdriver("ip")`, done by the join helper); that is not something a gameplay mod sets.

## Testing

You can test a great deal **without the game**:

1. **Syntax**: `luac -p mymod.lua` (Lua 5.4; the project uses `C:\Users\<you>\tools\lua-5.4.9\bin\luac.exe`).
2. **The stub runner.** Copy your file to `docs/cookbook/` (it needs the four header lines `Title`, `Level`, `What it does`, `Uses`) and run `node tests/docs-examples-tests.js <work dir outside the game>`. It loads the file in the sandbox, calls every hook (with fake arguments), every command (with several argument strings), every timer, tick, menu page and hotkey, three times: with all helper mods, with none, and in a world without a level. It fails on any Lua error, on a hook name or property that no bundled mod uses in the game, and when you register after the load. `node tests/docs-tests.js <work dir>` checks the cookbook text and the site.
3. **In the game**: `forge.log` lines, console commands (F1), `forge reload`, `forge.mods()` (did it load?), `forge.perf.errors()` (what raised?), the menu's Self-test page. Test a new hook with a log line first: a name that does not exist is silently never called. Test **at the title screen, in a level with no hero, in a level with a hero, after a reload in the middle of a wave, as host and as client**.
4. **Save safety.** A mod that gives items or changes the save should say so in its header; test it with a copy of your save (the save editor keeps backups).

State in your pull request or submission what you verified in the game and what only in the stub; the examples in the cookbook are stub-tested, and the property, hook and function names in them are ones the bundled (game-tested) mods use.

## Packaging

A **package** (`.forgemod`) is a zip with `mod.json` and `mods\<name>.lua` for every mod it lists:

```json
{
  "format": 1,
  "id": "my-package",
  "name": "My package",
  "version": "1.0",
  "author": "You",
  "description": "What it does, in one sentence.",
  "loader": 1,
  "mods": ["mymod"],
  "depends": [],
  "conflicts": []
}
```

* `id`: lower case letters, digits, `-` and `_` (up to 60); `version`: `1`, `1.2`, `1.2.3` or `1.2.3.4`; `mods`: up to 200 safe names (60 before 0.8.0); `depends` / `conflicts`: package ids.
* Limits: at most 201 files, 200 KB per file, 2 MB unpacked, 3 MB for the package; no encrypted zips and no file that `mods` does not list.
* Build it on the **Mods** page (select the mods, Export) or with `server/modpack.js`. The tool lists what installing would do (new, update, downgrade; mods it would replace; hooks and commands that clash with installed mods) before it changes anything, and the Workshop page checks the package for both builds.
* Put a header comment in every file: what it does, its commands, its settings, whether it is host only, the builds you tested.

## Publishing to the Workshop index

The Workshop page shows packages from `packages\` and `data\workshop\` and an optional index. An index is **metadata only**: a listed package is never downloaded or installed by itself.

1. Put your `.forgemod` in `packages\` (or `data\workshop\`) and run `node server/ext/workshop.js --generate-index`, which rewrites `packages\index.json` from the packages it finds (name, version, author, description, tags, mods, builds, file, size, `sha256`).
2. To list a package you host elsewhere, add an entry to a hand-written `data\workshop\index.json` (same format: `{"schema":1,"packages":[{"id","name","version","author","description","tags":[],"mods":[],"builds":["32","64"],"file","sha256","url":"https://...","homepage":"https://..."}]}`); `url` and `homepage` must be `https`. The `sha256` is checked against the file when both are there. `GET /api/workshop/schema` returns the schema.
3. To offer a mod to the project, open the **Mod submission** issue form (it asks for the code, the tested builds, the hooks you verified in the game, the settings and how to credit you). A maintainer tries the mod before it is accepted; the rules (one file, `forge.*` only, settings declared, callbacks far below 0.1 s, no game assets, MIT or compatible) are in `CONTRIBUTING.md`.
4. Bump `version` for every release: the Workshop shows `update` only for a higher version and warns about a downgrade.

Mods are code that runs inside the game: say plainly what yours does, keep the callbacks small, and never ship game files or game art. Defender's Forge is an unofficial fan project and is not affiliated with or endorsed by Trendy Entertainment.
