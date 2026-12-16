#!/usr/bin/env bash
# mpup.sh: restart both games with the freshly built loaders, host from the 32-bit menu (Private Match), join from the 64-bit by 127.0.0.1:7777
T="$(dirname "$0")"; G="/d/Cracked/Dungeon Defenders"
bash $T/restart.sh >/dev/null 2>&1
P32=$(tasklist | grep -i dundefgame | awk '{print $2}' | head -1)
export PIDSEL=$P32
for a in "880 900" "1253 923" "650 710" "1190 520" "408 390" "1175 917" "1560 917" "880 638" "634 698"; do
  sleep ${STEP:-3}; $T/mousepid.sh click $a
done
for i in $(seq 1 40); do netstat -ano | grep -qw "0.0.0.0:7777" && break; sleep 2; done
netstat -ano | grep "7777"
cp "$G/ModTool/loader/build/dinput8_x64.dll" "$G/Binaries/Win64/dinput8.dll"
rm -f "$G/Binaries/Win64/ForgeMods/forge.log" "$G/Binaries/Win64/ForgeMods/bridge/"*
powershell -NoProfile -Command "\$env:__COMPAT_LAYER='RunAsInvoker'; Start-Process -FilePath 'D:\\Cracked\\Dungeon Defenders\\Binaries\\Win64\\DunDefGame.exe' -WorkingDirectory 'D:\\Cracked\\Dungeon Defenders\\Binaries\\Win64' -ArgumentList '-nostartupmovies'" 
sleep 8
P64=$(tasklist | grep -i dundefgame | awk '{print $2}' | grep -v "^$P32$" | head -1)
echo "pids 32=$P32 64=$P64"
for i in $(seq 1 60); do $T/frontpid.sh $P64 >/dev/null; grep -q "Mods: " "$G/Binaries/Win64/ForgeMods/forge.log" 2>/dev/null && break; sleep 3; done
export PIDSEL=$P64
sleep 3; $T/mousepid.sh click 880 900; sleep 4; $T/mousepid.sh click 1253 923; sleep 3
QWAIT=20 $T/q64.sh jn "return ForgeJoin.join('127.0.0.1',${JPORT:-7777})"
sleep 20
echo "32:"; QWAIT=20 $T/q.sh s32 "local wi=forge.all('WorldInfo')[1]; return wi:get('NetMode')..' '..wi:path()"
echo "64:"; QWAIT=20 $T/q64.sh s64 "local wi=forge.all('WorldInfo')[1]; return wi:get('NetMode')..' '..wi:path()"
