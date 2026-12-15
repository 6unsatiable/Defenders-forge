@echo off
title Defender's Forge
cd /d "%~dp0"
node --max-old-space-size=4096 server\server.js --open
pause
