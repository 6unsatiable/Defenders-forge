#!/usr/bin/env bash
# q.sh <name> <lua code...>: run Lua in the game through the bridge, print the result.
B="/d/Cracked/Dungeon Defenders/Binaries/Win64/ForgeMods/bridge"
n="$1"; shift
rm -f "$B/$n.out"
printf '%s\n' "$*" > "$B/$n.lua.tmp" && mv "$B/$n.lua.tmp" "$B/$n.lua"
for i in $(seq 1 ${QWAIT:-40}); do [ -f "$B/$n.out" ] && { cat "$B/$n.out"; rm -f "$B/$n.out"; exit 0; }; sleep 0.5; done
echo "TIMEOUT (no answer from the game)"; rm -f "$B/$n.lua"; exit 1
