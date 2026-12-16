@echo off
title Defender's Forge - smoke test
rem Starts the real game (32-bit, 64-bit or both), checks that the loader, every mod, the menu, the settings and the dashboard work,
rem writes data\smoke-report.txt, then closes ONLY the game it started and puts forge.ini, settings.ini and your saves back.
rem Close Dungeon Defenders first. The game window comes to the front by itself; leave it alone until this window says it is done (about 4 minutes per build).
rem Extra: add --pages (also checks the tool pages), --pair (needs both builds: 32-bit host + 64-bit client), --boots (safe mode and crash guard), --quick (short list).
cd /d "%~dp0"
set BUILD=%1
if "%BUILD%"=="" (
  echo Which build do you want to test?  1 = 32-bit   2 = 64-bit   3 = both
  choice /c 123 /n /m "Press 1, 2 or 3: "
  if errorlevel 3 (set BUILD=both) else if errorlevel 2 (set BUILD=64) else set BUILD=32
)
node tests\smoke\smoke.js --build %BUILD% %2 %3 %4
echo.
echo Report: %~dp0data\smoke-report.txt
pause
