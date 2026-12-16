# Your first mod in 10 minutes

You will write three tiny Lua mods, each a little bigger than the last: a console command, a command that changes the game, and a mod with its own settings that shows up in the in-game menu. You need the loader installed ([Install](install.md)) and the game started with **Play with Live Editing.bat** (32-bit) or **Play 64-bit with Mods.bat**.

> **Note.** The hook and property names below are the ones the bundled, game-tested mods use. The last mod is also in the [cookbook](cookbook.md#tough-hero-damage-taken-with-settings); the documentation tests check that it parses, runs against a stand-in `forge` table and uses only functions that exist. It has not been played in a game window by the documentation authors, so if a name does not behave on your build, the log (step 4) tells you why.

## 1. Find the mods folder

Mods are plain text files with the extension `.lua`. The loader reads them from the `ForgeMods\mods` folder next to the game program:

| Game build | Folder |
|---|---|
| 32-bit | `<game>\Binaries\Win32\ForgeMods\mods` |
| 64-bit | `<game>\Binaries\Win64\ForgeMods\mods` |

You can also use the **Mods** page of the tool (**Install mod...**), which checks the file and puts it in the right folder.

## 2. Say hello (2 minutes)

Create `hello.lua` in that folder with this content:

```lua
forge.command("hello", function(args)
  local name = (args or ""):match("%S+") or "world"
  forge.log("Hello, " .. name .. "!")
end)
```

Save it. The loader notices the new file within a second and loads it, even while the game runs. In the game:

1. Press **F1** to open the console.
2. Type `hello Bob` and press Enter.
3. Open `ForgeMods\forge.log` (or the log view on the **Mods** page). The new line starts with the mod name: `hello`.

> **Tip.** Typing `forge reload` in the console reloads every mod at once. Normally you do not need it: saving the file is enough.

What happened: `forge.command("hello", fn)` registers a console command. The function receives everything typed after the command name as one string (`args`). `forge.log(...)` writes a line to the log. Registering must happen **when the file loads** (at the top level of the file), not inside a callback.

## 3. Change something in the game (3 minutes)

Create `mymana.lua`:

```lua
forge.command("mymana", function(args)
  local n = tonumber((args or ""):match("%S+")) or 5000
  local pc = forge.all("DunDefPlayerController")[1]
  if not pc then forge.log("mymana: not in a level") return end
  pc:set("MaxManaPower", n)
  local pawn = pc:get("Pawn")
  if pawn then pawn:set("MaxManaPower", n) end
  pc:set("ManaPower", n)
  forge.call(pc, "NotifyManaChanged", true)
  forge.log("mana set to " .. n)
end)
```

Start a level, press F1 and type `mymana 8000`. Your mana limit rises and the bar fills.

The pieces you just used:

* `forge.all("Class")` returns every live object of a class; `[1]` takes the first one (you).
* `obj:get("Property")` and `obj:set("Property", value)` read and write the game's properties by name.
* `forge.call(obj, "Function", args...)` runs one of the game's own script functions.
* `tonumber(...) or 5000` gives a default when you type no number. Lua checks nothing for you, so guard against `nil` as shown (`if not pc`).

The same mod is in the cookbook as [Set maximum mana](cookbook.md#set-maximum-mana). The [API reference](api-reference.md) lists every function.

## 4. When something goes wrong

* Nothing happens: open `forge.log`. A syntax error in your file is reported there.
* **"register hooks ... at the top of the file"**: you called `forge.hook`, `forge.command` or `forge.tick` inside another function. Move it to the top level.
* **"the mod ran too long (stopped)"**: every hook, command and timer has 0.1 seconds. Do less per call, or spread the work out with `forge.every`.
* A hook that raises an error 20 times is switched off by the loader. Fix the error and save.
* More in [Troubleshooting](troubleshooting.md).

## 5. A mod with settings (5 minutes)

Hard-coded numbers are a pain to change. Declare them as **settings** and the loader, the in-game menu and the tool's Settings page all know about them. Create `toughhero.lua`:

```lua
forge.settings.declare("toughhero", {
  enabled = { type = "bool",   default = true, label = "Enabled" },
  taken   = { type = "number", default = 0.5, min = 0, max = 1, step = 0.05, label = "Damage taken", desc = "1 = normal damage, 0 = none" },
}, { label = "Tough Hero" })

local function soften(call)
  if not forge.settings.get("toughhero", "enabled") then return end
  if ForgeNet and not ForgeNet.isLocalPawn(call:self()) then return end   -- only your own hero
  local d = tonumber(call:get("DamageAmount")) or 0
  call:set("DamageAmount", math.floor(d * forge.settings.get("toughhero", "taken") + 0.5))
end

forge.hook("DunDefPlayer.TakeDamage", soften)
forge.hook("DunDefPlayer_Summoner.TakeDamage", soften)
```

What this does:

* `forge.hook("Class.Function", fn)` runs `fn` **before** the game runs that function. The argument `call` gives you the game function's arguments: `call:get("DamageAmount")` reads one, `call:set(...)` changes it, and the game then uses the changed value. Use `forge.after` to run afterwards, and `call:block()` to stop the original altogether.
* The hero classes `DunDefPlayer` and `DunDefPlayer_Summoner` both need a hook, because the Summoner has its own `TakeDamage`.
* `ForgeNet.isLocalPawn(call:self())` makes the mod protect only **your** hero in a multiplayer game. `ForgeNet` comes from the bundled `forgenet.lua`; the `ForgeNet and ...` test keeps your mod working if that file is absent.
* `forge.settings.declare(mod, table, { label = ... })` describes each setting (type, default, range, label). Values are stored in `ForgeMods\settings.ini`, read again within a second when the file changes, and a value you set is clamped to the range you declared.

Now change the value without touching the code:

1. In the game press **Insert** to open the Forge menu, then pick **Mod settings** and find **Tough Hero**. Left and right change **Damage taken**. The new value applies at once because the hook reads it each time.
2. Or open the tool's **Settings** page: the mod is listed there with a slider, even while the game is closed (the page reads the `declare` call from your file).
3. Or edit `settings.ini` by hand under the `[toughhero]` heading.

Details: [Settings reference](ref-settings.md) and [In-game menu](ref-menu.md).

## 6. Share it

Open the **Mods** page, choose **Export package...** and pick `toughhero`. You get a single `.forgemod` file with name, version and description that a friend installs from the **Workshop** or **Mods** page. See [Mods page](guide-mods.md).

## Where next

* Browse the [Cookbook](cookbook.md): small mods to copy, each with a one-line description.
* Learn the shape of every mod in [Writing Lua mods](lua-api.md).
* React to game events: [Events and hooks](ref-events.md).
* Want to make something you can play together with a friend? [Host a game with a friend](tutorial-host-with-friend.md).
