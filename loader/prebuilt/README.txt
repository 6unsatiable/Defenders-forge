Current loader builds (dinput8 proxy with Lua, forge.ini Background=1 (borderless so the game ticks behind other windows), SafeMode, Structs, per-mod timing, forge.fs with the replays / waves / bosses / heroes areas and the bridge status files (write perf, selftest, mp; read modset), crash guard, forge.netdriver, obj:id(), live FName reads, nested-deadline fix, CPU-time budget for the 0.1 s limit, faster obj:get / forge.call, forge.all stats). Used by the Setup wizard / history
extension / Windows exe build when loader/build does not exist.

  dinput8.dll       32-bit (Binaries\Win32)   sha256 d8c949826ff0e1f45f19779e5a5584a8c94dad01931ec874f9c40bbdbaaba067
  dinput8_x64.dll   64-bit (Binaries\Win64)   sha256 1b1dbaaa504c35e7c5597d982698001249d1aabcb7891613d1fa319b9ac1d5e0

Built from loader/proxy.cpp with:   cd loader && bash build.sh all
(llvm-mingw + Lua 5.4.9; copy loader/build/dinput8.dll and dinput8_x64.dll here after a rebuild and update the hashes).
loader/build/baseline holds the older known-good build and is unrelated.
