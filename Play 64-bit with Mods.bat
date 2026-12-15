@echo off
rem Starts the 64-bit game with the Forge mod loader (Binaries\Win64\dinput8.dll).
rem 64-bit mods live in Binaries\Win64\ForgeMods\mods (copy files over from Win32\ForgeMods\mods to share them).
rem No Windows settings are changed; the 64-bit game has its own save.
set __COMPAT_LAYER=RunAsInvoker
rem Optional: bring the 32-bit and 64-bit hero saves in step before the game starts.
rem Off by default; switch it on in the tool (My items page, Sync 32-bit and 64-bit saves). Needs Node.js.
if exist "%~dp0data\auto-sync.on" where node >nul 2>nul && node "%~dp0server\sync-saves.js" --auto --quiet
cd /d "%~dp0..\Binaries\Win64"
start "" DunDefGame.exe -nostartupmovies
