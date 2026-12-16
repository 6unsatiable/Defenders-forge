#!/usr/bin/env bash
# restart.sh: stop the game (only DunDefGame.exe), install the freshly built loader, start the game, wait for mods.
G="/d/Cracked/Dungeon Defenders"
powershell -NoProfile -Command "Get-Process DunDefGame -ErrorAction SilentlyContinue | Stop-Process -Force -Confirm:\$false" >/dev/null 2>&1
for i in $(seq 1 60); do tasklist | grep -qi dundefgame || break; sleep 1; done
cp "$G/ModTool/loader/build/dinput8.dll" "$G/Binaries/Win32/dinput8.dll" || exit 1
rm -f "$G/Binaries/Win32/ForgeMods/forge.log" "$G/Binaries/Win32/ForgeMods/bridge/"*
cmd.exe //c "$(cygpath -w "$G/ModTool/Play with Live Editing.bat")"
<scratchpad>/tests/front.sh
for i in $(seq 1 240); do grep -q "Mods: \|are off\|Gave up" "$G/Binaries/Win32/ForgeMods/forge.log" 2>/dev/null && break; sleep 1; done
cat "$G/Binaries/Win32/ForgeMods/forge.log"
