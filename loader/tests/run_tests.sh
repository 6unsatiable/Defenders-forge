#!/usr/bin/env bash
# Runs every offline test for the loader: anchor signatures against the exe on disk, the x64 detour stub test, and the
# struct/list marshalling tests against synthetic engine memory (both the 64-bit and the 32-bit layout).
set -e
cd "$(dirname "$0")"
BIN="${LLVM_MINGW:-${HOME}/tools/llvm-mingw-20261202-ucrt-x86_64}/bin"
LUA="${LUA_SRC:-${HOME}/tools/lua-5.4.9/src}"
node check_anchors.js
bash ../build.sh all >/dev/null
mkdir -p ../build/test
"$BIN/x86_64-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/detour_test.exe detour_test.cpp ../build/lua64/*.o -luuid
../build/test/detour_test.exe
"$BIN/x86_64-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/marshal_test64.exe marshal_test.cpp ../build/lua64/*.o -luuid
../build/test/marshal_test64.exe
"$BIN/i686-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/marshal_test32.exe marshal_test.cpp ../build/lua/*.o -luuid
../build/test/marshal_test32.exe
# the same legacy scripts against the loader as it was before structs and lists (proves the old surface is unchanged)
python make_legacy.py
for a in x86_64:64:lua64 i686:32:lua; do
  IFS=: read arch bits lib <<<"$a"
  "$BIN/$arch-w64-mingw32-clang++" -DLEGACY_BUILD -std=c++20 -O1 -Wall -Wno-unused-function -Wno-unused-variable -Wno-unused-but-set-global -static -I"$LUA" -o ../build/test/legacy_test$bits.exe marshal_test.cpp ../build/$lib/*.o -luuid
  ../build/test/legacy_test$bits.exe
done
# forge.settings (persisted settings, schemas, concurrent writers), safe mode and boot marker helpers
"$BIN/x86_64-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/settings_test64.exe settings_test.cpp ../build/lua64/*.o -luuid
../build/test/settings_test64.exe
"$BIN/i686-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/settings_test32.exe settings_test.cpp ../build/lua/*.o -luuid
../build/test/settings_test32.exe
# forge.fs, forge.perf / forge.mods, crash guard
"$BIN/x86_64-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/infra_test64.exe infra_test.cpp ../build/lua64/*.o -luuid
../build/test/infra_test64.exe
"$BIN/i686-w64-mingw32-clang++" -std=c++20 -O1 -Wall -Wno-unused-function -static -I"$LUA" -o ../build/test/infra_test32.exe infra_test.cpp ../build/lua/*.o -luuid
../build/test/infra_test32.exe
