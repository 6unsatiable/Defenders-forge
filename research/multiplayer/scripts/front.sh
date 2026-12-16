#!/usr/bin/env bash
# front.sh: bring the game window to the foreground (the game only ticks its bridge while visible)
powershell -NoProfile -Command "
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W { [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h,int c); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h); }
'@
for (\$i=0; \$i -lt 30; \$i++) { \$p = Get-Process DunDefGame -ErrorAction SilentlyContinue | Where-Object { \$_.MainWindowHandle -ne 0 } | Select-Object -First 1; if (\$p) { [W]::ShowWindow(\$p.MainWindowHandle, 9) | Out-Null; [W]::SetForegroundWindow(\$p.MainWindowHandle) | Out-Null; break }; Start-Sleep -Seconds 1 }" >/dev/null 2>&1
