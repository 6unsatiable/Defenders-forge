#!/usr/bin/env bash
# frontpid.sh <pid>: bring that game window to the foreground (Alt tap first)
powershell -NoProfile -Command "
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W2 { [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h,int c); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, int f, int e); }
'@
\$p = Get-Process -Id $1 -ErrorAction SilentlyContinue
if (\$p -and \$p.MainWindowHandle -ne 0) { [W2]::keybd_event(0x12,0,0,0); [W2]::keybd_event(0x12,0,2,0); [W2]::ShowWindow(\$p.MainWindowHandle, 9) | Out-Null; [W2]::SetForegroundWindow(\$p.MainWindowHandle) | Out-Null; 'fronted' } else { 'no window' }"
