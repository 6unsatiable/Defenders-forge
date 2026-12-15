@echo off
rem Starts the 32-bit game without administrator rights (so Live editing can reach it)
rem and without the intro videos. Changes no Windows settings.
set __COMPAT_LAYER=RunAsInvoker
rem Optional: bring the 32-bit and 64-bit hero saves in step before the game starts.
rem Off by default; switch it on in the tool (My items page, Sync 32-bit and 64-bit saves). Needs Node.js.
if exist "%~dp0data\auto-sync.on" where node >nul 2>nul && node "%~dp0server\sync-saves.js" --auto --quiet
cd /d "%~dp0..\Binaries\Win32"
start "" DunDefGame.exe -nostartupmovies
