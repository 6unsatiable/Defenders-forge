# Proposed patches. `damagemeter.pets.patched.lua` is APPLIED (damagemeter.lua in both builds, 2026-12-15, results in `research/limits/pets.md` section 10); the rest is NOT applied. Owner of the target files applies them.

## P1. Launch switch (simplest, rank 1)
`Play 64-bit with Mods.bat` line 10 and `Play with Live Editing.bat` line 9 (and whatever launches the game for the Smoke Test / QA scripts):
```
start "" DunDefGame.exe -nostartupmovies -borderless
```
or edit the ini with the game closed (`C:\Users\<you>\Documents\Dungeon Defenders\Config\UDKCDTSettings.ini`, `[UDKGame.CDTSettingsManager]`): `bBorderless=True`.
`-noborderless` is the matching "off" switch and wins over the ini. Reversible: remove the switch / set False.

## P2. Loader: append the switch itself (`forge.ini Background=1`, default 0)
`proposed/cmdline_hook.inc` (tested standalone for x86_64 and i686). Wiring in `loader/proxy.cpp`:
```cpp
#include "limits/proposed/cmdline_hook.inc"   // or paste the function
// in DllMain, DLL_PROCESS_ATTACH, before CreateThread(Start):
if (ReadForgeIniInt(L"Background", 0)) { if (ForgeAppendCmdLine(L" -borderless")) LogEarly("Background mode: -borderless appended"); }
```
(`ReadForgeIniInt` = whatever small ini reader proxy.cpp already uses before the Lua state exists; if none, `GetPrivateProfileIntW(L"Forge", L"Background", 0, <path of ForgeMods\forge.ini>)`.) Needs a `Background=` line in the forge.ini template and in Dev tools if the tool should expose it.

## P3. Fallback: force windowed D3D9 devices
`proposed/d3d9_force_windowed.inc`: call `ForgeForceWindowedD3D9()` from DllMain when `Background=2`. Compile-checked only.

## P4. Only if a background game turns out PAUSED (`WorldInfo.Pauser` set while behind another window although `bPauseOnLossOfFocus=FALSE`)
Neutralise the "lost focus" call in the deferred WM_ACTIVATE handler. Find it by pattern (unique in each exe):
* 32-bit pattern `0F B7 C5 85 C0 74 ?? 48 83 F8 01 0F 87 ?? ?? ?? ?? 8B 0D ?? ?? ?? ?? 85 C9 0F 84 ?? ?? ?? ?? 8B 11 8B 82 48 01 00 00 6A 00 FF D0` at 0xc68a90. The INACTIVE call is the second `... 8B 82 48 01 00 00 6A 01 FF D0` (the `FF D0` at 0xc68ad8): replace `FF D0` with `59 90` (pop ecx, nop: drops the pushed argument, the callee would have cleaned it).
* 64-bit pattern `0F B7 C5 85 C0 74 ?? FF C8 83 F8 01 0F 87 ?? ?? ?? ?? 48 8B 0D ?? ?? ?? ?? 48 85 C9 0F 84 ?? ?? ?? ?? 48 8B 01 33 D2 FF 90 90 02 00 00` at 0x140a1094e. The INACTIVE call is `BA 01 00 00 00 FF 90 90 02 00 00` (0x140a10998): replace the 6 bytes `FF 90 90 02 00 00` with `90 90 90 90 90 90`.
Apply through the same suspended-threads writer proxy.cpp uses for the script detour, log a line, make it opt-in (`NoLostFocusPause=1`). Verify with `Engine.WorldInfo.Pauser` while the window is behind another one (test plan T5) before spending time on this.

## P5. Optional: second tick source (design only)
In `ResolveHooks` also resolve `PlayerController.PlayerTick` (any engine function that runs every game tick; confirm with the Lua reflection that it exists in this build) into `tickFn2`; in the hook: `if (fn == tickFn2 && GetTickCount() - lastPostRender > 250) Tick(...)` with Canvas-drawing mods skipped while `lastPostRender` is stale. Keeps the bridge and non-visual mods alive when the viewport is not drawn (minimised window, host without a visible window).
