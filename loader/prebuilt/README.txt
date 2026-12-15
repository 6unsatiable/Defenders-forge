Current loader builds (dinput8 proxy with Lua, SafeMode, Structs, per-mod timing, forge.fs with the replays / waves / bosses / heroes areas, crash guard). Used by the Setup wizard / history
extension / Windows exe build when loader/build does not exist.

  dinput8.dll       32-bit (Binaries\Win32)   sha256 c293db39d138d08496288c149b0582bf5601107f04be4d353456e10d3782806a
  dinput8_x64.dll   64-bit (Binaries\Win64)   sha256 a319b1c48bc42584cfc84552e9c9537aa65f158e67cb787aef4108f21b52c6ce

Built from loader/proxy.cpp with:   cd loader && bash build.sh all
(llvm-mingw + Lua 5.4.9; copy loader/build/dinput8.dll and dinput8_x64.dll here after a rebuild and update the hashes).
loader/build/baseline holds the older known-good build and is unrelated.
