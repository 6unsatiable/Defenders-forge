# Testing mods offline (luasim)

`tests/luasim/` is a **fake game** for the Lua mods: a plain Lua 5.4 program that provides the loader API (`forge.*`), a small object world (hero, friend,
enemies, towers, item box, HUD canvas) and a virtual clock. Mods are loaded into it exactly like the loader does it, and their hooks, timers, commands
and drawing code run for virtual minutes. No game, no loader, no dependencies (no luarocks, no lfs), runs on Windows and on Linux CI.

It tests **logic**. It cannot tell you that a game function exists or that a property has the type you think: that still needs the game
(see "What it cannot tell you").

## Run it

```
node tests/luasim-tests.js [work dir] [--quick] [--minutes N] [--only self,mods,behaviour] [--mods <dir>] [--contrib [dir]]
```

* Needs Lua 5.4: env `LUA_BIN`, else `lua5.4` / `lua54` / `lua` on `PATH`. Without it the test prints `SKIPPED` and exits 0 (like `forgenet-tests.js`).
* The mods are **copied** into the work dir first (default: a temp folder; it must be outside the game folder). The live files are only read.
* Mods tested: `Binaries\Win32\ForgeMods\mods` (Win64 is skipped when identical), or `--mods <dir>` / env `LUASIM_MODS`. Staged mods
  (`contrib/mods/*.lua`, or `--contrib <dir>` / env `LUASIM_CONTRIB`) are tested on top of the live set and held to the stricter rules for **new** mods.
* `--quick` = 2 virtual minutes, modes single + host (about 10 s). The full run is 10 virtual minutes in 4 modes (about 40 s on 6 cores).
* `tests/all.js` entry (add by hand, the file belongs to the lead): `['luasim (fake game; skips without Lua 5.4)', [t('luasim-tests.js'), path.join(work, 'luasim'), '--quick']]`.

Direct use without node: `lua tests/luasim/run.lua <modcheck|behaviour|selftest> <list file> [options]`, where the list file has one mod path per line.

## What the suites check

**S, harness self-test** (`selftest.lua`): the fake loader behaves like the real one (sandbox, hook order, timers, store, fs rules, settings, modes)
and the mod checks *fail* on deliberately bad mods in `tests/luasim/fixtures/` (syntax error, load error, global leak, bad settings, tick error, runaway loop,
`forge.all` on every frame, unrestored multiplier, duplicate command, late hook registration) while `fx_good.lua` passes. Read `fx_good.lua`: it is the pattern for a new mod.

**A, mod checks** (`modcheck.lua`), for every mod, in the modes single, host, client, dedicated:

| Check | Fails when |
|---|---|
| load | a mod does not load or raises while loading |
| settings | a number/int setting has no min and max, default outside the range, step <= 0 or larger than the range, a choice default that is not an option, no label (new mods: no description) |
| commands | a name is not lower case `[a-z0-9_-]`, two mods register the same command (the later one silently wins), a new mod has none; every command is run with `""` and `"help"` and must not raise |
| globals | a mod creates a global that is not in `tests/luasim/globals-whitelist.txt`, replaces a builtin or edits `string`/`table`/`math` (env `LUASIM_GLOBALS_EXTRA=Name1,Name2` for one run) |
| Forge menu | a page does not build, a row label/hint raises, a new mod adds no page (`onForgeMenu` pattern of `chaos.lua`) |
| play | 10 virtual minutes (waves, enemies, hits, drops, towers, a hero death, menu keys, victory) raise any error. Errors inside mod callbacks are caught and counted like in the loader |
| forge.all | more than 40 calls per virtual minute per mod (new mods: 10). Known heavy callers are in `HEAVY` at the top of `modcheck.lua` (today: `maps` 130) and reported, not hidden |
| cost | more than 1 ms of Lua per frame for one mod in the fake world (a relative measure; the real game is slower), timers or memory growing without bound |
| cleanup | for every mod with an `enabled` setting: turn it on, start a wave, turn it off in the middle: `Main` multipliers and the hero's speed/size/health are back |

The report ends with info lines: the heaviest `forge.all` callers and the mods that use the most Lua time per frame.

**B, behaviour** (`behaviour.lua`, `specs/*.lua`): godmode, chaos, forgemult (composition with chaos, runmods, bossevents, waves), bossevents, runmods, waves,
damagemeter, loot, perks, forgejoin. Each spec runs in host, client and single mode where the mod's behaviour differs. Specs of staged mods:
`contrib/specs/<modname>.lua`, picked up automatically by the runner.

## Writing a spec

```lua
-- contrib/specs/mymod.lua  (or tests/luasim/specs/mymod.lua + the name in SPECS in behaviour.lua)
return function(c)
  local t = c.t                       -- assertions: eq, near, truthy, falsy, contains, raises, noErrors
  local s = c.boot("host")            -- every mod of the set loaded into a fresh level; modes: single, host, client, dedicated
  local w = s.w                       -- the world: w.pawn, w.pc, w.friend (host), w.main, w.gri, w.enemies, w.canvas ...
  s:cmd("mymod on")                   -- console command (the line is split like the loader does)
  w:beginWave()                       -- GameReplicationInfo.BeganCombatPhase (after hooks), w:endWave(), w:newLevel()
  local e = w:spawnEnemy("Goblin")    -- through Main.WaveSpawnerCreateEnemy: mods may swap the template; fires DunDefEnemy.PostBeginPlay
  w:damage(e, 100, w.pc, w.pawn)      -- through Class.TakeDamage (before hooks, original, Died, after hooks); r.args.DamageAmount is what the game would use
  s:advance(5)                        -- 5 virtual seconds of frames: ticks, timers, PostRender hooks (s:advance(5, {render=false}) to skip drawing)
  t:eq("health doubled", w.main.props.GlobalEnemyHealthMultiplier, 2.0)
  t:noErrors("no errors", s)
end
```

Useful pieces:

* `s:fire("Class.Function", obj, { Arg = value }, original)` fires hooks by hand. `original(obj, args)` is the game's function; `call:block()` skips it.
  Hooks run through `forge.call` too when the sim knows the function's parameter names (`s:defineFunc(class, fn, impl, { "ArgA", "ArgB" })`).
* `s:new_obj(class, props, { funcs = { Name = function(self, ...) end } })`, `s:template(path, class, props)` (found by `forge.find`, never by `forge.all`), `obj:destroy()`.
* Object properties are plain tables: `obj.props.Health = 10`. `obj:get` of a property that is not there returns `nil` and is counted in `s.misses.get`;
  some properties raise like in the game when the class cannot have them (`Sim.PROP_OWNERS`, mods use `pcall(obj.get, ...)` to find out what an object is). `Sim.new{ strictProps = true }`
  makes every unknown list/array property an error. `s.misses.call` lists game functions mods called that the sim does not implement (they return nil).
* Settings: `forge.settings.*` is the loader's real Lua code (extracted from `loader/proxy.cpp`, vendored fallback `settings_prelude.lua`; `node tests/luasim-tests.js --update-prelude` refreshes it).
  `s:seedSetting(mod, key, value)` plays "value in settings.ini".
* Restarts: `Sim.new{ data = oldSim.data }` keeps `forge.store` files; `s.files.waves.name = { text = "{...}" }` puts a file in a `forge.fs` area; `Sim.new{ bridge = true }` is `Bridge=1`.
* Journal of writes: `Sim.new{ journal = true }` then `s.journal` lists `{ obj, key, value, mod }` for every `obj:set`.
* Time: the clock starts at 100 s and only moves with `s:advance`/`s:frame`; `forge.time()` is that clock. `os.time/date/clock` are the real ones.
* The sim is global state (`forge`, mod globals). One at a time; `s:close()` puts everything back (the harness does it for you between specs).
  Test code must keep its own references to `io`, `os.exit`, `print` taken before the first `load` (see `Sim.sys` and `t.lua`), because mods run with the loader's reduced library set
  (no `io`, `debug`, `require`, `load`, `dofile`, `loadfile`, `collectgarbage`; `os` has only `time`, `clock`, `date`).

## Faithful to the loader

Load order (file name), registration only while loading, lower-cased hook and command names, bare `Function` hooks for every class, `forge.timer`/`every` rules (minimum 0.01 s, 500 timers, `forge.cancel`),
`forge.store`/`recall` serializer limits and the file naming (**a console command runs as `command <name>`**, so data it stores is not found by the mod's timers: the `loot` mod works around this),
`forge.fs` areas and caps, `forge.settings` (real code), `forge.perf`/`forge.mods`/`forge.guard`, error isolation per callback and a CPU budget that stops runaway mod code (0.1 s per callback, 1 s while loading).
Objects compare by identity, handles of destroyed objects raise, vectors come back as copies.

## What it cannot tell you (needs the game)

* Whether a game function or property exists, its argument order, or what the game does with a value you write (the fake `obj:set` just stores it).
* Real frame cost: the `forge.all` budget is the reliable performance check (one call is about 7 ms in the game), the Lua time per frame is only relative.
* Timing relationships inside the engine (when `UpdateStats` rewrites a value, hook order between the engine's own functions), rendering, input, networking.
* Anything about assets (meshes, textures, maps).

A passing luasim run means: no Lua errors on the paths the driver plays, settings and commands are well formed, effects compose and are undone, host/client rules are kept. A staged mod
is still "staged: unit-tested only, not game-tested" until a game worker has run it.

## Findings the harness already made (kept as documented behaviour)

* `maps.lua` calls `forge.all("DunDefViewportClient")` / `("WorldInfo")` from its 1 s timers, about 120 per virtual minute (limit table `HEAVY`; `ForgeNet.first(cls)` would cache it).
* `ForgeNet.localPC()` falls back to the first controller when none is local, so on a dedicated server that player counts as "local" (godmode protects them).
* `ForgeKeys.register` re-declares the whole `forgekeys` settings list; the check accepts that and only objects to a *changed* definition of one setting by two mods.

## Adding a check or a world feature

* A new rule for all mods: add it to `modcheck.lua` and a bad fixture for it to `tests/luasim/fixtures/` plus an `expect(...)` line in `selftest.lua` (a check nobody proved can fail is worth nothing).
* A property or function the world lacks: `s:defineFunc("Class", "Name", impl)` in the spec, or permanently in `world.lua`. Check `s.misses` after a run to see what mods asked for.
* New deliberate global API table: one line in `tests/luasim/globals-whitelist.txt`.
