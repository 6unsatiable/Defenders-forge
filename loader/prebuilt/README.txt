Current loader builds (dinput8 proxy with Lua, SafeMode, Structs). Used by the Setup wizard / history
extension / Windows exe build when loader/build does not exist.

  dinput8.dll       32-bit (Binaries\Win32)   sha256 893adba22b7f6eba0ca04b630a2bafc2046c68f8d4e41d12061603afca6ae396
  dinput8_x64.dll   64-bit (Binaries\Win64)   sha256 d19cd27fbbe72fbf6042d09a7034aaf48a8300c89b06b7e240f3a93bf8506776

Built from loader/proxy.cpp with:   cd loader && bash build.sh all
(llvm-mingw + Lua 5.4.9; copy loader/build/dinput8.dll and dinput8_x64.dll here after a rebuild and update the hashes).
loader/build/baseline holds the older known-good build and is unrelated.
