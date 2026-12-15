@echo off
rem Builds dist\defenders-forge-win-x64.exe and dist\defenders-forge-linux-x64 (single-file editor programs).
rem Needs the tools in C:\Users\<you>\tools (official Linux node binary + postject); see PROJECT_STATUS.md.
cd /d "%~dp0"
node build-exe\build.js
pause
