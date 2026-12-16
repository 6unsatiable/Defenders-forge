Current loader builds (dinput8 proxy with Lua, forge.ini Background=1 (borderless so the game ticks behind other windows), SafeMode, Structs, per-mod timing, forge.fs with the replays / waves / bosses / heroes areas and the bridge status files (write perf, selftest, mp; read modset), crash guard, forge.netdriver, obj:id(), live FName reads, nested-deadline fix). Used by the Setup wizard / history
extension / Windows exe build when loader/build does not exist.

  dinput8.dll       32-bit (Binaries\Win32)   sha256 c64770006af45e4485b382d7d8cfa5db6bd2a2ed6785825c29dbff9db16444a8
  dinput8_x64.dll   64-bit (Binaries\Win64)   sha256 aac092af8c9dfd24f48eed7b4f953ea881a0d282745814034b71010111bc2a87

Built from loader/proxy.cpp with:   cd loader && bash build.sh all
(llvm-mingw + Lua 5.4.9; copy loader/build/dinput8.dll and dinput8_x64.dll here after a rebuild and update the hashes).
loader/build/baseline holds the older known-good build and is unrelated.
