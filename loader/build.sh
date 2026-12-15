#!/usr/bin/env bash
# Builds the Forge loader with Lua inside, using llvm-mingw:
#   build/dinput8.dll      32-bit (Binaries/Win32)
#   build/dinput8_x64.dll  64-bit (Binaries/Win64)
# usage: build.sh [32|64|all]   (default all)
set -e
cd "$(dirname "$0")"
BIN="${LLVM_MINGW:-${HOME}/tools/llvm-mingw-20261202-ucrt-x86_64}/bin"
LUA="${LUA_SRC:-${HOME}/tools/lua-5.4.9/src}"
WHAT="${1:-all}"
build_lua() { # arch dir
  mkdir -p "build/$2"
  for f in "$LUA"/*.c; do
    n=$(basename "$f" .c)
    [ "$n" = lua ] || [ "$n" = luac ] && continue
    [ build/$2/$n.o -nt "$f" ] || "$BIN/$1-w64-mingw32-clang" -O2 -std=gnu99 -c "$f" -o build/$2/$n.o
  done
}
if [ "$WHAT" = all ] || [ "$WHAT" = 32 ]; then
  # lua32 objects are the same ones the original script kept in build/lua
  build_lua i686 lua
  "$BIN/i686-w64-mingw32-clang++" -std=c++20 -O2 -Wall -shared -static -s -I"$LUA" -o build/dinput8.dll proxy.cpp dinput8.def build/lua/*.o -luuid
  echo "built build/dinput8.dll (32-bit)"
fi
if [ "$WHAT" = all ] || [ "$WHAT" = 64 ]; then
  build_lua x86_64 lua64
  "$BIN/x86_64-w64-mingw32-clang++" -std=c++20 -O2 -Wall -shared -static -s -I"$LUA" -o build/dinput8_x64.dll proxy.cpp dinput8_x64.def build/lua64/*.o -luuid
  echo "built build/dinput8_x64.dll (64-bit)"
fi
