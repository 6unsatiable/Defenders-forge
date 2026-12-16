#!/usr/bin/env bash
# mouse.sh move X Y | down | up | click X Y | wheel N : drive the real mouse relative to the game window client area
D="$(dirname "$0")"; "$D/frontpid.sh" "$PIDSEL" >/dev/null
powershell -NoProfile -Command "
Add-Type @'
using System; using System.Runtime.InteropServices;
public class M {
 [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int x,int y);
 [DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,int dx,int dy,int d,UIntPtr e);
 [DllImport(\"user32.dll\")] public static extern bool ClientToScreen(IntPtr h, ref P p);
 [StructLayout(LayoutKind.Sequential)] public struct P { public int x; public int y; }
}
'@
\$p = Get-Process -Id $PIDSEL
\$o = New-Object M+P; [M]::ClientToScreen(\$p.MainWindowHandle, [ref]\$o) | Out-Null
\$a='$1'; \$x=[int]'${2:-0}'; \$y=[int]'${3:-0}'
if (\$a -eq 'move' -or \$a -eq 'click') { [M]::SetCursorPos(\$o.x+\$x, \$o.y+\$y) | Out-Null; Start-Sleep -Milliseconds 200 }
if (\$a -eq 'down' -or \$a -eq 'click') { [M]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 120 }
if (\$a -eq 'up' -or \$a -eq 'click') { [M]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
if (\$a -eq 'rel') { [M]::mouse_event(1,\$x,\$y,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 200 }
if (\$a -eq 'wheel') { [M]::mouse_event(0x800,0,0,\$x*120,[UIntPtr]::Zero) }
"
