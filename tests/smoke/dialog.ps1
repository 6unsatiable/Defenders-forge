# dialog.ps1 -ProcId <pid> [-Action list|click]: lists the visible top-level windows of the game process; with click: a real mouse click on the OK button of a Windows message box (#32770).
# Used by the Frostdale test (smoke.js --frostdale): the game shows the modal box "Attempted to load official map in a non-official manner" on every load of a Frostdale copy and is frozen until OK is pressed.
param([int]$ProcId, [string]$Action = "list")
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class D {
 public delegate bool CB(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(CB cb, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, CB cb, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, UIntPtr e);
 [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
 public static List<IntPtr> Tops(uint pid) { var o = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) o.Add(h); return true; }, IntPtr.Zero); return o; }
 public static List<IntPtr> Kids(IntPtr h) { var o = new List<IntPtr>(); EnumChildWindows(h, (c, l) => { o.Add(c); return true; }, IntPtr.Zero); return o; }
 public static string Txt(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
 public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
}
'@
$found = $false
foreach ($h in [D]::Tops([uint32]$ProcId)) {
  $cls = [D]::Cls($h); $r = New-Object D+R; [D]::GetWindowRect($h, [ref]$r) | Out-Null
  Write-Output ("top {0} class={1} title='{2}' rect={3},{4},{5},{6}" -f $h, $cls, [D]::Txt($h), $r.l, $r.t, $r.r, $r.b)
  if ($cls -eq '#32770') {
    foreach ($k in [D]::Kids($h)) {
      $kr = New-Object D+R; [D]::GetWindowRect($k, [ref]$kr) | Out-Null
      Write-Output ("   child class={0} text='{1}' rect={2},{3},{4},{5}" -f [D]::Cls($k), [D]::Txt($k), $kr.l, $kr.t, $kr.r, $kr.b)
      if ($Action -eq 'click' -and [D]::Cls($k) -eq 'Button' -and ([D]::Txt($k) -match 'OK')) {
        [D]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 300
        [D]::SetCursorPos([int](($kr.l + $kr.r) / 2), [int](($kr.t + $kr.b) / 2)) | Out-Null; Start-Sleep -Milliseconds 250
        [D]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 120; [D]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
        Write-Output "CLICKED OK"; $found = $true
      }
    }
  }
}
if ($Action -eq 'click' -and -not $found) { Write-Output "NO DIALOG" }
