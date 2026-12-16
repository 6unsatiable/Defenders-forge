# Accessibility and input mods

> **Status: live in both builds since 2026-12-16, tested in the game with limits** (see [feature-matrix.md](feature-matrix.md)). `forgepad` was tested with injected
> controller keys only, never with a physical controller. The palettes were not judged by colour-blind players. The subtitle boss line was not seen in the game.
> The "Needs the game" notes below were written before testing; the feature matrix says which of them are now answered.

| Mod | What it does | Command | Forge menu page |
|---|---|---|---|
| `forgepad` | A gamepad drives the Forge menu and picks draft choices | `forgepad` | Gamepad |
| `colorblind` | Colour-blind palettes and high contrast for the menu and the HUD panels, plus a `ForgeTheme` registry for other mods | `colorblind` | Colour vision |
| `hudlayout2` | Drag, resize and reset the on-screen panels with the mouse; named layouts | `hudedit` | HUD editor |
| `subtitles` | A text panel with the important events (wave, boss, drops, hero down, achievements), with history | `subtitles` | Subtitles |

Run the tests: `node tests/contrib-access-tests.js [work dir outside the game] [--quick]` (needs Lua 5.4, env `LUA_BIN`; skips without it).
`node tests/all.js <work dir>` runs them too.

All four mods follow the rules of the other mods: every option is declared with `forge.settings.declare` (limits, steps, labels, descriptions), there is a console
command, a Forge menu page through `onForgeMenu`, no per-frame `forge.all`, callbacks are protected, and switching a mod off puts everything back.
Nothing here changes game state, so none of them needs host authority; each player sees and uses them on their own PC.

## Controller key names

The game reports a controller button through `Console.InputKey` with a key name, exactly like a keyboard key. The names below were read from the name table
of `UDKGame\CookedPCConsole\Engine.upk` with `server/upk.js` (read only), and `tests/contrib-access-tests.js` re-checks every name the mods use against it:

| Group | Names |
|---|---|
| Face buttons and menu buttons | `XboxTypeS_A`, `XboxTypeS_B`, `XboxTypeS_X`, `XboxTypeS_Y`, `XboxTypeS_Start`, `XboxTypeS_Back` |
| Shoulders, triggers, stick clicks | `XboxTypeS_LeftShoulder`, `XboxTypeS_RightShoulder`, `XboxTypeS_LeftTrigger`, `XboxTypeS_RightTrigger`, `XboxTypeS_LeftThumbstick`, `XboxTypeS_RightThumbstick` |
| D-pad | `XboxTypeS_DPad_Up`, `XboxTypeS_DPad_Down`, `XboxTypeS_DPad_Left`, `XboxTypeS_DPad_Right` |
| Sticks as digital keys (made by the engine) | `Gamepad_LeftStick_Up/Down/Left/Right`, `Gamepad_RightStick_Up/Down/Left/Right` |
| Analog axes (not used by these mods) | `XboxTypeS_LeftX`, `XboxTypeS_LeftY`, `XboxTypeS_RightX`, `XboxTypeS_RightY`, `XboxTypeS_LeftTriggerAxis`, `XboxTypeS_RightTriggerAxis` |

The same names appear in `UDKGame\Config\DefaultInput.ini`, `UDKInput.ini` and in the game's own binding table (`forgekeys.lua` already skips names that start with `Xbox`
when it captures a key). Re-check by hand:

```powershell
node -e "const {Package,decompress}=require('./server/upk.js');const fs=require('fs');const d=fs.readFileSync('../UDKGame/CookedPCConsole/Engine.upk');let p;try{p=new Package(decompress(d))}catch(e){p=new Package(d)};console.log(p.names.filter(n=>/^(XboxTypeS_|Gamepad_)/.test(n)).join(' '))"
```

**Needs the game:** that these names arrive as `Key` values in the Lua hook (they exist in the name table, which is strong evidence, but only a run with a controller shows it),
which `Event` values a held button produces, and whether the D-pad also produces the `Gamepad_LeftStick_*` keys on some drivers (then a press would count twice; the first binding of a key wins, a repeat is ours).

## forgepad: gamepad for the Forge menu and drafts

Default buttons (every one is a setting under Mod settings > Gamepad; a value is a key name, `a|b` means either button, `a+b` is a chord where `a` is held, `None` is unbound):

| Action | Default |
|---|---|
| Open or close the menu | hold Left shoulder, press Back |
| Up / down | D-pad or left stick |
| Value down / up | D-pad left / right or left stick |
| Select | A |
| Back (at the top level it closes the menu) | B |
| Page up / down | Left trigger / Right trigger |
| Close the menu | Back |
| Draft choice 1 / 2 / 3 / 4 | D-pad left / up / right / down, only while a draft is open and the menu is closed |

* Holding a direction repeats it (delay and rate are settings); the engine's own repeat events for a used button are swallowed, so there is exactly one repeat source.
* A button that was used here is hidden from the game (setting `swallow`). A button is only used when it means something: with the menu closed and no draft open the
  controller is completely the game's. `pick_hold` can require a held button for draft picks (for example Left shoulder) if you need the D-pad in the game during a draft.
* A line of button hints is drawn under the menu panel after the pad was used (`hints`, `hints_always`). The Forge menu's own footer is drawn by `forgemenu.lua`, which this mod does not edit.
* Drafts: the built-in sources are `RunMods` (the modifier draft) and `Rogue` (the roguelike boons). Another mod adds its own:
  `ForgePad.addDraft("name", { count = function() return numberOfChoices end, pick = function(i) ... return true end })`. A client has no draft, so nothing happens there.

**How a button reaches the menu.** `forgemenu.lua` keeps its movement function private. If the menu offers `ForgeMenu.act(action)` (actions `up down left right select back pgup pgdn`)
`forgepad` calls it. Without it the mod falls back to sending the keyboard key that the menu is bound to (`ForgeKeys.get("menu_up")` and so on) through `Console.InputKey`.
`forgemenu.lua` does not offer `ForgeMenu.act`, so the fallback is what runs, and it works in the game.

**Needs the game:** whether a `forge.call(console, "InputKey", ...)` made from Lua runs the Lua hooks and the menu's handler (and with which argument types: the key is passed as text);
the feel of the repeat rate; whether LB + Back collides with something in the game while the menu is closed (the press is only swallowed when the chord completes); whether the
`rogue pick` console route works for the roguelike draft (the Forge menu already runs Forge commands through `ConsoleCommand`, so it should).

## colorblind: palettes and the ForgeTheme registry

`ForgeMenu.theme()` hands out the real theme tables of `forgemenu.lua`, and every HUD mod that draws panels reads its chrome colours from them each frame (hud, combathud,
damagemeter, minimap, effoverlay, roguelike, runmods, achievements, pvpscore, spectate, customenemies, hostpanel, lootfilter). `colorblind` writes a palette into those tables
(the original values are remembered and put back exactly when the palette is `off`; the tests compare every colour before and after).

Palettes: `off`, `deuteranopia`, `protanopia`, `tritanopia`, `high contrast`. Set with the setting, `colorblind <name>`, `colorblind next`, or the Colour vision page.

* **deuteranopia / protanopia (red-green):** good is sky blue, bad is orange or vermillion, warning is yellow, info is white. The pairs differ in the blue-yellow axis and in lightness, which these types keep.
* **tritanopia (blue-yellow):** good is teal, bad is red, warning is white, info is violet.
* **high contrast:** black panels, white text, yellow accents, a strong blue selection bar, cyan good and magenta bad. The tests require a contrast ratio of at least 7 : 1 for text, title and selected text.
* The palette also adds `good`, `bad`, `warn` and `info` to the theme tables, so a HUD mod can write `local T = ForgeMenu.theme(); local c = T.bad or fallback`.

The registry (global `ForgeTheme`):

```lua
ForgeTheme.color("good")            -- { r, g, b } 0-255 for the active palette (roles: good bad warn info); a copy, safe to change
ForgeTheme.color("bad", {240,110,100})   -- the second argument is used when the role is unknown
ForgeTheme.active()   ForgeTheme.palettes()   ForgeTheme.set("tritanopia")   ForgeTheme.onChange(function(name) end)
ForgeTheme.register("sepia", { label = "Sepia", roles = { good = {200,180,90} }, theme = { text = {230,215,180} } })
ForgeTheme.simulate({r,g,b}, "deut" | "prot" | "trit")     -- what a person with that colour vision sees
ForgeTheme.contrast(a, b)    -- WCAG contrast ratio, 4.5 is comfortable text, 7 is AAA
ForgeTheme.distance(a, b)    -- CIE76 colour difference, about 25 or more is clearly different
```

`subtitles` uses `ForgeTheme.color` for its line colours when the registry is there.

The preview card (`colorblind preview`, or the page) draws the four meaning colours with their words (GOOD, BAD, WARNING, INFO), a second row with the colours as the chosen type sees them
(Machado, Oliveira and Fernandes 2009, severity 1, linear RGB), and the contrast of panel text. It switches itself off after `preview_seconds`. `colorblind test` logs the closest pair of colours
and their simulated difference.

What the tests prove: the palettes keep every pair of meaning colours at least 25 CIE76 units apart *in the simulation* (the normal green and red are about 13 apart for deuteranopia,
which is the problem), text contrast values, exact restore, clean drawing of the HUD panels with every palette.

**Honest limits.** The palettes follow published guidance (the Okabe and Ito colour-blind safe set, blue against orange for red-green types) and were checked numerically against the simulation,
not with colour-blind players. The simulation matrices are the commonly published ones; they are an approximation. Mods that hard-code colours for health bars, damage numbers or item grades are not
changed (only what comes through `ForgeMenu.theme()` follows): that list was not audited pixel by pixel. Colour is never the only signal in these mods (the preview and subtitles use words), but the
game's own HUD and its health bars are not touched at all.

**Needs the game:** that the theme tables of the live `forgemenu.lua` really are the objects the HUD mods read (the code says so, the fake game uses the same file), how the high contrast palette looks on every panel,
and that nobody else caches theme colours at load (a mod that copies colours once would not follow a change).

## hudlayout2: a mouse editor for the HUD layout

Start with `hudedit` (or the page, or an optional key under Key bindings: "HUD editor on / off"). Every panel that is on the screen is outlined with its name:

* drag with the left mouse button to move (snaps to a grid and to the screen edges and centre; both are settings),
* the wheel over a panel makes it bigger or smaller (the size setting of the panel's own mod),
* right click puts that panel back to the automatic position and size,
* the arrow keys move the last panel by one step, Escape or Enter finishes (also `hudedit off`, opening the menu, or `timeout` idle seconds: the editor blocks mouse clicks, so it never stays on by accident).

It writes the settings the Forge menu's own HUD layout already uses (`hudlayout` `<panel>_dx` and `_dy`, and the size setting of the panel's mod), so the result also appears on the HUD layout page and stays
in `settings.ini`. While you drag, the outline follows the mouse at once and the setting is saved at most every `commit` seconds (each save writes the settings file).

`hudedit save <name>`, `load <name>`, `delete <name>`, `list` keep complete layouts (shifts, modes and sizes of all panels) with `forge.store`; the Forge menu page has three quick slots.
`hudedit reset [panel|all]` resets.

Other mods register panels of their own: `HudEdit.register(id, { label = "...", rect = function() return x, y, w, h end, move = function(x, y, cw, ch) end, resize = function(dir) end, reset = function() end })`.
`subtitles` does this, so its panel can be dragged like the rest.

**Limits.** A panel that is not drawn right now (the next-wave preview and the boss banner only show during combat, the minimap needs a level) cannot be dragged: the editor says which are missing.
`forgemenu.lua` offers `HudLayout.setPreview(true)`, which the editor calls, so every enabled panel is shown while editing.

**Needs the game:** the pointer position (`UIInteraction.GetCursorPosition` through `forge.callx`, the same call `forgemenu.lua` uses, with the OS pointer as fallback), that blocking `LeftMouseButton`, `RightMouseButton` and the wheel
really keeps clicks from the game, that the keys `Left`, `Right`, `Up`, `Down`, `Escape` and `Enter` are named like that in the hook (the menu already uses them), the look of the outlines at other resolutions
(the scale is `GetNudgedScaleTo768`, like the HUD mods), and the real cost of the outlines (the fake game measures about 0.9 ms per frame with the panels of its busy minute, only while editing).

## subtitles: a text log of what happens

`subtitles on` (off by default) shows the newest lines, each tagged with a word so that colour is never the only signal:

| Tag | Source |
|---|---|
| `[WAVE]` | combat phase began (`Wave 3 of 25 begins`), combat phase ended (`Wave cleared`) |
| `[BOSS]` | a spawned enemy whose class has the `CurrentBreakpoint` property (the same test as `combathud` and `forgeprogress`), once per boss |
| `[LOOT]` | `Progress.on("drop")` of `forgeprogress.lua`, from the quality chosen in `loot_tier` |
| `[DOWN]` | `DunDefPlayer.Died` |
| `[ACHIEVEMENT]` | `Ach.onUnlock` of `achievements.lua` |
| `[VICTORY]`, `[DEFEAT]` | `DoLevelVictory`, `Main.ShowGameOver` |
| `[LEVEL]` | a level was loaded (off by default) |
| `[NOTICE]` | the short messages of the Forge menu (`ForgeMenu.flash`: chaos wave names, draft offers and so on), while the mod is on |

Settings: lines shown, seconds a line stays, history kept (up to 300), text size (0.6 to 2.5), width, corner and distance, background strength, high contrast (solid black, white text), word tags, per-event switches.
The same line twice in a row becomes `... x2`. Long lines wrap to up to three rows. The history is on the Subtitles page and `subtitles history`; `to_log` also writes every line to the Forge log for screen readers or recordings.
Other mods call `Subtitles.say("text", "info")`. The panel can be dragged with the HUD editor.

`replay.lua` wraps `ForgeMenu.flash` again whenever it finds another function there, so after switching `subtitles` off its wrapper may stay inside the replay one. It is then a pass-through that does nothing
(tested); without the replay mod the original function is put back exactly (tested).

**Needs the game:** the real order of the hooks `DunDefGameReplicationInfo.BeganCombatPhase` and `EndedCombatPhase` and the properties `WaveNumber` and `FinalWaveNumber` (the same ones `forgeprogress` reads),
that the boss test finds real bosses and no ordinary enemy (the fake game gives every enemy the property, the spec uses a stricter fake), the look of the panel and the wrapped text at 1024 x 768 and at large resolutions,
and that `DunDefPlayer.Died` fires once per hero and not for pets.
