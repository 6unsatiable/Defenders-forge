# Troubleshooting

| Problem | What to do |
|---|---|
| The tool says the game is running | Close `DunDefGame.exe` (either build). Writes are refused while it runs. |
| Mods do nothing | Start with **Play with Live Editing.bat**; check `ForgeMods\forge.log` for the loader's version line and the layout check. |
| `64-bit layout check failed` in the log | The game build is not the one the loader was made for; hooks are off and the game is untouched. |
| A mod stopped working | A hook that raises an error 20 times is switched off. Read `forge.log`. |
| "the mod ran too long (stopped)" | Each hook, command or timer has 0.1 s. Spread the work over several frames with `forge.every`. |
| "register hooks ... at the top of the file" | Call `forge.hook`, `forge.command`, `forge.tick` when the file loads, not inside a callback. |
| "struct and list access is switched off" | Put `Structs=1` under `[Forge]` in `forge.ini`, then `forge reload`. |
| Game crashes | Open the newest `ForgeMods\crash-*.txt`: it names the mod to switch off first. |
| Hero sent back to the menu | A hero colour channel outside 0 to 2. Use the editor limits or the save repair. |
| Items I own did not change | The editor changes templates; owned items keep their saved stats. Use [My items](guide-save.md). |
| Progress missing after a write | The game saves only at certain points; play to a wave end first. |

If nothing helps: switch every mod off under `[Mods]` in `forge.ini`; if the game then runs, switch them back on one
at a time. Deleting `Binaries\Win32\dinput8.dll` removes the loader completely.
