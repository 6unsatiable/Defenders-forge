Current loader builds (dinput8 proxy with Lua, SafeMode, Structs, per-mod timing, forge.fs with the replays / waves / bosses / heroes areas and the bridge status files (write perf, selftest, mp; read modset), crash guard, forge.netdriver, obj:id(), live FName reads, nested-deadline fix). Used by the Setup wizard / history
extension / Windows exe build when loader/build does not exist.

  dinput8.dll       32-bit (Binaries\Win32)   sha256 7c3fcbd0b93a0f2b8e5d49bac140b774adbaa9051e30fd95009059662aec6341
  dinput8_x64.dll   64-bit (Binaries\Win64)   sha256 2d48bec693059a2e991bf1b380ae6bce316842723797a495ae0970fd8dae0d45

Built from loader/proxy.cpp with:   cd loader && bash build.sh all
(llvm-mingw + Lua 5.4.9; copy loader/build/dinput8.dll and dinput8_x64.dll here after a rebuild and update the hashes).
loader/build/baseline holds the older known-good build and is unrelated.
