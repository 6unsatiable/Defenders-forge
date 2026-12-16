# Troubleshooting

Start with the two places that know the most:

1. **`ForgeMods\forge.log`** (in `Binaries\Win32` or `Binaries\Win64`; the **Mods** page can show it). It has the loader's version line, the layout check and every message from your mods, prefixed with the mod name.
2. **`ForgeMods\crash-<time>.txt`**, written when the game crashes. It names the mod to switch off first.

Can't find your problem below? See the [FAQ](faq.md), and if you open an issue on GitHub attach the log (the **Dev tools** page can bundle it).

## The tool

| Problem | What to do |
|---|---|
| The tool says the game is running | Close `DunDefGame.exe` (either build). Writes are refused while it runs. |
| The page does not open | Look at the black window for the address and open `http://localhost:8777` yourself. If the port is taken, start with another (`--port 8790`, or `$env:PORT = 8790`). |
| Items I own did not change | The editor changes templates; owned items keep their saved stats. Use [My items](guide-save.md). |
| Progress missing after a write | The game saves only at certain points; play to a wave end first. |
| Hero sent back to the menu | A hero colour channel outside 0 to 2. Use the editor limits or the save repair. |

## Mods

| Problem | What to do |
|---|---|
| Mods do nothing | Start with **Play with Live Editing.bat**; check `ForgeMods\forge.log` for the loader's version line and the layout check. Make sure `dinput8.dll` sits next to the `DunDefGame.exe` you start. |
| `64-bit layout check failed` in the log | The game build is not the one the loader was made for; hooks are off and the game is untouched. |
| A mod stopped working | A hook that raises an error 20 times is switched off. Read `forge.log`, fix it and save. |
| "the mod ran too long (stopped)" | Each hook, command or timer has 0.1 s of CPU time (not wall-clock time since 2026-12-16, so a second game window on the same PC does not cause it). Spread the work over several frames with `forge.every`; do not call `forge.all` in a loop (each call is about 7 ms; `ForgeNet.first(Class)` remembers the answer). |
| "register hooks ... at the top of the file" | Call `forge.hook`, `forge.command`, `forge.tick` when the file loads, not inside a callback. |
| "struct and list access is switched off" | Put `Structs=1` under `[Forge]` in `forge.ini`, then type `forge reload` in the game console. |
| My command is "unknown" | Check that the file is in the `mods` folder of the build you started, ends in `.lua` (not `.off` or `.txt`), is not switched off under `[Mods]` in `forge.ini`, and loaded without an error in the log. |
| My setting does not show in the menu | The `forge.settings.declare` call must run when the file loads. In the tool's Settings page it must use literal tables; see [Settings](ref-settings.md). |

## The game

| Problem | What to do |
|---|---|
| Game crashes | Open the newest `ForgeMods\crash-*.txt`: it names the mod to switch off first. |
| Not sure which mod is to blame | Switch every mod off under `[Mods]` in `forge.ini` (or set `SafeMode=1`). If the game then runs, switch them back on one at a time. Deleting `Binaries\Win32\dinput8.dll` removes the loader completely. |
| A custom map sends me back to the menu | The `.upk` must be in `UDKGame\CookedPCConsole` **before the game starts**. Close the game, install, start again. See [Your first map](tutorial-first-map.md). |
| Custom art looks wrong | See the table at the end of [Custom assets and art](custom-assets.md). A mostly red mesh preview means wrong axes. |

## Playing together

| Problem | What to do |
|---|---|
| "Error initializing network layer." | The game is on the Steam driver. Turn on the `forgejoin` mod and use the newer loader (`loader\prebuilt`); `forgehost` in the console shows the driver (`ip` is right). |
| A second game window hangs at the splash | Click it or Alt+Tab to it. A window in the background waits (Direct3D "device lost"). |
| *Not compatible* on the Play page | You and the host have different mods; match the lists. |
| A friend cannot reach me | UDP port 7777 must be forwarded and allowed in the firewall, or use Easy connect or a VPN overlay. See [Host a game with a friend](tutorial-host-with-friend.md). |

If nothing helps, switch every mod off and try again; if the game then runs, switch them back on one at a time.
